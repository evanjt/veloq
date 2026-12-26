import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGit, gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/run-gates.sh');

const roots: string[] = [];

function runGates(gates: string[], shellFlags: string[] = []): { status: number; output: string } {
  // The hook calls this from a `set -e` shell, which is the condition the bug
  // needed, so the tests drive it the same way.
  const argv = [...shellFlags, SCRIPT, ...gates];
  try {
    const output = execFileSync('sh', argv, {
      encoding: 'utf8',
      env: gitFreeEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('commitGateExitCode', () => {
  /**
   * Scenario: `.husky/pre-commit` runs its gates as background subshells that
   * write an exit code each, then reads those codes. The hook runs under
   * `set -e` and a subshell inherits it, so a gate that FAILED died on the
   * failing command and never reached the line recording that it failed. Every
   * exit code the hook found was therefore a zero, and it passed a commit
   * carrying three `tsc` errors and, separately, a new banned import.
   *
   * Expected behaviour: a gate's exit code is recorded whatever the gate does,
   * a failing gate fails the commit and prints its output, and a gate that
   * reports no exit code at all is a failure rather than a silent pass.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** Run the gate runner with `gates`, as the hook does. */

  describe('the commit gate runner', () => {
    it('fails when a gate fails, under the errexit the hook sets', () => {
      const { status, output } = runGates(['ok:true', 'bad:false'], ['-e']);

      expect(status).toBe(1);
      expect(output).toContain('bad');
    });

    it('runs every gate rather than stopping at the first failure', () => {
      const { status, output } = runGates([
        'early:sh -c "echo early output; exit 1"',
        'later:sh -c "echo later output; exit 1"',
      ]);

      expect(status).toBe(1);
      expect(output).toContain('early output');
      expect(output).toContain('later output');
    });

    it('treats a gate that records no exit code as failed, not as absent', () => {
      // A gate killed by the out-of-memory reaper leaves no exit code behind.
      // Reading only the codes that exist counts that gate as a pass.
      const { status, output } = runGates(['killed:sh -c "kill -9 $$"']);

      expect(status).toBe(1);
      expect(output).toContain('killed');
    });
  });

  describe('a commit through a hook that uses it', () => {
    /** A repository whose `pre-commit` runs the real gate runner over fake gates. */
    function checkout(gates: string[]): string {
      const root = mkdtempSync(join(tmpdir(), 'commit-gate-'));
      roots.push(root);
      writeFileSync(join(root, 'file.txt'), 'one\n');
      runGit(['init', '-q'], root);
      runGit(['config', 'user.email', 'fixture@example.com'], root);
      runGit(['config', 'user.name', 'Fixture'], root);

      mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
      const hook = join(root, '.git', 'hooks', 'pre-commit');
      const quoted = gates.map((gate) => `'${gate}'`).join(' ');
      writeFileSync(hook, `#!/bin/sh\nset -e\n${SCRIPT} ${quoted}\n`);
      chmodSync(hook, 0o755);
      return root;
    }

    function commit(root: string): { status: number; output: string } {
      runGit(['add', '-A'], root);
      try {
        const output = execFileSync('git', ['commit', '-m', 'probe'], {
          cwd: root,
          encoding: 'utf8',
          env: gitFreeEnv(),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { status: 0, output };
      } catch (error) {
        const e = error as { status: number; stdout?: string; stderr?: string };
        return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
      }
    }

    it('refuses the commit when a gate fails', () => {
      const root = checkout(['ok:true', 'bad:sh -c "echo a real failure; exit 1"']);

      const { status, output } = commit(root);

      expect(status).not.toBe(0);
      expect(output).toContain('a real failure');
      expect(() => runGit(['rev-parse', 'HEAD'], root)).toThrow();
    });

    it('lets the commit through when every gate passes', () => {
      const root = checkout(['ok:true', 'also:true']);

      expect(commit(root).status).toBe(0);
      expect(runGit(['log', '--oneline'], root)).toContain('probe');
    });
  });
});

describe('commit-gates.sh', () => {
  /**
   * Scenario: the pre-commit hook, `just check` and the gate timer each held
   * their own gate list, and the hook's type check was `tsc --noEmit`, which
   * reads generated declarations only `tsc -b` builds.
   *
   * Expected behaviour: one script names the gates, both modes type-check
   * through `scripts/typecheck.sh`, and the hook and the justfile call it.
   */
  const COMMIT_GATES = join(__dirname, '../../../scripts/commit-gates.sh');
  const ROOT = join(__dirname, '../../..');

  function gatesFor(mode: string): string[] {
    const root = mkdtempSync(join(tmpdir(), 'commit-gates-'));
    roots.push(root);
    mkdirSync(join(root, 'scripts'));
    const recorded = join(root, 'args');
    writeFileSync(join(root, 'scripts/commit-gates.sh'), readFileSync(COMMIT_GATES));
    chmodSync(join(root, 'scripts/commit-gates.sh'), 0o755);
    writeFileSync(
      join(root, 'scripts/run-gates.sh'),
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> "${recorded}"; done\n`
    );
    chmodSync(join(root, 'scripts/run-gates.sh'), 0o755);
    execFileSync('sh', [join(root, 'scripts/commit-gates.sh'), mode], { env: gitFreeEnv() });
    return readFileSync(recorded, 'utf8').trim().split('\n');
  }

  it('type-checks with the build-mode script in both modes', () => {
    for (const mode of ['--staged', '--tree']) {
      const tsc = gatesFor(mode).find((g) => g.startsWith('tsc:'));
      expect(tsc).toBe('tsc:./scripts/typecheck.sh');
    }
  });

  it('reads the staged lint and merge format in the hook, the whole tree for the justfile', () => {
    const staged = gatesFor('--staged');
    const tree = gatesFor('--tree');
    expect(staged.find((g) => g.startsWith('lint:'))).toContain('check-staged-lint.sh');
    expect(staged.find((g) => g.startsWith('audit:'))).toContain('check-merge-format.sh');
    expect(tree.find((g) => g.startsWith('lint:'))).toBe('lint:npm run lint');
    expect(tree.find((g) => g.startsWith('audit:'))).toContain('npm run format:check');
    expect(tree.find((g) => g.startsWith('audit:'))).toContain('run-guards.mjs --set commit');
  });

  it('is what the hook and the justfile call', () => {
    const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
    expect(read('.husky/pre-commit')).toContain('./scripts/commit-gates.sh --staged');
    expect(read('justfile')).toContain('./scripts/commit-gates.sh --tree');
  });
});

describe('the staged lint gate', () => {
  const LINT = join(__dirname, '../../../scripts/check-staged-lint.sh');
  const APP = join(__dirname, '../../..');
  const PIN = '1111111111111111111111111111111111111111';

  /** A repository whose index holds a submodule pin and, optionally, a file with a lint error. */
  function stage(withBadFile: boolean): { status: number; output: string } {
    const root = mkdtempSync(join(tmpdir(), 'staged-lint-'));
    roots.push(root);
    writeFileSync(
      join(root, 'eslint.config.js'),
      "module.exports = [{ files: ['**/*.js'], rules: { 'no-debugger': 'error' } }];\n"
    );
    writeFileSync(join(root, 'ok.js'), 'module.exports = 1;\n');
    runGit(['init', '-q'], root);
    runGit(['add', '-A'], root);
    runGit(['update-index', '--add', '--cacheinfo', `160000,${PIN},vendor/pinned`], root);
    if (withBadFile) {
      writeFileSync(join(root, 'bad.js'), 'debugger;\n');
      runGit(['add', 'bad.js'], root);
    }
    try {
      const output = execFileSync('sh', [LINT], {
        cwd: root,
        encoding: 'utf8',
        env: { ...gitFreeEnv(), VELOQ_STAGED_LINT_REPO: APP },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { status: 0, output };
    } catch (error) {
      const e = error as { status: number; stdout?: string; stderr?: string };
      return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
    }
  }

  /**
   * Scenario: a commit that only moves a submodule pin stages one path, a gitlink.
   * ESLint was handed it and exited with "No files matching the pattern", so the
   * commit was refused with nothing wrong.
   *
   * Expected behaviour: a gitlink is never linted, and a real finding beside it
   * still fails the commit.
   */
  it('passes a commit that stages only a submodule pin', () => {
    expect(stage(false).status).toBe(0);
  });

  it('still fails a lint error staged beside a submodule pin', () => {
    const { status, output } = stage(true);
    expect(status).not.toBe(0);
    expect(output).toContain('no-debugger');
  });
});
