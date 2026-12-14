import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gitFreeEnv } from '../__shared__/gitFixture';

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

function ran({ box }: Fixture): string {
  const path = join(box, 'ran');
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

const SCRIPT = join(REPO, 'scripts/check-merge-format.sh');

const TIDY = 'export const a = 1;\n';

const roots: string[] = [];

function gitMergeFormatScope(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', env: gitFreeEnv() });
}

function fixtureMergeFormatScope(
  committed: Record<string, string>,
  staged: Record<string, string>
): string {
  const root = mkdtempSync(join(tmpdir(), 'merge-format-'));
  roots.push(root);
  writeMergeFormatScope(root, committed);
  gitMergeFormatScope(root, 'init', '-q', '-b', 'main');
  gitMergeFormatScope(root, 'config', 'user.email', 'test@example.com');
  gitMergeFormatScope(root, 'config', 'user.name', 'Test');
  gitMergeFormatScope(root, 'add', '-A');
  gitMergeFormatScope(root, 'commit', '-q', '--no-verify', '-m', 'base');
  writeMergeFormatScope(root, staged);
  for (const path of Object.keys(staged)) gitMergeFormatScope(root, 'add', path);
  return root;
}

function writeMergeFormatScope(root: string, files: Record<string, string>): void {
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
}

function run(cwd: string, base?: string): { status: number; output: string } {
  const extra: Record<string, string> = { VELOQ_MERGE_FORMAT_REPO: REPO };
  if (base) extra.VELOQ_MERGE_BASE = base;
  try {
    const output = execFileSync('sh', [SCRIPT], {
      cwd,
      encoding: 'utf8',
      env: { ...gitFreeEnv(), VELOQ_MERGE_BASE: undefined, ...extra },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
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

    // The battery runs no engine test: CI and the canary do. What it keeps for a landing that
    // touches the engine is the library compile, judged on the landed range.
    vaultIt('compiles the engine when the landing carries a Rust suite', () => {
      const own = fixture();
      land(own, { [`${CRATE}/tests/lap_time_backfill_scope.rs`]: '#[test]\nfn scope() {}\n' });
      expect(ran(own)).toMatch(/^cargo check -p veloqrs$/m);
    });

    vaultIt('compiles the engine when the landing carries only a migration', () => {
      const own = fixture();
      land(own, { [`${CRATE}/src/migrations/031_example.sql`]: 'SELECT 1;\n' });
      expect(ran(own)).toMatch(/^cargo check -p veloqrs$/m);
    });

    vaultIt('compiles no engine for a landing that carries no Rust', () => {
      const own = fixture();
      land(own, { 'src/landed.ts': TIDY });
      expect(ran(own)).not.toMatch(/cargo/);
    });

    // The merge battery runs no suite. The landing gate's Jest lane does, over the same range.
    vaultIt('hands the landed TypeScript to jest', () => {
      const own = fixture();
      const base = git(own.root, own.env, 'rev-parse', 'HEAD').trim();
      git(own.root, own.env, 'checkout', '-q', '-b', 'branch');
      write(own.root, LANDING);
      copy(own.root, 'scripts/land-jest.sh', 0o755);
      git(own.root, own.env, 'add', '-A');
      git(own.root, own.env, 'commit', '-q', '--no-verify', '-m', 'branch');

      spawnSync('sh', ['scripts/land-jest.sh', '--vault'], {
        cwd: own.root,
        env: { ...gitFreeEnv(own.env), VELOQ_MERGE_BASE: base },
        encoding: 'utf8',
      });

      expect(ran(own)).toMatch(/npx jest .*src\/landed\.ts/);
    });

    vaultIt('names the unformatted file the landing carried', () => {
      expect(said.output).toMatch(/prettier would rewrite/);
      expect(said.output).toMatch(/^ {2}src\/landed\.ts$/m);
    });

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
      expect(readFileSync(join(fx.root, 'src/landed.ts'), 'utf8')).toBe('export const a = 1;\n');
    });

    it('stay as that session left them', () => {
      expect(git(fx.root, fx.env, 'diff', '--cached', '--name-only').trim()).toBe(
        'src/neighbour.ts'
      );
      expect(readFileSync(join(fx.root, 'src/neighbour.ts'), 'utf8')).toBe(UNTIDY);
    });
  });
});

