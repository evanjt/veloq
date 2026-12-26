/**
 * Scenario: a landing's cherry-pick conflicts only in files that follow from other files: a
 * generated file, a locale JSON both sides added keys to, and the engine pin.
 * Expected behaviour: `scripts/land-resolve.sh` settles each of them with no model call. The
 * generated file is regenerated from the merged sources, the locale takes the union of keys, and
 * the pin takes the newer commit when one holds the other. A conflict in a file that does not
 * follow from another still goes to the model.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  renameSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const ENGINE = 'modules/veloqrs/rust/tracematch';
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text, { mode });
  chmodSync(join(root, path), mode);
}

function copyReal(root: string, path: string): void {
  write(root, path, readFileSync(join(ROOT, path), 'utf8'), 0o755);
}

/** The generated file is the source's lines joined, so the merged sources decide it. */
const REGENERATE = `
import { readFileSync, writeFileSync } from 'node:fs';
const lines = readFileSync('src/methods.src', 'utf8').trim().split('\\n');
writeFileSync('web/connect/schema.json', 'gen:' + lines.join(' ') + '\\n');
writeFileSync('modules/veloqrs/cpp/generated/veloqrs.hpp', 'hpp:' + lines.join(' ') + '\\n');
`;

function locale(keys: Record<string, string>): string {
  return `${JSON.stringify(keys, null, 2)}\n`;
}

/** A repository on main with the job branch cherry-picked onto it, left conflicted. */
function conflicted(): {
  root: string;
  claudeMarker: string;
  provisionMarker: string;
  files: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'land-resolve-derived-'));
  roots.push(root);
  const claudeMarker = join(root, 'claude.called');
  // Outside the repository, so the marker is no stray file in the merge.
  const provisionMarker = `${root}.provisioned`;
  roots.push(provisionMarker);
  copyReal(root, 'scripts/land-resolve.sh');
  copyReal(root, 'scripts/bounded-step.sh');
  copyReal(root, 'scripts/merge-locale-json.mjs');
  copyReal(root, 'scripts/lib/generated-files.txt');
  write(
    root,
    'scripts/provision-job-tree.sh',
    `#!/bin/sh\ntouch ${provisionMarker}\nexit 0\n`,
    0o755
  );
  write(root, 'scripts/regenerate-link-files.mjs', REGENERATE);
  write(root, 'bin/claude', `#!/bin/sh\ntouch ${claudeMarker}\nexit 0\n`, 0o755);
  write(root, 'src/methods.src', 'a\nmid\nz\n');
  write(root, 'web/connect/schema.json', 'gen:a mid z\n');
  write(root, 'modules/veloqrs/cpp/generated/veloqrs.hpp', 'hpp:a mid z\n');
  write(root, 'src/i18n/locales/en.json', locale({ first: '1', last: '9' }));
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  write(root, 'src/methods.src', 'a\nmid\nz\nc\n');
  write(root, 'web/connect/schema.json', 'gen:a mid z c\n');
  write(root, 'modules/veloqrs/cpp/generated/veloqrs.hpp', 'hpp:a mid z c\n');
  write(root, 'src/i18n/locales/en.json', locale({ first: '1', fromJob: 'j', last: '9' }));
  runGit(['commit', '-q', '-am', 'Job'], root);
  runGit(['checkout', '-q', 'main'], root);
  write(root, 'src/methods.src', 'a\nb\nmid\nz\n');
  write(root, 'web/connect/schema.json', 'gen:a b mid z\n');
  write(root, 'modules/veloqrs/cpp/generated/veloqrs.hpp', 'hpp:a b mid z\n');
  write(root, 'src/i18n/locales/en.json', locale({ first: '1', fromMain: 'm', last: '9' }));
  runGit(['commit', '-q', '-am', 'Main'], root);
  const pick = spawnSync('git', ['cherry-pick', 'job'], { cwd: root, env: gitFreeEnv() });
  expect(pick.status).not.toBe(0);
  const files = runGit(['diff', '--name-only', '--diff-filter=U'], root).trim();
  return { root, claudeMarker, provisionMarker, files };
}

