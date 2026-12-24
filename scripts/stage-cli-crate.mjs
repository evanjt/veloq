#!/usr/bin/env node
// Stage the `veloq` command as the one crate the registry holds.
//
// The command builds on libraries that live only in this workspace, and a published crate may
// depend only on published crates. So the staged crate carries each library's source as a module
// of the command's own library, their dependencies in its manifest, the files they read from
// elsewhere in the repository, and the Connect page's build. `tracematch` stays a registry
// dependency, so the version the manifest names has to be published first.
//
// Usage: node scripts/stage-cli-crate.mjs --page <connect page folder> --out <empty or new folder>

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COMMAND = 'veloq-cli';
const LIBRARIES = ['veloq-link', 'veloq-import', 'veloq-link-client'];
const REPOSITORY = 'https://github.com/evanjt/veloq';
const moduleName = (crate) => crate.replaceAll('-', '_');
const LIBRARY_NAMES = LIBRARIES.map(moduleName).join('|');
const LIBRARY_PATH = new RegExp(`\\b(${LIBRARY_NAMES})::`, 'g');
const OWN_OR_LIBRARY_PATH = new RegExp(`\\bcrate::|\\b(${LIBRARY_NAMES})::`, 'g');

// The published crate names `lzma-rust2` and `sevenz-rust2` by version, so it gets the registry's
// copies and none of the files in vendor/patches. These only reroute SHA-256 and mark sources,
// which the registry copies do equivalently. Any other patch file changes what the decoder does
// and would be missing from the command it publishes.
const NEUTRAL_PATCHES = ['hash.patch', 'notes.patch'];

/** Refuses to stage while a vendored decoder carries a change the published crate would lose. */
function refuseBehaviourPatches(root) {
  const folder = join(root, 'modules/veloqrs/rust/vendor/patches');
  const changing = existsSync(folder)
    ? readdirSync(folder).filter((n) => n.endsWith('.patch') && !NEUTRAL_PATCHES.includes(n))
    : [];
  if (changing.length) {
    throw new Error(
      `${changing.join(', ')} change the vendored decoders' behaviour, and the staged crate takes ` +
        'the unpatched registry copies. Publish the patched decoders first, or carry them as modules.'
    );
  }
}

/** The workspace's manifests as cargo reads them, with inherited values filled in. */
function workspacePackages(root) {
  const out = execFileSync(
    'cargo',
    ['metadata', '--no-deps', '--locked', '--format-version', '1'],
    {
      cwd: join(root, 'modules/veloqrs/rust'),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }
  );
  return new Map(JSON.parse(out).packages.map((pkg) => [pkg.name, pkg]));
}

/** Every `package/feature` the command's build switches on, defaults included. */
function enabledFeatures(packages) {
  const enabled = new Set();
  const enable = (owner, item) => {
    const [first, second] = item.split('/');
    if (second) {
      if (packages.has(first.replace('?', ''))) enable(first.replace('?', ''), second);
      return;
    }
    const key = `${owner}/${item}`;
    if (enabled.has(key)) return;
    enabled.add(key);
    for (const next of packages.get(owner).features[item] ?? []) enable(owner, next);
  };
  const visit = (name) => {
    for (const dependency of packages.get(name).dependencies) {
      if (dependency.kind || !LIBRARIES.includes(dependency.name)) continue;
      if (dependency.uses_default_features) enable(dependency.name, 'default');
      dependency.features.forEach((feature) => enable(dependency.name, feature));
      visit(dependency.name);
    }
  };
  visit(COMMAND);
  return enabled;
}

