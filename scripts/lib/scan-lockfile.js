// The lockfile a cargo-audit scan reads, when the manifest replaces a crate with a path copy.
//
// cargo-audit matches an advisory against packages that carry a registry source. A package
// named under `[patch.crates-io]` with a `path` is built from that path, so its lock entry has no
// `source` line, and a scan of the lockfile as written skips it. The scan copy gives each such
// package the registry source line, which is the only field the match reads: the checksum is not
// needed, and the lockfile itself is left as it was.

const REGISTRY = 'registry+https://github.com/rust-lang/crates.io-index';

/** The names of the crates `[patch.crates-io]` replaces with a path copy. */
function patchedCrates(manifestText) {
  const names = new Set();
  let inPatchTable = false;
  for (const raw of manifestText.split('\n')) {
    const line = raw.trim();
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      inPatchTable = header[1].trim() === 'patch.crates-io';
      continue;
    }
    if (!inPatchTable) continue;
    const entry = /^"?([A-Za-z0-9_-]+)"?\s*=\s*\{(.*)\}\s*$/.exec(line);
    if (entry && /\bpath\s*=/.test(entry[2])) names.add(entry[1]);
  }
  return names;
}

/**
 * The lockfile text with the registry source line added to every `[[package]]` entry that the
 * manifest patches with a path and that carries no source of its own. Lines are inserted directly
 * after the entry's `version` line, the position cargo writes them in.
 */
function scanLockfile(lockText, manifestText) {
  const patched = patchedCrates(manifestText);
  if (patched.size === 0) return lockText;

  const lines = lockText.split('\n');
  const blockStarts = [];
  lines.forEach((line, index) => {
    if (line === '[[package]]') blockStarts.push(index);
  });

  const insertAfter = [];
  blockStarts.forEach((start, block) => {
    const end = block + 1 < blockStarts.length ? blockStarts[block + 1] : lines.length;
    let name = null;
    let versionAt = -1;
    let hasSource = false;
    for (let i = start + 1; i < end; i += 1) {
      const nameMatch = /^name = "(.*)"$/.exec(lines[i]);
      if (nameMatch) name = nameMatch[1];
      if (versionAt < 0 && /^version = /.test(lines[i])) versionAt = i;
      if (/^source = /.test(lines[i])) hasSource = true;
    }
    if (name !== null && patched.has(name) && !hasSource && versionAt >= 0) {
      insertAfter.push(versionAt);
    }
  });

  if (insertAfter.length === 0) return lockText;

  const out = [];
  let next = 0;
  lines.forEach((line, index) => {
    out.push(line);
    if (next < insertAfter.length && insertAfter[next] === index) {
      out.push(`source = "${REGISTRY}"`);
      next += 1;
    }
  });
  return out.join('\n');
}

module.exports = { scanLockfile, patchedCrates };
