// Where `npm run gallery -- --publish` puts a finished run. The served folder holds only the
// latest run, replaced each time, and a static file server on the WireGuard address serves it.
// Nothing is sent unless the flag is given, and the flag needs the target to be configured.
//
// The folder is replaced only when it is missing, empty, or a gallery sheet left by an earlier run.
// Anything else is refused and left as it is. A local folder is replaced by a swap: the run is
// written beside it, and only then does it take the folder's place, so a run that fails leaves the
// previous one served. A host folder is filled in a temporary local folder and sent with
// `rsync --delete`, which removes every file in the served folder that the run does not hold.

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface PublishEnvironment {
  /** Served folder: an absolute local path, or `host:/absolute/path` reached over ssh. */
  VELOQ_GALLERY_PUBLISH_TO?: string | undefined;
  /** Address the served folder answers on. */
  VELOQ_GALLERY_PUBLISH_URL?: string | undefined;
}

export interface PublishTarget {
  /** The ssh host, for a `host:/path` target. */
  host?: string;
  /** The absolute path of the served folder on that machine. */
  path: string;
  url: string;
}

/** What the served folder holds, read before anything is replaced. */
export type TargetState =
  | { kind: 'missing' }
  | { kind: 'file' }
  | { kind: 'folder'; entries: string[]; title: string | undefined };

export type PublishPlan = { target: PublishTarget } | { refusal: string };

export type InspectTarget = (target: PublishTarget) => TargetState;

const GALLERY_TITLE = /^Gallery \S+$/;

/** The title of a gallery sheet: its `<title>` as written by `scripts/lib/contactSheet.ts`. */
function htmlTitle(html: string): string | undefined {
  return /<title>([^<]*)<\/title>/.exec(html)?.[1];
}

/** Reads the served folder on this machine. */
export function inspectLocalTarget(path: string): TargetState {
  if (!existsSync(path)) return { kind: 'missing' };
  if (!statSync(path).isDirectory()) return { kind: 'file' };
  const index = join(path, 'index.html');
  return {
    kind: 'folder',
    entries: readdirSync(path),
    title: existsSync(index) ? htmlTitle(readFileSync(index, 'utf8')) : undefined,
  };
}

/** The script `sh -s` runs on the host, reading the folder with the same answer as the local read. */
const REMOTE_LISTING = `p=$1
if [ ! -e "$p" ]; then echo missing; exit 0; fi
if [ ! -d "$p" ]; then echo file; exit 0; fi
echo folder
ls -A "$p" || exit 1
t=
if [ -f "$p/index.html" ]; then
  t=$(sed -n 's|.*<title>\\([^<]*\\)</title>.*|\\1|p' "$p/index.html" | head -n 1)
fi
printf 'title %s\\n' "$t"
`;

/** Reads the listing `REMOTE_LISTING` printed. Anything that is not that listing is an error. */
export function parseTargetListing(text: string): TargetState {
  const rows = text.split('\n').filter((row) => row !== '');
  const [head] = rows;
  if (head === 'missing') return { kind: 'missing' };
  if (head === 'file') return { kind: 'file' };
  const last = rows.at(-1) ?? '';
  if (head !== 'folder' || !last.startsWith('title')) {
    throw new Error('the host did not answer with a listing of the served folder');
  }
  const title = last.slice('title'.length).trim();
  return { kind: 'folder', entries: rows.slice(1, -1), title: title || undefined };
}