/** The registry dependencies of the command and its libraries, one entry per name and target. */
function mergedDependencies(packages) {
  const enabled = enabledFeatures(packages);
  const merged = new Map();
  for (const owner of [COMMAND, ...LIBRARIES]) {
    for (const dependency of packages.get(owner).dependencies) {
      if (dependency.kind || LIBRARIES.includes(dependency.name)) continue;
      const { name, req, target } = dependency;
      if (
        dependency.optional &&
        !enabled.has(`${owner}/${name}`) &&
        !enabled.has(`${owner}/dep:${name}`)
      )
        continue;
      if (req === '*') throw new Error(`${owner} names no version for ${name}`);
      const key = `${target ?? ''} ${name}`;
      const held = merged.get(key);
      if (held && held.req !== req) {
        throw new Error(`${name} is asked for at ${held.req} and at ${req}`);
      }
      merged.set(key, {
        name,
        req,
        target,
        defaults: (held?.defaults ?? false) || dependency.uses_default_features,
        features: [...new Set([...(held?.features ?? []), ...dependency.features])].sort(),
      });
    }
  }
  return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function manifest(packages) {
  const command = packages.get(COMMAND);
  const enabled = enabledFeatures(packages);
  // A library's feature gates its code by name, so the staged crate declares each one and turns
  // on those the command asks for.
  const declared = new Set(
    [COMMAND, ...LIBRARIES].flatMap((name) => Object.keys(packages.get(name).features))
  );
  declared.delete('default');
  const on = [...declared].filter((feature) =>
    LIBRARIES.some((library) => enabled.has(`${library}/${feature}`))
  );
  const lines = [
    '[package]',
    `name = ${JSON.stringify(command.name)}`,
    `version = ${JSON.stringify(command.version)}`,
    `edition = ${JSON.stringify(command.edition)}`,
    `authors = ${JSON.stringify(command.authors)}`,
    `license = ${JSON.stringify(command.license)}`,
    `description = ${JSON.stringify(command.description)}`,
    `repository = ${JSON.stringify(REPOSITORY)}`,
    'readme = "README.md"',
    '',
    '[[bin]]',
    'name = "veloq"',
    'path = "src/main.rs"',
    '',
    '[features]',
    `default = ${JSON.stringify(on.sort())}`,
    ...[...declared].sort().map((feature) => `${feature} = []`),
  ];
  for (const { name, req, target, defaults, features } of mergedDependencies(packages)) {
    const table = target ? `target.'${target}'.dependencies` : 'dependencies';
    lines.push('', `[${table}.${name}]`, `version = ${JSON.stringify(req)}`);
    if (!defaults) lines.push('default-features = false');
    if (features.length) lines.push(`features = ${JSON.stringify(features)}`);
  }
  // The workspace's release profile, which a crate built on its own would not otherwise get.
  lines.push('', '[profile.release]', 'lto = true', 'codegen-units = 1', '', '[workspace]', '');
  return lines.join('\n');
}

/**
 * The readme the published crate carries, written from the command's manifest. The repository
 * ignores markdown outside a few named files, so the staged crate makes its own readme rather
 * than reading one from the tree.
 */
function readme(command) {
  return [
    `# ${command.name}`,
    '',
    command.description,
    '',
    `Install with \`cargo install ${command.name}\`. The command is \`veloq\`.`,
    '',
    `Source: ${REPOSITORY}`,
    '',
  ].join('\n');
}

const rustFiles = (folder) =>
  readdirSync(folder, { recursive: true })
    .filter((name) => name.endsWith('.rs'))
    .map((name) => join(folder, name));

/**
 * Copy one crate's source folder to `to`, rewriting each file with `rewrite` and bringing along
 * any file it includes from outside its own crate.
 */
function copySource({ root, out, crateDir, to, rewrite }) {
  const from = join(crateDir, 'src');
  cpSync(from, to, { recursive: true, filter: (path) => basename(path) !== 'bin' });
  for (const file of rustFiles(to)) {
    const original = join(from, relative(to, file));
    const text = rewrite(readFileSync(file, 'utf8'), relative(to, file)).replace(
      /(include_(?:str|bytes)!\(\s*)"([^"]+)"/g,
      (whole, macro, path) => {
        const target = resolve(dirname(original), path);
        if (target.startsWith(crateDir + sep)) return whole;
        const carried = join(out, 'included', relative(root, target));
        mkdirSync(dirname(carried), { recursive: true });
        cpSync(target, carried);
        return `${macro}"${relative(dirname(file), carried).split(sep).join('/')}"`;
      }
    );
    writeFileSync(file, text);
  }
}

export function stageCliCrate({ root = ROOT, page, out }) {
  if (!existsSync(join(page, 'index.html'))) throw new Error(`${page} holds no Connect page build`);
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty`);
  refuseBehaviourPatches(root);
  const packages = workspacePackages(root);
  const folder = (name) => dirname(packages.get(name).manifest_path);
  const source = join(out, 'src');
  mkdirSync(out, { recursive: true });

  copySource({
    root,
    out,
    crateDir: folder(COMMAND),
    to: source,
    rewrite: (text, file) =>
      // The binary is a crate of its own, so it reaches the modules through the library's name.
      text.replace(LIBRARY_PATH, file === 'main.rs' ? 'veloq_cli::$1::' : 'crate::$1::'),
  });
  for (const library of LIBRARIES) {
    const name = moduleName(library);
    const to = join(source, name);
    copySource({
      root,
      out,
      crateDir: folder(library),
      to,
      // One pass, so a path this writes is not read again.
      rewrite: (text) =>
        text.replace(OWN_OR_LIBRARY_PATH, (_, other) => `crate::${other ?? name}::`),
    });
    renameSync(join(to, 'lib.rs'), join(to, 'mod.rs'));
  }
  const lib = join(source, 'lib.rs');
  const modules = LIBRARIES.map((library) => `pub mod ${moduleName(library)};\n`).join('');
  writeFileSync(lib, `${readFileSync(lib, 'utf8')}\n${modules}`);

  cpSync(join(folder(COMMAND), 'build.rs'), join(out, 'build.rs'));
  writeFileSync(join(out, 'README.md'), readme(packages.get(COMMAND)));
  cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
  cpSync(join(root, 'modules/veloqrs/rust/Cargo.lock'), join(out, 'Cargo.lock'));
  cpSync(page, join(out, 'connect-page'), { recursive: true });
  // The page inside the crate is built from packages whose licences ask for their notice.
  if (existsSync(join(page, 'THIRD_PARTY_NOTICES.txt'))) {
    cpSync(join(page, 'THIRD_PARTY_NOTICES.txt'), join(out, 'THIRD_PARTY_NOTICES.txt'));
  }
  writeFileSync(join(out, 'Cargo.toml'), manifest(packages));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argument = (name) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? undefined : process.argv[at + 1];
  };
  const page = argument('--page');
  const out = argument('--out');
  if (!page || !out) {
    console.error('stage-cli-crate: --page <folder> and --out <folder> are required.');
    process.exit(1);
  }
  const root = argument('--root');
  stageCliCrate({ page: resolve(page), out: resolve(out), ...(root && { root: resolve(root) }) });
  console.log(`stage-cli-crate: ${resolve(out)}`);
}