function resolver(root: string, files: string) {
  return spawnSync('sh', ['scripts/land-resolve.sh'], {
    cwd: root,
    env: {
      ...gitFreeEnv(),
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      VELOQ_LAND_ITEM: 'W1',
      VELOQ_LAND_BRANCH: 'job',
      VELOQ_LAND_FILES: files,
      VELOQ_LAND_BASE: 'main',
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
}

describe('land resolver settles derived files itself', () => {
  it('regenerates a generated file and unions locale keys with no model call', () => {
    const { root, claudeMarker, provisionMarker, files } = conflicted();
    expect(files).toContain('web/connect/schema.json');
    expect(files).toContain('modules/veloqrs/cpp/generated/veloqrs.hpp');
    expect(files).toContain('src/i18n/locales/en.json');

    const run = resolver(root, files);

    expect(run.status).toBe(0);
    expect(existsSync(claudeMarker)).toBe(false);
    // Regenerating needs the built engine, so the tree is provisioned for it.
    expect(existsSync(provisionMarker)).toBe(true);
    expect(runGit(['diff', '--name-only', '--diff-filter=U'], root).trim()).toBe('');
    expect(readFileSync(join(root, 'web/connect/schema.json'), 'utf8')).toBe('gen:a b mid z c\n');
    expect(readFileSync(join(root, 'modules/veloqrs/cpp/generated/veloqrs.hpp'), 'utf8')).toBe(
      'hpp:a b mid z c\n'
    );
    const keys = Object.keys(
      JSON.parse(readFileSync(join(root, 'src/i18n/locales/en.json'), 'utf8'))
    );
    expect(keys.sort()).toEqual(['first', 'fromJob', 'fromMain', 'last']);
    const staged = runGit(['diff', '--cached', '--name-only'], root);
    expect(staged).toContain('web/connect/schema.json');
    expect(staged).toContain('src/i18n/locales/en.json');
  });

  it('hands a conflict in an ordinary file to the model without provisioning the tree', () => {
    const { root, claudeMarker, provisionMarker } = conflicted();
    runGit(['cherry-pick', '--abort'], root);
    write(root, 'src/plain.ts', 'export const a = 1;\n');
    runGit(['add', '-A'], root);
    runGit(['commit', '-q', '-m', 'Plain'], root);
    runGit(['checkout', '-q', '-b', 'plain-job', 'HEAD~1'], root);
    write(root, 'src/plain.ts', 'export const a = 2;\n');
    runGit(['add', '-A'], root);
    runGit(['commit', '-q', '-m', 'Plain job'], root);
    runGit(['checkout', '-q', 'main'], root);
    spawnSync('git', ['cherry-pick', 'plain-job'], { cwd: root, env: gitFreeEnv() });

    const run = resolver(root, 'src/plain.ts');

    expect(existsSync(claudeMarker)).toBe(true);
    // Provisioning builds the engine, minutes the model does not need for ordinary source.
    expect(existsSync(provisionMarker)).toBe(false);
    expect(run.status).not.toBe(0);
  });
});

describe('land resolver settles the engine pin', () => {
  function pinned(newerOnJob: boolean): {
    root: string;
    claudeMarker: string;
    older: string;
    newer: string;
  } {
    const root = mkdtempSync(join(tmpdir(), 'land-resolve-pin-'));
    roots.push(root);
    const claudeMarker = join(root, 'claude.called');
    copyReal(root, 'scripts/land-resolve.sh');
    copyReal(root, 'scripts/bounded-step.sh');
    copyReal(root, 'scripts/lib/generated-files.txt');
    write(root, 'scripts/provision-job-tree.sh', '#!/bin/sh\nexit 0\n', 0o755);
    write(root, 'bin/claude', `#!/bin/sh\ntouch ${claudeMarker}\nexit 0\n`, 0o755);
    write(root, 'README.md', 'x\n');
    const engine = join(root, ENGINE);
    mkdirSync(engine, { recursive: true });
    runGit(['init', '-q', '-b', 'main'], engine);
    write(engine, 'a.txt', '1\n');
    runGit(['add', '-A'], engine);
    runGit(['commit', '-q', '-m', 'one'], engine);
    const base = runGit(['rev-parse', 'HEAD'], engine).trim();
    write(engine, 'a.txt', '2\n');
    runGit(['commit', '-q', '-am', 'two'], engine);
    const older = runGit(['rev-parse', 'HEAD'], engine).trim();
    write(engine, 'a.txt', '3\n');
    runGit(['commit', '-q', '-am', 'three'], engine);
    const newer = runGit(['rev-parse', 'HEAD'], engine).trim();
    // The outer repository tracks the engine as a gitlink only.
    write(root, '.gitignore', '');
    runGit(['init', '-q', '-b', 'main'], root);
    runGit(['add', 'README.md', 'scripts', '.gitignore'], root);
    runGit(['update-index', '--add', '--cacheinfo', `160000,${base},${ENGINE}`], root);
    runGit(['commit', '-q', '-m', 'Base'], root);
    runGit(['checkout', '-q', '-b', 'job'], root);
    runGit(['update-index', '--cacheinfo', `160000,${newerOnJob ? newer : older},${ENGINE}`], root);
    runGit(['commit', '-q', '-m', 'Job'], root);
    runGit(['checkout', '-q', 'main'], root);
    runGit(['update-index', '--cacheinfo', `160000,${newerOnJob ? older : newer},${ENGINE}`], root);
    runGit(['commit', '-q', '-m', 'Main'], root);
    // An engine directory git cannot read, as in a tree whose submodule is not checked out yet,
    // leaves the pin conflict to the resolver.
    renameSync(join(engine, '.git'), join(engine, '.git-off'));
    spawnSync('git', ['cherry-pick', 'job'], { cwd: root, env: gitFreeEnv() });
    renameSync(join(engine, '.git-off'), join(engine, '.git'));
    return { root, claudeMarker, older, newer };
  }

  it.each([true, false])(
    'takes the newer pin when one holds the other (job newer: %s)',
    (jobNewer) => {
      const { root, claudeMarker, newer } = pinned(jobNewer);
      expect(runGit(['diff', '--name-only', '--diff-filter=U'], root).trim()).toBe(ENGINE);

      const run = resolver(root, ENGINE);

      expect(run.status).toBe(0);
      expect(existsSync(claudeMarker)).toBe(false);
      const entry = runGit(['ls-files', '-s', '--', ENGINE], root).trim();
      expect(entry).toContain(`160000 ${newer} 0`);
    }
  );
});
