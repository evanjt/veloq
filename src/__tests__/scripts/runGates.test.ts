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

const RUN_GATES = join(__dirname, '../../../scripts/run-gates.sh');

const callerEnv = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;

const HOOK = join(__dirname, '../../../.husky/pre-commit');

function runGatesSkipOneGate(
  gates: string[],
  extraEnv: Record<string, string> = {}
): { status: number; output: string } {
  try {
    const output = execFileSync('sh', ['-e', SCRIPT, ...gates], {
      encoding: 'utf8',
      env: { ...gitFreeEnv(), ...extraEnv },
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
    vaultIt('passes when every gate passes', () => {
      const { status } = runGates(['first:true', 'second:true']);

      expect(status).toBe(0);
    });

    it('fails when a gate fails, under the errexit the hook sets', () => {
      const { status, output } = runGates(['ok:true', 'bad:false'], ['-e']);

      expect(status).toBe(1);
      expect(output).toContain('bad');
    });

    vaultIt('prints the failing gate output, which is the whole point of capturing it', () => {
      const { output } = runGates(['bad:sh -c "echo the reason it failed; exit 3"']);

      expect(output).toContain('the reason it failed');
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

    vaultIt('names a gate whose command carries a colon, as `npm run audit:guards` does', () => {
      const { status, output } = runGates(['audit:sh -c "echo ran audit:guards; exit 1"']);

      expect(status).toBe(1);
      expect(output).toContain('ran audit:guards');
      expect(output).toContain('--- audit failed ---');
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

vaultDescribe('gitFixtureEnv', () => {
  /**
   * Scenario: a commit made with `VELOQ_SKIP_GATES=tsc` runs the suites that
   * drive the gate runner in a fixture. The fixture environment dropped git's
   * variables and kept the rest, so the runner under test skipped `tsc` too, and
   * a case that asserted nothing was skipped failed on a commit that had nothing
   * to do with it.
   *
   * Expected behaviour: the environment a fixture starts from carries none of the
   * `VELOQ_*` switches the calling session set. A fixture that means one sets it
   * after the call.
   */

  /** A caller's environment with only the variables a case names. */

  describe('the fixture environment', () => {
    it('drops every VELOQ_ variable the caller inherited, and nothing else', () => {
      const env = gitFreeEnv(
        callerEnv({
          PATH: '/usr/bin',
          HOME: '/home/fixture',
          VELOQ_SKIP_GATES: 'tsc',
          VELOQ_MERGE_BASE: 'abc123',
          VELOQ_DEVICE_LOCK_HELD: '1',
          GIT_DIR: '/elsewhere/.git',
        })
      );

      expect(Object.keys(env).filter((key) => key.startsWith('VELOQ_'))).toEqual([]);
      expect(env.GIT_DIR).toBeUndefined();
      expect(env.PATH).toBe('/usr/bin');
      expect(env.HOME).toBe('/home/fixture');
    });

    it('drops a skip the running session exported', () => {
      const before = process.env.VELOQ_SKIP_GATES;
      process.env.VELOQ_SKIP_GATES = 'tsc';
      try {
        expect(gitFreeEnv().VELOQ_SKIP_GATES).toBeUndefined();
      } finally {
        if (before === undefined) delete process.env.VELOQ_SKIP_GATES;
        else process.env.VELOQ_SKIP_GATES = before;
      }
    });

    it('keeps a variable a fixture sets after the call', () => {
      expect({
        ...gitFreeEnv(callerEnv({ VELOQ_SKIP_GATES: 'lint' })),
        VELOQ_SKIP_GATES: 'tsc',
      }).toMatchObject({
        VELOQ_SKIP_GATES: 'tsc',
      });
    });

    it('runs the gate runner skipping nothing under a session that exported a skip', () => {
      const before = process.env.VELOQ_SKIP_GATES;
      process.env.VELOQ_SKIP_GATES = 'tsc';
      const run = (gate: string): { status: number; output: string } => {
        try {
          const output = execFileSync('sh', ['-e', RUN_GATES, gate], {
            encoding: 'utf8',
            env: gitFreeEnv(),
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          return { status: 0, output };
        } catch (error) {
          const e = error as { status: number; stdout?: string; stderr?: string };
          return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
        }
      };
      try {
        expect(run('tsc:true').output).not.toMatch(/skipp/i);
        expect(run('tsc:exit 1').status).toBe(1);
      } finally {
        if (before === undefined) delete process.env.VELOQ_SKIP_GATES;
        else process.env.VELOQ_SKIP_GATES = before;
      }
    });
  });
});

vaultDescribe('skipOneGate', () => {
  /**
   * Scenario: `tsc` in a worktree resolves `veloqrs` to the main checkout, so it
   * reports errors that are not in the tree being committed. Sessions were
   * taught to reach for `--no-verify`, which skips every gate including the lint
   * ratchet, and two warnings then landed over the ceiling and failed the next
   * session's merge rather than the commit that made them.
   *
   * Expected behaviour: one gate can be skipped by name, so the reason to skip
   * all of them goes away. The skip is announced rather than silent, it never
   * turns a failing gate into a passing run, and the ratchet is not skippable:
   * that is the thing the escape hatch exists to protect.
   */

  describe('skipping one gate by name', () => {
    it('does not run the gate it was told to skip', () => {
      const { status, output } = runGatesSkipOneGate(['tsc:echo TSC_RAN', 'lint:echo LINT_RAN'], {
        VELOQ_SKIP_GATES: 'tsc',
      });

      expect(status).toBe(0);
      expect(output).not.toContain('TSC_RAN');
    });

    it('still runs every other gate', () => {
      const { output } = runGatesSkipOneGate(['tsc:echo TSC_RAN', 'lint:exit 3'], {
        VELOQ_SKIP_GATES: 'tsc',
      });

      expect(output).toContain('lint');
    });

    it('still fails when a gate that ran failed', () => {
      const { status } = runGatesSkipOneGate(['tsc:exit 1', 'lint:exit 3'], {
        VELOQ_SKIP_GATES: 'tsc',
      });

      expect(status).not.toBe(0);
    });

    it('says which gate it skipped, so a skip is never silent', () => {
      const { output } = runGatesSkipOneGate(['tsc:echo TSC_RAN'], { VELOQ_SKIP_GATES: 'tsc' });

      expect(output).toMatch(/skipped/i);
      expect(output).toContain('tsc');
    });

    it('skips nothing when nothing asked for a skip', () => {
      const { status, output } = runGatesSkipOneGate(['tsc:echo TSC_RAN', 'lint:echo LINT_RAN']);

      expect(status).toBe(0);
      expect(output).not.toMatch(/skipped/i);
    });

    /** A passing run prints no gate output, so a skipped gate that failed would
     * otherwise be invisible: it has to be absent, not quiet. */
    it('does not let a skipped gate fail the run', () => {
      const { status } = runGatesSkipOneGate(['tsc:exit 1', 'lint:echo LINT_RAN'], {
        VELOQ_SKIP_GATES: 'tsc',
      });

      expect(status).toBe(0);
    });

    /**
     * The ratchet is what `--no-verify` walked past, so an escape hatch that
     * could skip it would be the same hole with a tidier name.
     */
    it('refuses to skip the lint gate that carries the ceiling', () => {
      const { status, output } = runGatesSkipOneGate(['lint:echo LINT_RAN'], {
        VELOQ_SKIP_GATES: 'lint',
      });

      expect(status).not.toBe(0);
      expect(output).toMatch(/lint/);
      expect(output).not.toContain('LINT_RAN');
    });

    it('refuses a name that is not a gate at all, rather than skipping nothing quietly', () => {
      const { status } = runGatesSkipOneGate(['tsc:echo TSC_RAN'], {
        VELOQ_SKIP_GATES: 'typescript',
      });

      expect(status).not.toBe(0);
    });
  });

  describe('the hook tells a worktree session what to skip instead of everything', () => {
    it('names the variable, so the instruction is where the trap is met', () => {
      expect(readFileSync(HOOK, 'utf8')).toContain('VELOQ_SKIP_GATES');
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
