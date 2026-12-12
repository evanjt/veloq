import { execFileSync, execSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-retired-names.mjs');

const roots: string[] = [];

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'retired-names-'));
  roots.push(root);
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  initFixtureRepo(root);
  return root;
}

function runGuard(root: string): { status: number; output: string } {
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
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

const CLEAN = { 'src/features/settings/lib/streamRetention.ts': 'export const DAYS = 30;\n' };

const ROOT = resolve(__dirname, '../../..');

const GUARD = join(ROOT, 'scripts/lint-retired-names.mjs');

const REFUSAL = /is a guard scripts\/run-guards\.mjs lists/;

let fixtureWholeRepoGuardRuns: string;

describe('retiredNamesGuard', () => {
  /**
   * Scenario: "retention by `created_at`" was cited as one of the ways an
   * activity leaves the device. It never ran: the engine function had no export
   * and no caller outside two tests, the store field had a validating setter and
   * no screen, and a doc comment beside the stream window asserted the opposite,
   * which is what kept the belief alive.
   *
   * Expected behaviour: the guard fails any of those names coming back where it
   * was removed from, and leaves tests and generated bindings alone.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('fails the activity retention setting coming back in TypeScript', () => {
    const root = fixture({
      ...CLEAN,
      'src/features/routes/stores/Settings.ts': 'export const s = { retentionDays: 90 };\n',
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/features/routes/stores/Settings.ts:1');
    expect(output).toContain('retentionDays');
  });

  it('fails it in the engine module’s TypeScript too', () => {
    const root = fixture({
      ...CLEAN,
      'modules/veloqrs/src/index.ts': 'export function set(retentionDays: number) {}\n',
    });

    expect(runGuard(root).output).toContain('modules/veloqrs/src/index.ts:1');
  });

  it('fails the engine function coming back in the crate or its tests', () => {
    const root = fixture({
      ...CLEAN,
      'modules/veloqrs/rust/veloqrs/src/persistence/mod.rs': 'pub fn cleanup_old_activities() {}\n',
      'modules/veloqrs/rust/veloqrs/tests/retention.rs': 'fn t() { cleanup_old_activities(); }\n',
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('modules/veloqrs/rust/veloqrs/src/persistence/mod.rs:1');
    expect(output).toContain('modules/veloqrs/rust/veloqrs/tests/retention.rs:1');
  });

  it('fails the stream window pointing at the route settings store again', () => {
    const root = fixture({
      'src/features/settings/lib/streamRetention.ts':
        '// Activities themselves are pruned by RouteSettingsStore.\nexport const DAYS = 30;\n',
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/features/settings/lib/streamRetention.ts:1');
  });

  it('leaves tests, generated bindings and other file types alone', () => {
    const root = fixture({
      ...CLEAN,
      'src/__tests__/bugs/retention.test.ts': "expect(x).not.toContain('retentionDays');\n",
      'modules/veloqrs/src/generated/veloqrs.ts': '// cleanup_old_activities retentionDays\n',
      'src/features/routes/notes.md': 'retentionDays\n',
      'src/app/settings.tsx': "import { useRouteSettings } from './RouteSettingsStore';\n",
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('refuses an empty listing rather than reporting it clean', () => {
    const root = mkdtempSync(join(tmpdir(), 'retired-names-empty-'));
    roots.push(root);
    writeFileSync(join(root, 'README.md'), 'x\n');
    execFileSync('git', ['init', '-q'], { cwd: root, env: gitFreeEnv() });

    expect(runGuard(root).status).toBe(1);
  });
});

describe('wholeRepoGuardRuns', () => {
  /**
   * Scenario: a guard ships with a case that runs it over the whole repository
   * and expects it to exit 0. `npm run audit` already runs every guard the runner
   * lists, so the case checks nothing new, costs the suite the guard's whole run
   * on every change, and fails a red tree twice. Three such cases landed after
   * the rule against them, because nothing refused them.
   *
   * Expected behaviour: a Jest case that starts a guard the runner lists, in this
   * repository and with no fixture root, is refused at the spawn and names the
   * guard. A run pointed at a fixture, by its working directory or by a path
   * argument, goes ahead, and so does any script the runner does not list.
   */

  beforeAll(() => {
    fixtureWholeRepoGuardRuns = mkdtempSync(join(tmpdir(), 'whole-repo-guard-'));
  });

  afterAll(() => {
    rmSync(fixtureWholeRepoGuardRuns, { recursive: true, force: true });
  });

  describe('a guard run over the whole repository', () => {
    it('is refused by absolute path, and names the guard', () => {
      expect(() => spawnSync('node', [GUARD], { encoding: 'utf8', env: gitFreeEnv() })).toThrow(
        /scripts\/lint-retired-names\.mjs is a guard/
      );
    });

    it('is refused by a path relative to the repository it runs in', () => {
      expect(() =>
        execFileSync('node', ['scripts/check-licence-coverage.mjs'], {
          cwd: ROOT,
          stdio: 'pipe',
          env: gitFreeEnv(),
        })
      ).toThrow(REFUSAL);
    });

    it('is refused through tsx', () => {
      expect(() =>
        spawnSync('npx', ['tsx', join(ROOT, 'scripts/ffi-usage-report.ts'), '--check'], {
          cwd: ROOT,
          env: gitFreeEnv(),
        })
      ).toThrow(REFUSAL);
    });

    it('is refused through npm run under the guard name', () => {
      expect(() =>
        spawnSync('npm', ['run', '--silent', 'lint:retired-names'], {
          cwd: ROOT,
          env: gitFreeEnv(),
        })
      ).toThrow(REFUSAL);
    });

    it('is refused as a shell command line', () => {
      expect(() =>
        execSync(`node ${GUARD}`, { cwd: ROOT, stdio: 'pipe', env: gitFreeEnv() })
      ).toThrow(REFUSAL);
    });

    it('is refused inside a command line handed to a shell', () => {
      expect(() =>
        spawnSync('sh', ['-c', `node ${GUARD} --verbose`], { cwd: ROOT, env: gitFreeEnv() })
      ).toThrow(REFUSAL);
    });

    it('is refused when started asynchronously', () => {
      expect(() => spawn('node', [GUARD], { stdio: 'ignore', env: gitFreeEnv() })).toThrow(REFUSAL);
    });

    it('is refused when the root it is handed is the repository itself', () => {
      expect(() => spawnSync('node', [GUARD, '--root', ROOT], { env: gitFreeEnv() })).toThrow(
        REFUSAL
      );
    });
  });

  describe('a guard run against a fixture', () => {
    it('goes ahead when a root outside the repository is passed', () => {
      const run = spawnSync('node', [GUARD, '--root', fixtureWholeRepoGuardRuns], {
        encoding: 'utf8',
        env: gitFreeEnv(),
      });

      expect(run.error).toBeUndefined();
      expect(typeof run.status).toBe('number');
    });

    it('goes ahead when the fixture is the working directory', () => {
      const run = spawnSync('node', [join(ROOT, 'scripts/lint-decline-visible.mjs')], {
        cwd: fixtureWholeRepoGuardRuns,
        encoding: 'utf8',
        env: gitFreeEnv(),
      });

      expect(run.error).toBeUndefined();
      expect(typeof run.status).toBe('number');
    });

    it('goes ahead for a script the runner does not list', () => {
      const run = spawnSync('node', [join(ROOT, 'scripts/run-guards.mjs'), '--list'], {
        cwd: ROOT,
        encoding: 'utf8',
        env: gitFreeEnv(),
      });

      expect(run.status).toBe(0);
    });
  });
});
