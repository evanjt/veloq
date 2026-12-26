/**
 * Which record zips a carrier the athlete cannot browse deletes after a run.
 *
 * Such a carrier shares the athlete's account storage, so a zip a day would
 * grow it without bound. The rule keeps the newest few zips, then the newest
 * of each of the most recent weeks and of each of the most recent months, and
 * names the rest. The zip a run just wrote is never named, and a run whose
 * own write is not in the listing names nothing, so a failed write cannot cost
 * the athlete the zips that are still the only copies.
 *
 * A sealed record is the only thing that opens the packs of its own key, and a
 * new phone writes under a new key, so the newest record of every key stays
 * whatever the rule says, and a sealed record whose key is not known stays too.
 */

import { safeGetTime } from '@/shared/format/format';

/** Newest zips kept whatever their age. */
const KEEP_RECENT = 7;
/** Recent distinct weeks that keep their newest zip. */
const KEEP_WEEKS = 8;
/** Recent distinct months that keep their newest zip. */
const KEEP_MONTHS = 12;

interface Listed {
  id: string;
  timestamp: string;
  sealed?: boolean;
}

/** The local date of the Monday of the week an instant falls in, as a key. */
function weekKey(at: Date): string {
  const monday = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return `${monday.getFullYear()}-${monday.getMonth()}-${monday.getDate()}`;
}

function monthKey(at: Date): string {
  return `${at.getFullYear()}-${at.getMonth()}`;
}

/**
 * The ids to delete: those outside the rule, never `writtenId` or `protectedId` (the record an
 * unfinished restore waits on), none when `writtenId` is not listed. `keyIds` maps a sealed
 * record's id to the key id in its header.
 */
export function backupsToPrune(
  entries: readonly Listed[],
  writtenId: string,
  keyIds?: ReadonlyMap<string, string>,
  protectedId?: string
): string[] {
  if (!entries.some((entry) => entry.id === writtenId)) return [];

  const dated = entries
    .map((entry) => ({ id: entry.id, at: safeGetTime(new Date(entry.timestamp)) }))
    .filter((entry) => entry.at > 0)
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));

  const keep = new Set<string>([writtenId]);
  if (protectedId !== undefined) keep.add(protectedId);
  for (const entry of dated.slice(0, KEEP_RECENT)) keep.add(entry.id);

  const weeks = new Set<string>();
  const months = new Set<string>();
  for (const entry of dated) {
    const at = new Date(entry.at);
    const week = weekKey(at);
    if (!weeks.has(week) && weeks.size < KEEP_WEEKS) {
      weeks.add(week);
      keep.add(entry.id);
    }
    const month = monthKey(at);
    if (!months.has(month) && months.size < KEEP_MONTHS) {
      months.add(month);
      keep.add(entry.id);
    }
  }

  if (keyIds) {
    const sealed = new Set(entries.filter((entry) => entry.sealed).map((entry) => entry.id));
    const keysKept = new Set<string>();
    for (const entry of dated) {
      if (!sealed.has(entry.id)) continue;
      const keyId = keyIds.get(entry.id);
      if (keyId === undefined) {
        keep.add(entry.id);
      } else if (keep.has(entry.id)) {
        keysKept.add(keyId);
      }
    }
    for (const entry of dated) {
      const keyId = sealed.has(entry.id) ? keyIds.get(entry.id) : undefined;
      if (keyId === undefined || keysKept.has(keyId)) continue;
      keysKept.add(keyId);
      keep.add(entry.id);
    }
  }

  return dated.filter((entry) => !keep.has(entry.id)).map((entry) => entry.id);
}

/** Reads the key id in a sealed record's header, or null when it cannot be read. */
export type KeyIdOf = (backupId: string) => Promise<string | null>;

/**
 * The ids to delete from a listing, with the key id of each sealed record read
 * through `keyIdOf`. Without a reader no sealed record's key is known, so the
 * rule keeps every sealed record rather than guess.
 */
export async function prunable(
  entries: readonly Listed[],
  writtenId: string,
  keyIdOf?: KeyIdOf,
  protectedId?: string
): Promise<string[]> {
  const keyIds = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.sealed || !keyIdOf) continue;
    const keyId = await keyIdOf(entry.id).catch(() => null);
    if (keyId) keyIds.set(entry.id, keyId);
  }
  return backupsToPrune(entries, writtenId, keyIds, protectedId);
}
