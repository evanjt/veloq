#!/usr/bin/env node
// Pack the `veloq` command as a release publishes it, then install it from the packed archive in
// a folder outside the repository, as `cargo install veloq-cli` would.
//
// `tracematch` is taken from this tree rather than the registry, so the check judges the commit
// it runs on before that version is published.
//
// Usage: node scripts/check-cli-package.mjs

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { stageCliCrate } from './stage-cli-crate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The largest archive the registry accepts.
const ARCHIVE_LIMIT = 10 * 1024 * 1024;

const scratch = mkdtempSync(join(tmpdir(), 'cli-package-'));
const run = (command, args, options = {}) =>
  execFileSync(command, args, { stdio: 'inherit', ...options });
const env = { ...process.env };
delete env.VELOQ_CONNECT_PAGE;
const patch = [
  '--config',
  `patch.crates-io.tracematch.path=${JSON.stringify(join(ROOT, 'modules/veloqrs/rust/tracematch'))}`,
];
try {
  const page = join(scratch, 'page');
  run('node', [join(ROOT, 'scripts/package-connect-page.mjs'), '--dir', page]);
  const staged = join(scratch, 'staged');
  stageCliCrate({ page, out: staged });

  const target = env.CARGO_TARGET_DIR ?? join(scratch, 'target');
  env.CARGO_TARGET_DIR = target;
  run('cargo', ['package', '--no-verify', '--allow-dirty', ...patch], { cwd: staged, env });
  const { version } = JSON.parse(
    execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1', ...patch], {
      cwd: staged,
      env,
      encoding: 'utf8',
    })
  ).packages[0];
  const archive = join(target, 'package', `veloq-cli-${version}.crate`);
  const { size } = statSync(archive);
  if (size > ARCHIVE_LIMIT) throw new Error(`the archive is ${size} bytes, over the limit`);

  const unpacked = join(scratch, 'unpacked');
  mkdirSync(unpacked);
  run('tar', ['-xzf', archive, '-C', unpacked]);
  const crate = join(unpacked, `veloq-cli-${version}`);
  const installed = join(scratch, 'installed');
  run('cargo', ['install', '--path', crate, '--root', installed, ...patch], {
    cwd: unpacked,
    env,
  });

  const binary = join(installed, 'bin', process.platform === 'win32' ? 'veloq.exe' : 'veloq');
  const said = execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim();
  if (said !== `veloq ${version}`) throw new Error(`--version said "${said}"`);
  if (!readFileSync(binary).includes(readFileSync(join(crate, 'connect-page', 'index.html')))) {
    throw new Error('the installed command does not carry the Connect page');
  }
  console.log(`check-cli-package: ${said} installs from a ${size} byte archive with the page`);
} catch (error) {
  console.error(`check-cli-package: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
