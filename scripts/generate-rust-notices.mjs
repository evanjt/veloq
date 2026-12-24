#!/usr/bin/env node
// Writes one notice file for a released Rust binary: the licence of every registry crate the
// binary is built from, read from the lock file's resolution, and the notice of the Connect page
// the command embeds. A crate added later is covered without a list to keep.
//
// Usage: node scripts/generate-rust-notices.mjs --out <file> [--target <triple>]
//          [--page <connect page folder>] [--binaries a,b] [--metadata <cargo metadata json>]
//
// `--metadata` reads a saved `cargo metadata` answer instead of running cargo.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BINARIES = ['veloq-cli', 'veloq-unseal'];
const NOTICE_FILE = /^(?:licen[sc]e|copying|notice|unlicense)(?:[.-].*)?$/i;
const PAGE_NOTICES = 'THIRD_PARTY_NOTICES.txt';

const argument = (name) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
};

/** The registry crates the binaries link, by id: normal dependencies only, no build tooling. */
export function linkedCrates(metadata, binaries = BINARIES) {
  const byId = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]));
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const seen = new Set(
    metadata.packages.filter((pkg) => binaries.includes(pkg.name)).map((pkg) => pkg.id)
  );
  const queue = [...seen];
  while (queue.length) {
    for (const dep of nodes.get(queue.pop())?.deps ?? []) {
      if (!dep.dep_kinds.some((kind) => kind.kind === null) || seen.has(dep.pkg)) continue;
      seen.add(dep.pkg);
      queue.push(dep.pkg);
    }
  }
  return [...seen]
    .map((id) => byId.get(id))
    .filter((pkg) => pkg.source)
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** The notice text: each crate's name, version, licence expression and licence files. */
export function rustNotices(metadata, pageNotices, binaries = BINARIES) {
  const sections = linkedCrates(metadata, binaries).map((pkg) => {
    const dir = dirname(pkg.manifest_path);
    const files = readdirSync(dir)
      .filter((name) => NOTICE_FILE.test(name))
      .sort();
    const texts = files.map((name) => readFileSync(join(dir, name), 'utf8').trim());
    return [
      `${pkg.name} ${pkg.version} (${pkg.license ?? 'see its licence file'})`,
      '-'.repeat(40),
      texts.length ? texts.join('\n\n') : 'The crate ships no licence file.',
      '',
    ].join('\n');
  });
  const page = pageNotices ? `\n${pageNotices.trim()}\n` : '';
  return `Licences of the crates this binary is built from.\n\n${sections.join('\n')}${page}`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const out = argument('--out');
  if (!out) {
    console.error('generate-rust-notices: --out <file> is required.');
    process.exit(1);
  }
  const saved = argument('--metadata');
  const target = argument('--target');
  const json =
    saved !== undefined
      ? readFileSync(saved, 'utf8')
      : execFileSync(
          'cargo',
          [
            'metadata',
            '--locked',
            '--format-version',
            '1',
            ...(target ? ['--filter-platform', target] : []),
          ],
          {
            cwd: join(ROOT, 'modules/veloqrs/rust'),
            encoding: 'utf8',
            maxBuffer: 256 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'inherit'],
          }
        );
  const page = argument('--page');
  const pageFile = page && join(resolve(page), PAGE_NOTICES);
  if (pageFile && !existsSync(pageFile)) {
    console.error(`generate-rust-notices: ${pageFile} is missing.`);
    process.exit(1);
  }
  writeFileSync(
    resolve(out),
    rustNotices(
      JSON.parse(json),
      pageFile ? readFileSync(pageFile, 'utf8') : undefined,
      argument('--binaries')?.split(',')
    )
  );
  console.log(`generate-rust-notices: ${resolve(out)}`);
}
