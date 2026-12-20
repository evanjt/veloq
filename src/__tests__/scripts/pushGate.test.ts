import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function fixture(source: string): string {
  const root = mkdtempSync(join(tmpdir(), 'push-gate-'));
  roots.push(root);
  for (const name of ['push-gate.sh', 'format-tree.sh', 'format-scope.sh']) {
    cpSync(join(ROOT, 'scripts', name), join(root, 'scripts', name));
  }
  cpSync(join(ROOT, '.prettierrc'), join(root, '.prettierrc'));
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  cpSync(
    join(ROOT, 'scripts/lib/push-gate-steps.txt'),
    join(root, 'scripts/lib/push-gate-steps.txt')
  );
  write(
    root,
    'package.json',
    JSON.stringify({ scripts: { 'format:check': 'scripts/format-tree.sh --check' } })
  );
  symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'));
  write(root, 'src/tidy.ts', "export const tidy = 'a';\n");
  write(root, 'src/messy.ts', source);
  initFixtureRepo(root);
  runGit(['add', '-A'], root);
  return root;
}

function gate(root: string, args: string[]) {
  return spawnSync('sh', [join(root, 'scripts/push-gate.sh'), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
}

describe('push gate', () => {
  it('refuses a tree with an unformatted file and names the file', () => {
    const root = fixture('export const   messy   =   "b"\n');
    const run = gate(root, ['--only', 'format']);
    expect(run.status).toBe(1);
    expect(run.stdout + run.stderr).toContain('--- push-gate: format failed');
    expect(run.stdout + run.stderr).toContain('src/messy.ts');
  });

  it('passes a formatted tree', () => {
    const root = fixture("export const messy = 'b';\n");
    const run = gate(root, ['--only', 'format']);
    expect(run.status).toBe(0);
  });

  it('refuses a label no step carries', () => {
    const root = fixture("export const messy = 'b';\n");
    expect(gate(root, ['--only', 'nothing']).status).toBe(2);
  });

  it('runs every step after a red one and lists each red', () => {
    const root = fixture("export const messy = 'b';\n");
    write(root, 'steps.txt', 'one\t.\tfalse\ntwo\t.\ttrue\nthree\t.\tfalse\n');
    const run = spawnSync('sh', [join(root, 'scripts/push-gate.sh')], {
      cwd: root,
      encoding: 'utf8',
      env: { ...gitFreeEnv(), VELOQ_PUSH_GATE_STEPS: join(root, 'steps.txt') },
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('push-gate: two');
    expect(run.stderr).toContain('red: one three');
  });
});
