// The tracked files and their bytes, both out of the index.
//
// Every worktree merges through one checkout and the whole-tree guards run
// there on every commit and every merge, so a guard that lists the index but
// reads the bytes off the disk judges whichever session happens to have a file
// open. On 2026-09-15 two em dashes inside another session's in-flight binding
// regeneration failed `npm run audit` for the fleet, on a file nobody was
// merging. The lint ceiling had been fixed for exactly that, and the defect
// was still live in three guards written after it.
//
// The bytes come back as buffers rather than strings: a guard has to tell text
// from a binary blob before it decodes, and the index holds both.

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

// `cwd` does not decide which repository git reads. The pre-commit hook exports
// GIT_DIR and GIT_INDEX_FILE, and those win, so a guard pointed at a fixture
// with --root would list the repository's own files instead. Drop them.
//
// Only these pointers go. Every other GIT_ variable stays, because the gate
// lanes set GIT_CONFIG_GLOBAL=/dev/null on purpose (scripts/gate-lane-env.sh),
// so a guard ignores the developer's global git config, and a scrub of the
// whole GIT_ prefix would lift that.
const INHERITED = [
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_WORK_TREE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_COMMON_DIR',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_PREFIX',
  'GIT_CEILING_DIRECTORIES',
];

/** `process.env` with every inherited git pointer removed. */
export function gitFreeEnv(base = process.env) {
  const env = { ...base };
  for (const key of INHERITED) delete env[key];
  return env;
}

function git(root, args, input) {
  return execFileSync('git', args, {
    cwd: root,
    env: gitFreeEnv(),
    input,
    // A generated blob is megabytes and the listings are long. The default
    // 1 MB is what failed elsewhere, so this is room rather than a limit.
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
}

// Pictures are binary blobs no guard judges as text, and the docs pictures
// alone passed 256 MB. A picture is read only when the pathspec names it, which
// is how the icon guard reads the one PNG it decodes.
const PICTURE = /\.(png|jpe?g|gif|webp|ico|heic)$/i;

// The most blob bytes one `cat-file` reply carries. A blob larger than this is
// read alone, so the reply is never larger than its biggest blob plus headers.
const CHUNK_BYTES = 64 * 1024 * 1024;

/** The sizes git holds for each of `files`, in order, `null` for a non-blob. */
function blobSizes(root, files) {
  const reply = git(root, ['cat-file', '--batch-check', '-z'], files.map((f) => `:${f}\0`).join(''))
    .toString('utf8')
    .split('\n');
  // A `missing` reply names its path, and a path holding a newline breaks the
  // line count: then every file counts as unsized and the chunks fall to one.
  if (reply.length - 1 !== files.length) return files.map(() => null);
  return files.map((_, i) => {
    const size = Number(reply[i]?.split(' ')[2]);
    return Number.isFinite(size) ? size : null;
  });
}

/** `files` in runs whose blobs total at most `CHUNK_BYTES`, order kept. */
function* chunksOf(root, files) {
  const sizes = blobSizes(root, files);
  let run = [];
  let total = 0;
  for (let i = 0; i < files.length; i += 1) {
    const size = sizes[i] ?? 0;
    if (run.length > 0 && total + size > CHUNK_BYTES) {
      yield run;
      run = [];
      total = 0;
    }
    run.push(files[i]);
    total += size;
  }
  if (run.length > 0) yield run;
}

/** One `cat-file` over `files`, into `sources`; how many replies it walked. */
function readChunk(root, files, sources, unreadable) {
  // `-z` so the requests are NUL-delimited, the way `ls-files -z` answered. A
  // path holding a newline is two requests to a line-delimited `--batch`, and
  // the replies then stop matching the requests: the walk reads a header
  // where a blob should be, gives up, and hands back a short map.
  const batch = git(
    root,
    ['cat-file', '--batch', '-z'],
    files.map((file) => `:${file}\0`).join('')
  );
  let at = 0;
  let read = 0;
  for (const file of files) {
    const newline = batch.indexOf(0x0a, at);
    if (newline === -1) break;
    const parts = batch.subarray(at, newline).toString('utf8').split(' ');
    read += 1;
    // A bodiless answer is stepped over, not read for a length. A gitlink
    // answers `<sha> submodule` and has no bytes. Every other one is a file
    // the listing named and git could not read (`missing`, or unmerged), and
    // is recorded so it is reported rather than dropped.
    const size = Number(parts[2]);
    if (!Number.isFinite(size)) {
      if (parts[parts.length - 1] !== 'submodule') unreadable.add(file);
      at = newline + 1;
      continue;
    }
    const start = newline + 1;
    sources.set(file, batch.subarray(start, start + size));
    at = start + size + 1;
  }
  return read;
}

/**
 * The tracked paths under `pathspec`, each with the bytes the index holds.
 *
 * A path the index lists but has no blob for, which is a submodule entry,
 * is left out rather than reported: there is nothing to read.
 */
export function indexedSources(root, pathspec = []) {
  const files = git(root, ['ls-files', '-z', '--', ...pathspec], undefined)
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .filter((file) => !PICTURE.test(file) || pathspec.includes(file));
  if (files.length === 0) return new Map();

  const sources = new Map();
  const unreadable = new Set();
  let read = 0;
  for (const chunk of chunksOf(root, files)) {
    read += readChunk(root, chunk, sources, unreadable);
  }

  // A reply that does not answer every request means the walk lost its place,
  // and a short map read by a guard is a clean tree over files nobody read. Say
  // so rather than hand it back: a guard never reports clean over a short read.
  if (read !== files.length) {
    throw new Error(
      `indexedSources: asked git for ${files.length} files and could only read ${read}. ` +
        'The batch reply stopped matching the request list, so the tree was not read.'
    );
  }
  // A file the guard never saw is not a clean file. Say which, so the reader
  // can tell a pruned object from an unfinished merge.
  if (unreadable.size > 0) {
    throw new Error(
      `indexedSources: the index names ${unreadable.size} file(s) git could not read: ` +
        `${[...unreadable].join(', ')}. ` +
        'A blob missing from the object store, or a path left unmerged, so the tree was not read.'
    );
  }
  return sources;
}

/** The same shape off the disk, for a root that is not a checkout. */
export function diskSources(root, files) {
  const sources = new Map();
  for (const file of files) {
    try {
      sources.set(file, readFileSync(join(root, file)));
    } catch {
      continue;
    }
  }
  return sources;
}

/**
 * Refuse a corpus the guard could not see, rather than reporting it clean.
 *
 * A guard that reads a listing and finds none of it answers "nothing is over
 * the ceiling" and exits 0, which is indistinguishable from a clean tree.
 * Four went that way on 2026-09-15, two of them ratchets, which can only ever
 * fail on a rise and so can never notice an undercount. Empty is a fact about
 * a fixture and never about this repository: there is no checkout here with
 * nothing tracked under `src`.
 */
export function refuseEmptyListing(sources, what) {
  if (sources.size > 0) return;
  console.error(`${what}: read nothing, so nothing was checked.`);
  console.error('');
  console.error('Either the tracked sources could not be listed, or git was pointed at');
  console.error('another tree: the variables a hook inherits beat the directory this');
  console.error('was run in. A clean answer over an empty listing is not an answer.');
  process.exit(1);
}

function isCheckoutRoot(root) {
  try {
    const top = git(root, ['rev-parse', '--show-toplevel'], undefined).toString('utf8').trim();
    return realpathSync(top) === realpathSync(root);
  } catch {
    return false;
  }
}

function diskTree(root, pathspec) {
  const sources = new Map();
  const visit = (rel) => {
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      try {
        sources.set(rel, readFileSync(join(root, rel)));
      } catch {
        // A pathspec naming nothing is an empty listing, as it is for git.
      }
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) sources.set(child, readFileSync(join(root, child)));
    }
  };
  for (const spec of pathspec.length > 0 ? pathspec : ['']) visit(spec);
  return sources;
}

