import * as FileSystem from 'expo-file-system/legacy';

import { recordCrashes } from '@/shared/debug/crashLog';
import { excludeExistingFromBackup } from '@/shared/native/backupExclusion';
import { DISPLACED_INFIX, panicLogPath, ROUTE_DB_FILES } from '@/shared/storage/routeDbLocation';

/**
 * A database is several files, not one. SQLite applies a `-wal` it finds beside a
 * database on the next open, so a copy that names only the main file can leave
 * one belonging to the file it just replaced. A rollback journal is applied the
 * same way.
 *
 * Closing the engine first is not enough on its own: a clean close deletes the
 * pair, but only for the last connection, and the backup source
 * (`persistence/export.rs`) and the detection worker each hold one on a
 * background thread. Quarantine already moves all three together
 * (`persistence/mod.rs`), and this is the same shape on the restore side.
 */
export const DB_SIDECARS = ROUTE_DB_FILES.slice(1).map((name) =>
  name.slice(ROUTE_DB_FILES[0].length)
);

/** Remove whichever sidecars sit beside `path`, so none outlives its database. */
export async function clearDatabaseSidecars(path: string): Promise<void> {
  for (const suffix of DB_SIDECARS) {
    await FileSystem.deleteAsync(`file://${path}${suffix}`, { idempotent: true }).catch(() => {});
  }
}

/**
 * What the engine's quarantine puts between a database's name and the time it
 * moved it aside: `routes.db.corrupt-<seconds>`, with its own `-wal` and `-shm`
 * (`reopen_after_quarantine` in `persistence/mod.rs`).
 */
export const QUARANTINE_INFIX = '.corrupt-';

/**
 * What the engine puts between a database's name and the schema version it
 * copied the library at before migrating it: `routes.db.pre-upgrade-<version>`
 * (`persistence/pre_upgrade_copy.rs`).
 */
export const PRE_UPGRADE_INFIX = '.pre-upgrade-';

/** The rollback copy a clear writes beside the library (`clearSnapshot.ts`). */
export const CLEAR_SNAPSHOT_SUFFIX = '.clear-bak';

/**
 * Every copy of the library set aside beside `dbPath` and its pair, as file
 * URIs: each quarantined generation, each library the move into the App
 * Group found at its target and moved aside, and the copy an upgrade took
 * before migrating, and the rollback copy a clear killed part way leaves. A directory that is not there holds none.
 */
export async function setAsideCopies(dbPath: string): Promise<string[]> {
  const slash = dbPath.lastIndexOf('/');
  const dir = `file://${dbPath.slice(0, slash + 1)}`;
  const prefixes = [
    QUARANTINE_INFIX,
    DISPLACED_INFIX,
    PRE_UPGRADE_INFIX,
    CLEAR_SNAPSHOT_SUFFIX,
  ].map((infix) => `${dbPath.slice(slash + 1)}${infix}`);
  let names: string[];
  try {
    names = await FileSystem.readDirectoryAsync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => prefixes.some((prefix) => name.startsWith(prefix)))
    .map((name) => `${dir}${name}`);
}

/**
 * Delete every copy of the library set aside beside `dbPath`, and its pair.
 *
 * Launch keeps the oldest quarantined one so the salvage can read what it
 * missed, and a later quarantine removes only the newer ones. Nothing removes
 * a displaced one, and an upgrade's copy waits until its detector cutover is
 * promoted or reverted. Each is a whole copy of a library that would otherwise
 * outlive the athlete it belongs to.
 */
export async function deleteSetAsideCopies(dbPath: string): Promise<void> {
  const copies = await setAsideCopies(dbPath);
  await Promise.all(copies.map((uri) => FileSystem.deleteAsync(uri, { idempotent: true })));
}

/**
 * Keep every copy of the library set aside beside `dbPath` out of the device
 * backup.
 *
 * Each is a whole library beside the live one, so on iOS, where the database's
 * directory rides in the iCloud backup, it would put a second library into
 * every backup. The attribute lives on the file, and a quarantine or a move
 * makes a new one, so this runs after every open.
 */
export async function excludeSetAsideCopies(dbPath: string): Promise<void> {
  for (const uri of await setAsideCopies(dbPath)) {
    if (excludeExistingFromBackup(uri) === false) {
      console.warn('[sidecars] set-aside copy is not excluded from the device backup:', uri);
    }
  }
}

/** Delete the panic log in the directory that holds `dbPath`. */
export async function deletePanicLog(dbPath: string): Promise<void> {
  await FileSystem.deleteAsync(`file://${panicLogPath(dbPath)}`, { idempotent: true });
}

/** The crash log keeps this many entries, so older panic lines would be shifted out at once. */
const MAX_PANIC_LINES = 20;

/** The engine's panic hook starts each entry with an RFC 3339 time (`panic_log_line`). */
const PANIC_LINE_START = /^(\d{4}-\d{2}-\d{2}T\S+)\s/;

/**
 * Group the file's lines into entries. A line that opens with a time starts one,
 * and the lines after it up to the next such line belong to it, since a panic
 * message can span several. A line before any time stands alone.
 */
function parsePanicEntries(text: string): { ts?: number; message: string }[] {
  const entries: { ts?: number; message: string }[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const time = PANIC_LINE_START.exec(line)?.[1];
    const ts = time === undefined ? Number.NaN : Date.parse(time);
    const last = entries[entries.length - 1];
    if (Number.isNaN(ts) && last?.ts !== undefined) {
      last.message += `\n${line}`;
    } else {
      entries.push(Number.isNaN(ts) ? { message: line } : { ts, message: line });
    }
  }
  return entries;
}

const recoveries = new Map<string, Promise<void>>();

/**
 * Move the panic log's entries into the shared crash log, then empty the file once they are stored.
 *
 * A panic on a background thread reaches no JavaScript handler, so the hook's
 * file is its only record and nothing else reads it. Each entry keeps the time
 * the hook logged, so a file that could not be emptied is stored once, not again
 * on every launch. Recoveries of one file share a single run. The file is emptied
 * and not deleted, and marked again, so the hook keeps appending to the inode
 * that carries the backup mark. It is kept whole when it cannot be read or the
 * entries cannot be stored, so a later launch tries again. Never throws.
 */
export function recoverPanicLog(dbPath: string): Promise<void> {
  const path = panicLogPath(dbPath);
  const running = recoveries.get(path);
  if (running) return running;
  const run = recoverPanicLogOnce(path).finally(() => recoveries.delete(path));
  recoveries.set(path, run);
  return run;
}

async function recoverPanicLogOnce(path: string): Promise<void> {
  try {
    const uri = `file://${path}`;
    if (!(await FileSystem.getInfoAsync(uri)).exists) return;
    const entries = parsePanicEntries(await FileSystem.readAsStringAsync(uri)).slice(
      -MAX_PANIC_LINES
    );
    await recordCrashes(
      entries.map(({ ts, message }) => ({ source: 'rust-panic', fatal: true, message, ts }))
    );
    await FileSystem.writeAsStringAsync(uri, '');
    excludeExistingFromBackup(uri);
  } catch {
    // Recovering a record must never fail a launch.
  }
}
