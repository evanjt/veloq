// The shared mechanics of the install patches that edit one package's installed source.
//
// These stay scripts with a hash and a version rather than diffs applied by a patching tool:
// a diff patcher has no check mode for the gates, no copy of a linked package before it writes,
// and only warns when the package version moves, where a patch written against one release
// must refuse every other.
//
// A patch is defined by its spec:
//   id         names the patch in its messages
//   label      the phrase its errors use ("Screens sheet hide patch")
//   package    the installed package it edits
//   version    the one release it applies to
//   hash       the sha256 of the shipped source of `file`
//   file       the edited file, relative to the package
//   edits      [shipped, patched] pairs, each applied once
//   superseded earlier `edits` lists, so a package patched by an earlier revision is read back
//              to what it ships and brought to the current one
//   files      in place of the four above, a list of { file, hash, edits, superseded }, for a
//              patch that has to edit several files of the package together
//   extraFiles files the patch adds, { file, source }
//
// No two patches edit one file: each checks the file's hash with only its own edits taken out.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const hash = (source) => createHash('sha256').update(source).digest('hex');

function replaceOnce(source, from, to, changed) {
  const at = source.indexOf(from);
  if (at === -1 || at !== source.lastIndexOf(from)) throw new Error(changed);
  return source.slice(0, at) + to + source.slice(at + from.length);
}

/** The edits to one file: patching what the package ships, and reading a patched file back. */
function defineEdits({ hash: expectedHash, edits, superseded = [] }, changed) {
  const patchOriginal = (source) =>
    edits.reduce(
      (text, [shipped, patched]) => replaceOnce(text, shipped, patched, changed),
      source
    );

  /** The source with the patch taken out, which is what the package ships. */
  const unpatchWith = (list, source) =>
    list.reduce(
      (text, [shipped, patched]) =>
        text.includes(patched) ? text.replace(patched, shipped) : text,
      source
    );
  const unpatchSource = (source) =>
    [...superseded, edits].reduce((text, list) => unpatchWith(list, text), source);

  function patchSource(source, shippedHash = expectedHash) {
    if (hash(source) === shippedHash) return patchOriginal(source);
    const original = unpatchSource(source);
    if (hash(original) !== shippedHash) throw new Error(changed);
    const current = patchOriginal(original);
    if (current === source) return source;
    const earlier = superseded.some(
      (list) =>
        list.reduce((text, [from, to]) => replaceOnce(text, from, to, changed), original) === source
    );
    if (!earlier) throw new Error(changed);
    return current;
  }

  return { patchSource, unpatchSource };
}

function definePatch(spec) {
  const { id, label, version } = spec;
  const changed = `${spec.sourceName} source changed`;
  const extraFiles = spec.extraFiles ?? [];
  const files = (
    spec.files ?? [
      { file: spec.file, hash: spec.hash, edits: spec.edits, superseded: spec.superseded },
    ]
  ).map((file) => ({ ...file, ...defineEdits(file, changed) }));
  const [first] = files;

  function applyPatch(root, check = false, expectedHash = first.hash) {
    const modules = path.join(root, 'node_modules');
    const entry = path.join(modules, spec.package);
    if (!fs.existsSync(entry)) throw new Error(`${spec.package} is missing`);
    const found = JSON.parse(fs.readFileSync(path.join(entry, 'package.json'), 'utf8')).version;
    if (found !== version) {
      throw new Error(`${label} requires version ${version}, found ${found}`);
    }
    const edited = files.map((file) => {
      const target = path.join(entry, file.file);
      const original = fs.readFileSync(target, 'utf8');
      const patched = file.patchSource(original, file === first ? expectedHash : file.hash);
      return { target, source: patched, done: original === patched };
    });
    const added = extraFiles.map((extra) => {
      const target = path.join(entry, extra.file);
      return { target, source: extra.source, done: readIfPresent(target) === extra.source };
    });
    const complete = [...edited, ...added].every((written) => written.done);
    if (check) {
      if (!complete) throw new Error(`${label} is missing`);
      return;
    }
    if (complete) return;
    if (fs.lstatSync(modules).isSymbolicLink()) {
      throw new Error(`${label} cannot write through a shared node_modules link`);
    }
    if (fs.lstatSync(entry).isSymbolicLink()) {
      const copy = fs.mkdtempSync(path.join(modules, `.${id}-`));
      fs.cpSync(fs.realpathSync(entry), copy, { recursive: true });
      fs.unlinkSync(entry);
      fs.renameSync(copy, entry);
    }
    for (const extra of added) {
      fs.mkdirSync(path.dirname(extra.target), { recursive: true });
      fs.writeFileSync(extra.target, extra.source);
    }
    for (const file of edited) fs.writeFileSync(file.target, file.source);
  }

  return {
    patchSource: first.patchSource,
    unpatchSource: first.unpatchSource,
    applyPatch,
    FILE: first.file,
    FILES: files.map(({ file, patchSource, unpatchSource }) => ({
      file,
      patchSource,
      unpatchSource,
    })),
    VERSION: version,
    PACKAGE: spec.package,
  };
}

function readIfPresent(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

/** Runs `applyPatch` from the command line, `--check` being the gate's read-only form. */
function runCli(id, applyPatch) {
  try {
    applyPatch(process.cwd(), process.argv.includes('--check'));
  } catch (error) {
    console.error(`patch-${id}: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { definePatch, runCli, hash };
