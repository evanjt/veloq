import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gitFreeEnv } from '../__shared__/gitFixture';
import { fileText } from '../__shared__/scriptFixture';

const REPO = join(__dirname, '../../..');
const CRATE = 'modules/veloqrs/rust/veloqrs';

const LANDER = join(REPO, 'scripts/land-branch.sh');

const UNTIDY = 'export  const   a="1"\n';

const REAL_NPX = execFileSync('sh', ['-c', 'command -v npx'], {
  encoding: 'utf8',
  env: gitFreeEnv(),
}).trim();

const boxes: string[] = [];

const FORMAT_REPO = { VELOQ_MERGE_FORMAT_REPO: REPO };

function git(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    env: { ...gitFreeEnv(env), ...FORMAT_REPO },
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

function write(root: string, files: Record<string, string | null>): void {
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    if (contents === null) {
      rmSync(full);
      continue;
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents, { mode: path.endsWith('.sh') ? 0o755 : 0o644 });
  }
}

function copy(root: string, path: string, mode = 0o644): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  copyFileSync(join(REPO, path), full);
  chmodSync(full, mode);
}

interface Fixture {
  box: string;
  root: string;
  env: NodeJS.ProcessEnv;
}

const SCOPED_GATES = `#!/bin/sh
code=0
./scripts/check-merge-format.sh || code=1
./scripts/merge-battery.sh || code=1
exit $code
`;

/** The battery's other gates, which judge the whole tree rather than the landed range. */
const PASSING_GATE = '#!/bin/sh\nexit 0\n';

function fixture(): Fixture {
  const box = realpathSync(mkdtempSync(join(tmpdir(), 'landed-range-')));
  boxes.push(box);
  const root = join(box, 'veloq');
  mkdirSync(root);

  copy(root, 'scripts/check-merge-format.sh', 0o755);
  copy(root, 'scripts/format-scope.sh', 0o755);
  copyFileSync(join(REPO, 'scripts/merge-gates.sh'), join(root, 'scripts/merge-battery.sh'));
  chmodSync(join(root, 'scripts/merge-battery.sh'), 0o755);
  write(root, {
    'scripts/merge-gates.sh': SCOPED_GATES,
    'scripts/typecheck.sh': PASSING_GATE,
    'scripts/check-no-private-data.sh': PASSING_GATE,
    'src/base.ts': 'export const base = 1;\n',
    'modules/veloqrs/android/src/main/java/example/Widget.kt': 'class Widget {}\n',
    '.gitignore': 'node_modules\n',
  });
  symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'));

  mkdirSync(join(box, 'bin'));
  write(box, {
    'bin/cargo': `#!/bin/sh\necho "cargo $*" >> "${box}/ran"\n`,
    'bin/npx': `#!/bin/sh\nif [ "$1" = jest ]; then echo "npx $*" >> "${box}/ran"; exit 0; fi\nexec "${REAL_NPX}" "$@"\n`,
  });
  chmodSync(join(box, 'bin/cargo'), 0o755);
  chmodSync(join(box, 'bin/npx'), 0o755);

  const env: NodeJS.ProcessEnv = {
    ...gitFreeEnv(),
    PATH: `${join(box, 'bin')}:${process.env.PATH}`,
  };

  git(root, env, 'init', '-q', '-b', 'main');
  git(root, env, 'config', 'commit.gpgsign', 'false');
  git(root, env, 'add', '-A');
  git(root, env, 'commit', '-q', '--no-verify', '-m', 'base');
  return { box, root, env };
}

function land(
  { root, env }: Fixture,
  files: Record<string, string | null>,
  neighbour: Record<string, string> = {}
): { status: number; output: string } {
  git(root, env, 'checkout', '-q', '-b', 'branch');
  write(root, files);
  git(root, env, 'add', '-A');
  git(root, env, 'commit', '-q', '--no-verify', '-m', 'branch');
  git(root, env, 'checkout', '-q', 'main');
  write(root, neighbour);
  for (const path of Object.keys(neighbour)) git(root, env, 'add', path);

  const result = spawnSync('bash', [LANDER, 'branch'], {
    cwd: root,
    env: { ...gitFreeEnv(env), ...FORMAT_REPO, VELOQ_LAND_ATTEMPTS: '2', VELOQ_LAND_SLEEP: '0' },
    encoding: 'utf8',
  });
  return { status: result.status ?? -1, output: `${result.stdout}${result.stderr}` };
}

describe('landedRangeGates', () => {
  /**
   * Scenario: the suite plan and the format check list a merge's paths by
   * diffing the index against HEAD. In the landing tree the candidate is already
   * committed, so that diff is empty, and a landing carrying a Rust suite, a
   * migration and an unformatted file would run no suite and no format check and
   * be reported as passing. The shared checkout's index and disk held other
   * sessions' files too, which the battery used to judge when it ran there.
   *
   * Expected behaviour: `land-branch.sh` hands the battery the target the
   * candidate was built on, so both scripts judge exactly the range that would
   * land, a failure refuses the landing before the target moves, and nothing
   * another session keeps in the checkout is read or blamed.
   */

  afterAll(() => {
    for (const box of boxes) rmSync(box, { recursive: true, force: true });
  });

  /** Where the format gate reads prettier from, which the fixture has no install of. */

  /** The real pair the battery runs, both of them whatever the first says. */

  /**
   * A checkout carrying the real suite planner and the real format check as its
   * battery. `cargo` and `npx jest` are stubs that record what they were asked
   * to run, so the plan is observed without building anything.
   */

  /**
   * Commit `files` on a branch, leave `neighbour` staged and edited in the
   * checkout the way another session would, and land the branch.
   */

  describe('a landing is judged on the range it would land', () => {
    const LANDING = {
      [`${CRATE}/tests/lap_time_backfill_scope.rs`]: '#[test]\nfn scope() {}\n',
      [`${CRATE}/src/migrations/031_example.sql`]: 'SELECT 1;\n',
      'src/landed.ts': UNTIDY,
    };

    let fx: Fixture;
    let before = '';
    let said = { status: 0, output: '' };

    beforeAll(() => {
      fx = fixture();
      before = git(fx.root, fx.env, 'rev-parse', 'HEAD').trim();
      said = land(fx, LANDING);
    }, 120_000);

    it('refuses the landing and leaves the target where it was', () => {
      expect(said.status).not.toBe(0);
      expect(git(fx.root, fx.env, 'rev-parse', 'HEAD').trim()).toBe(before);
      expect(existsSync(join(fx.root, 'src/landed.ts'))).toBe(false);
    });
  });

  describe('another session’s files in the checkout', () => {
    let fx: Fixture;
    let said = { status: 0, output: '' };

    beforeAll(() => {
      fx = fixture();
      said = land(fx, { 'src/landed.ts': 'export const a = 1;\n' }, { 'src/neighbour.ts': UNTIDY });
    }, 120_000);

    it('are neither judged nor blamed, so the landing goes through', () => {
      expect(said.output).not.toMatch(/neighbour\.ts/);
      expect(said.status).toBe(0);
      expect(fileText(join(fx.root, 'src/landed.ts'))).toBe('export const a = 1;\n');
    });

    it('stay as that session left them', () => {
      expect(git(fx.root, fx.env, 'diff', '--cached', '--name-only').trim()).toBe(
        'src/neighbour.ts'
      );
      expect(fileText(join(fx.root, 'src/neighbour.ts'))).toBe(UNTIDY);
    });
  });
});