/** Reads the served folder on the host the target names, through one ssh call. */
export function inspectRemoteTarget(host: string, path: string): TargetState {
  const quoted = `'${path.replace(/'/g, `'\\''`)}'`;
  const text = execFileSync('ssh', [host, 'sh', '-s', '--', quoted], {
    input: REMOTE_LISTING,
    encoding: 'utf8',
  });
  return parseTargetListing(text);
}

/** Reads the served folder wherever it is. */
export function inspectTarget(target: PublishTarget): TargetState {
  return target.host
    ? inspectRemoteTarget(target.host, target.path)
    : inspectLocalTarget(target.path);
}

/** Parses the served folder setting, or says why there is none. */
export function publishTarget(env: PublishEnvironment): PublishTarget | { refusal: string } {
  const to = env.VELOQ_GALLERY_PUBLISH_TO?.trim();
  const url = env.VELOQ_GALLERY_PUBLISH_URL?.trim();
  if (!to || !url) {
    return {
      refusal: 'set VELOQ_GALLERY_PUBLISH_TO (the served folder) and VELOQ_GALLERY_PUBLISH_URL',
    };
  }
  const remote = /^([A-Za-z0-9][\w.@-]*):(\/.*)$/.exec(to);
  const host = remote?.[1];
  const path = (remote?.[2] ?? to).replace(/\/+$/, '');
  if (!remote && !to.startsWith('/')) {
    return {
      refusal: `VELOQ_GALLERY_PUBLISH_TO must be an absolute path or host:/absolute/path, not "${to}"`,
    };
  }
  if (path === '') {
    return { refusal: 'VELOQ_GALLERY_PUBLISH_TO must name a folder below the filesystem root' };
  }
  return { ...(host ? { host } : {}), path, url };
}

/** Why the served folder cannot be replaced, or null when it can. */
function targetRefusal(target: PublishTarget, state: TargetState): string | null {
  const where = target.host ? `${target.host}:${target.path}` : target.path;
  if (state.kind === 'missing') return null;
  if (state.kind === 'file') return `${where} is a file, not a folder; refusing to replace it`;
  if (state.entries.length === 0) return null;
  if (state.title === undefined) {
    return `${where} holds ${state.entries.length} file(s) and no index.html; refusing to replace it`;
  }
  if (!GALLERY_TITLE.test(state.title)) {
    return `${where} holds an index.html titled "${state.title}", not a gallery sheet; refusing to replace it`;
  }
  return null;
}

/**
 * The served folder a run replaces, or why there is none. `inspect` reads what the folder holds
 * first; the folder is replaced only when that is not refused.
 */
export function publishPlan(
  requested: boolean,
  env: PublishEnvironment,
  inspect: InspectTarget = inspectTarget
): PublishPlan | null {
  if (!requested) return null;
  const target = publishTarget(env);
  if ('refusal' in target) return target;
  const refusal = targetRefusal(target, inspect(target));
  if (refusal) return { refusal };
  return { target };
}

/** Why `--publish` cannot be given with this `--out`, or null. A published run has one home. */
export function publishFlagRefusal(publish: boolean, out: string | undefined): string | null {
  return publish && out !== undefined
    ? '--publish replaces the served folder, so it cannot be given with --out'
    : null;
}

/**
 * Replaces the folder at `path` with what `fill` writes into a folder beside it. `fill` runs before
 * anything is renamed, so a fill that throws leaves the folder as it was. The previous folder is
 * renamed aside and removed only once the new one is in place.
 */
export function replaceLocalFolder(path: string, fill: (dir: string) => void): void {
  const next = `${path}.next`;
  const previous = `${path}.prev`;
  rmSync(next, { recursive: true, force: true });
  rmSync(previous, { recursive: true, force: true });
  mkdirSync(next);
  try {
    fill(next);
  } catch (error) {
    rmSync(next, { recursive: true, force: true });
    throw error;
  }
  const replacing = existsSync(path);
  if (replacing) renameSync(path, previous);
  try {
    renameSync(next, path);
  } catch (error) {
    if (replacing) renameSync(previous, path);
    rmSync(next, { recursive: true, force: true });
    throw error;
  }
  rmSync(previous, { recursive: true, force: true });
}

/** Sends a folder to the host's served folder, replacing what the folder holds. */
function sendFolder(from: string, target: PublishTarget): void {
  execFileSync('rsync', ['-a', '--delete', `${from}/`, `${target.host}:${target.path}/`], {
    stdio: 'inherit',
  });
}

/**
 * Puts the run `fill` writes into the served folder. A local folder is replaced by
 * `replaceLocalFolder`. A host folder is filled in a temporary local folder, which `send` copies
 * over and which is removed afterwards, whether the copy succeeded or not.
 */
export function publishRun(
  target: PublishTarget,
  fill: (dir: string) => void,
  send: (from: string, target: PublishTarget) => void = sendFolder
): void {
  if (!target.host) {
    replaceLocalFolder(target.path, fill);
    return;
  }
  const staging = mkdtempSync(join(tmpdir(), 'gallery-staging-'));
  try {
    fill(staging);
    send(staging, target);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** A run folder name on the device: one plain name, never a path or a word the shell would split. */
const RUN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The run folders to remove from the device once `run` is published: that run and every earlier
 * one listed in `before`. A name that is not a plain run folder name is left out.
 */
export function runsToRemove(before: readonly string[], run: string): string[] {
  return [...new Set([...before, run])].filter((name) => RUN_NAME.test(name));
}