/**
 * The files under `pathspec` as the tree this commit or merge records, keyed by
 * a slash-separated path relative to `root`.
 *
 * A whole-tree guard that walks the disk judges whichever session has a file
 * open in the shared checkout, so inside a checkout this reads the index. A
 * root that is not a checkout is a fixture, and has only its disk to read.
 */
export function treeSources(root, pathspec = []) {
  return isCheckoutRoot(root) ? indexedSources(root, pathspec) : diskTree(root, pathspec);
}

/**
 * One file's text as the tree records it, or `undefined` when the tree has no
 * such file. A drift check compares a generated file with its source, and
 * reading either off the disk judges whichever half another session has open.
 * A write path keeps the disk: it has to change the file the checkout shows.
 */
export function trackedText(root, file) {
  if (!isCheckoutRoot(root)) {
    try {
      return readFileSync(join(root, file), 'utf8');
    } catch {
      return undefined;
    }
  }
  try {
    return git(root, ['show', `:${file}`], undefined).toString('utf8');
  } catch {
    return undefined;
  }
}

/**
 * A guard's baseline as the index records it, when the baseline sits in a
 * checkout and the index holds it, else off the disk.
 *
 * A guard counts the sources the index holds, so it judges them against the
 * baseline the index holds too. Read off the disk, the baseline is whatever the
 * checkout shows: a change carried onto a new head unstaged has its new
 * baseline on the disk and its old sources in the index, and the guard fails a
 * change it never read. A baseline the index does not hold yet, and one outside
 * any checkout, such as a test fixture's, is read off the disk.
 */
export function baselineText(file) {
  let top;
  try {
    top = git(dirname(file), ['rev-parse', '--show-toplevel'], undefined).toString('utf8').trim();
  } catch {
    return readFileSync(file, 'utf8');
  }
  const rel = relative(realpathSync(top), realpathSync(file)).split(sep).join('/');
  if (rel.startsWith('..')) return readFileSync(file, 'utf8');
  return trackedText(top, rel) ?? readFileSync(file, 'utf8');
}

/**
 * `trackedText` for a file the guard cannot run without. A missing one is an
 * error, not an empty answer, the same refusal `refuseEmptyListing` makes for a
 * listing.
 */
export function requiredTrackedText(root, file) {
  const text = trackedText(root, file);
  if (text === undefined) throw new Error(`${file} is not in the tree`);
  return text;
}

/**
 * `treeSources` shaped for a guard that walks directories: `files` lists the
 * absolute paths under a directory that `accept` takes (given the path relative
 * to `root`), `text` and `has` answer for one absolute path.
 */
export function treeView(root, pathspec = []) {
  const sources = treeSources(root, pathspec);
  const relOf = (file) => relative(root, file).split(sep).join('/');
  return {
    files(dir, accept = () => true) {
      const prefix = `${relOf(dir)}/`;
      const out = [];
      for (const rel of sources.keys()) {
        if (rel.startsWith(prefix) && accept(rel)) out.push(join(root, rel));
      }
      return out;
    },
    has: (file) => sources.has(relOf(file)),
    text: (file) => sources.get(relOf(file))?.toString('utf8'),
  };
}
