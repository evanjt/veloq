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
  for (const name of ['push-gate.sh', 'check-push-gate.sh', 'format-tree.sh', 'format-scope.sh']) {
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
  write(root, 'steps.txt', 'format\t.\tnpm run format:check\n');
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

  describe('pre-push entry', () => {
    const zero = '0'.repeat(40);
    const sha = 'a'.repeat(40);

    function commitAll(root: string): string {
      runGit(['add', '-A'], root);
      runGit(['commit', '-q', '-m', 'fixture'], root);
      return runGit(['rev-parse', 'HEAD'], root).trim();
    }

    function pushMain(root: string, pushed: string) {
      return prePush(root, `refs/heads/main ${pushed} refs/heads/main ${zero}\n`);
    }

    function prePush(root: string, refs: string) {
      write(root, 'steps.txt', 'format\t.\tnpm run format:check\n');
      return spawnSync('sh', [join(root, 'scripts/check-push-gate.sh')], {
        cwd: root,
        encoding: 'utf8',
        input: refs,
        env: { ...gitFreeEnv(), VELOQ_PUSH_GATE_STEPS: join(root, 'steps.txt') },
      });
    }

    it('refuses a push of main from an unformatted tree and names the failed step', () => {
      const root = fixture('export const   messy   =   "b"\n');
      const run = pushMain(root, commitAll(root));
      expect(run.status).toBe(1);
      expect(run.stdout + run.stderr).toContain('push-gate: red: format');
    });

    it('refuses when the pushed commit is unformatted and the fix is only in the working tree', () => {
      const root = fixture('export const   messy   =   "b"\n');
      const pushed = commitAll(root);
      write(root, 'src/messy.ts', "export const messy = 'b';\n");
      const run = pushMain(root, pushed);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('checkout has changed');
    });

    it('refuses a clean checkout that is not the commit being pushed', () => {
      const root = fixture("export const messy = 'b';\n");
      commitAll(root);
      write(root, 'src/messy.ts', 'export const   messy   =   "b"\n');
      const pushed = commitAll(root);
      runGit(['checkout', '-q', '--detach', 'HEAD~1'], root);
      const run = pushMain(root, pushed);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('differs from the checkout');
    });

    it('refuses an untracked file the format step would read', () => {
      const root = fixture("export const messy = 'b';\n");
      const pushed = commitAll(root);
      write(root, 'src/extra.ts', 'export const   extra   =   1\n');
      const run = pushMain(root, pushed);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('checkout has changed');
    });

    it('lets a squashed commit through when its tree equals the checkout under another id', () => {
      const root = fixture("export const messy = 'b';\n");
      commitAll(root);
      runGit(['commit', '-q', '--amend', '-m', 'squashed'], root);
      const pushed = runGit(['commit-tree', 'HEAD^{tree}', '-m', 'publish'], root).trim();
      expect(pushed).not.toBe(runGit(['rev-parse', 'HEAD'], root).trim());
      expect(pushMain(root, pushed).status).toBe(0);
    });

    it('lets a push of main from a formatted tree through', () => {
      const root = fixture("export const messy = 'b';\n");
      const run = pushMain(root, commitAll(root));
      expect(run.status).toBe(0);
    });

    it('runs nothing for another branch, a tag or a delete', () => {
      const root = fixture('export const   messy   =   "b"\n');
      const refs =
        `refs/heads/topic ${sha} refs/heads/topic ${zero}\n` +
        `refs/tags/v1 ${sha} refs/tags/v1 ${zero}\n` +
        `(delete) ${zero} refs/heads/main ${sha}\n`;
      expect(prePush(root, refs).status).toBe(0);
    });
  });
});