vaultDescribe('mergeFormatScope', () => {
  /**
   * Scenario: `pre-merge-commit` ran `format:check` over the working tree, so a
   * session with an unformatted file open in the main checkout failed every
   * merge anyone attempted, on a file the merge had never touched. The blocked
   * session had no clean move: formatting it rewrites another session's work,
   * and this hook has no way to skip one gate.
   *
   * Expected behaviour: a merge is judged on the tree it is about to commit. The
   * check reads each staged path out of the index, so an unstaged edit beside it
   * is neither read nor blamed, and a staged path that is genuinely unformatted
   * still fails.
   */

  /** A repository with one commit, then `staged` staged on top of it. */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('passes a merge whose staged files are formatted', () => {
    const root = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'src/b.ts': TIDY });

    expect(run(root).status).toBe(0);
  });

  it('ignores an unstaged file the merge never touched, however it is formatted', () => {
    const root = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'src/b.ts': TIDY });
    writeMergeFormatScope(root, { 'src/other.ts': UNTIDY });

    const { status, output } = run(root);

    expect(status).toBe(0);
    expect(output).not.toContain('other.ts');
  });

  it('reads the index, not the disk, for a staged file edited again afterwards', () => {
    const root = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'src/b.ts': TIDY });
    writeMergeFormatScope(root, { 'src/b.ts': UNTIDY });

    expect(run(root).status).toBe(0);
  });

  it('fails a staged file that is genuinely unformatted, and names it', () => {
    const root = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'src/b.ts': UNTIDY });

    const { status, output } = run(root);

    expect(status).toBe(1);
    expect(output).toContain('src/b.ts');
  });

  it('reads a staged path with a space in it as one file', () => {
    const tidy = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'src/two words.ts': TIDY });
    expect(run(tidy).status).toBe(0);

    const untidy = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'src/two words.ts': UNTIDY });
    const { status, output } = run(untidy);
    expect(status).toBe(1);
    expect(output).toContain('  src/two words.ts\n');
  });

  it('reads a staged path git would quote, one with a non-ASCII character', () => {
    const root = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'src/café.ts': UNTIDY });
    const { status, output } = run(root);
    expect(status).toBe(1);
    expect(output).toContain('  src/café.ts\n');
  });

  it('passes a merge that stages nothing under src, before the ref moves', () => {
    const root = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'docs/notes.md': '# notes\n' });

    expect(run(root).status).toBe(0);
  });

  /**
   * Scenario: the index names a blob the object store no longer holds. `git show`
   * fails, prettier reads the empty input it was piped, finds nothing to rewrite,
   * and the pipeline's status is prettier's, so the file passed unread.
   *
   * Expected behaviour: a staged path the check cannot read fails it and is named.
   */

  it('fails a staged file whose blob cannot be read, rather than passing it unread', () => {
    const root = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, { 'src/b.ts': UNTIDY });
    const sha = execFileSync('git', ['rev-parse', ':src/b.ts'], {
      cwd: root,
      encoding: 'utf8',
      env: gitFreeEnv(),
    }).trim();
    rmSync(join(root, '.git', 'objects', sha.slice(0, 2), sha.slice(2)));

    const { status, output } = run(root);

    expect(status).not.toBe(0);
    expect(output).toContain('src/b.ts');
  });

  /**
   * Scenario: a landing runs the check in the landing tree, where the candidate
   * is already committed. The index then matches HEAD, so a staged diff is empty
   * and an unformatted landed file passed unread.
   *
   * Expected behaviour: given the target the candidate was built on, the check
   * judges that range, reading each file out of HEAD.
   */

  describe('on a committed candidate', () => {
    /** A repository whose HEAD moved past `base` by one commit carrying `landed`. */
    function landed(files: Record<string, string>): { root: string; base: string } {
      const root = fixtureMergeFormatScope({ 'src/a.ts': TIDY }, {});
      const base = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: root,
        encoding: 'utf8',
        env: gitFreeEnv(),
      }).trim();
      writeMergeFormatScope(root, files);
      gitMergeFormatScope(root, 'add', '-A');
      gitMergeFormatScope(root, 'commit', '-q', '--no-verify', '-m', 'landed');
      return { root, base };
    }

    it('names an unformatted file the landing carried, though nothing is staged', () => {
      const { root, base } = landed({ 'src/b.ts': UNTIDY });

      const { status, output } = run(root, base);

      expect(status).toBe(1);
      expect(output).toContain('src/b.ts');
    });

    it('passes a landing whose files are formatted', () => {
      const { root, base } = landed({ 'src/b.ts': TIDY });

      expect(run(root, base).status).toBe(0);
    });

    it('reads HEAD, not the disk, for a landed file edited again afterwards', () => {
      const { root, base } = landed({ 'src/b.ts': TIDY });
      writeMergeFormatScope(root, { 'src/b.ts': UNTIDY });

      expect(run(root, base).status).toBe(0);
    });

    it('does not blame another session for a file it has staged beside the landing', () => {
      const { root, base } = landed({ 'src/b.ts': TIDY });
      writeMergeFormatScope(root, { 'src/neighbour.ts': UNTIDY });
      gitMergeFormatScope(root, 'add', 'src/neighbour.ts');

      const { status, output } = run(root, base);

      expect(status).toBe(0);
      expect(output).not.toContain('neighbour.ts');
    });
  });

  describe('the merge hook is the caller', () => {
    const hook =
      readFileSync(join(REPO, '.husky/pre-merge-commit'), 'utf8') +
      readFileSync(join(REPO, 'scripts/merge-gates.sh'), 'utf8');

    const commands = hook
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    it('runs no format check at a landing, which the daily run on main owns', () => {
      expect(commands).not.toContain('./scripts/check-merge-format.sh');
      expect(commands).not.toContain('npm run audit');
      expect(readFileSync(join(REPO, 'scripts/daily-main.sh'), 'utf8')).toMatch(
        /npm run format:check/
      );
    });

    it('runs the merge-scoped check in the commit hook, over the staged paths', () => {
      expect(readFileSync(join(REPO, '.husky/pre-commit'), 'utf8')).toMatch(
        /commit-gates\.sh --staged/
      );
      const gates = readFileSync(join(REPO, 'scripts/commit-gates.sh'), 'utf8');
      const staged = gates.slice(gates.indexOf('--staged)'), gates.indexOf(';;'));
      expect(staged).toMatch(/check-merge-format\.sh/);
    });

    it('leaves a plain audit run checking the whole tree, for a commit and for CI', () => {
      const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
      expect(pkg.scripts.audit).toMatch(/format:check/);
      expect(pkg.scripts['audit:guards']).not.toMatch(/format:check/);
    });
  });
});
