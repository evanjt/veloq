import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';
import { runScript } from '../__shared__/scriptFixture';

const ROOT = resolve(__dirname, '../../..');

const RUNNER = join(ROOT, 'scripts/run-guards.mjs');

function runnerIn(cwd: string, ...args: string[]): { status: number; output: string } {
  const r = spawnSync('node', [RUNNER, ...args], { cwd, encoding: 'utf8', env: gitFreeEnv() });
  return { status: r.status ?? -1, output: `${r.stdout}${r.stderr}` };
}

const RUNNER_DEFAULT_BOUND_SECONDS = 120;

const dirs: string[] = [];

const children: number[] = [];

function survives(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  const state = ps.stdout.trim();
  return state !== '' && !state.startsWith('Z');
}

type Stub = { name: string; body: string; bound: number };

function stubGuards(stubs: Stub[]): { dir: string; guards: object[] } {
  const dir = mkdtempSync(join(tmpdir(), 'run-guards-bound-'));
  dirs.push(dir);
  const guards = stubs.map((stub) => {
    const script = join(dir, `${stub.name}.sh`);
    writeFileSync(script, `#!/bin/sh\n${stub.body}\n`);
    return {
      name: stub.name,
      kind: 'correctness',
      cmd: ['sh', script],
      catches: 'a stub guard whose process freezes before it starts, for the runner bound',
      bound: stub.bound,
    };
  });
  return { dir, guards };
}

function runStubs(stubs: Stub[]): { status: number | null; output: string; dir: string } {
  const { dir, guards } = stubGuards(stubs);
  const file = join(dir, 'guards.json');
  writeFileSync(file, JSON.stringify(guards));
  const run = spawnSync('node', [RUNNER, '--set', 'commit', '--guards', file], {
    cwd: dir,
    encoding: 'utf8',
    env: gitFreeEnv(),
    timeout: 60_000,
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}`, dir };
}

function linesOf(path: string): string[] {
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
}

const roots: string[] = [];

const MODULE = 'modules/veloqrs';

const SOURCE = `${MODULE}/rust/src/lib.rs`;

const BINDING = `${MODULE}/src/generated/sample.ts`;

const GENERATOR = `${MODULE}/generate.cjs`;

const ORIGINAL = '/// Clear the cache.\n#[uniffi::export]\npub fn clear_cache() {}\n';

const CHANGED = ORIGINAL.replace('Clear the cache.', 'Clear all cached entries.');

function put(root: string, file: string, contents: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), contents);
}

function fixtureBindingsFreshGuard(): string {
  const root = mkdtempSync(join(tmpdir(), 'bindings-fresh-'));
  roots.push(root);
  put(root, SOURCE, ORIGINAL);
  put(root, BINDING, ORIGINAL);
  put(root, `${MODULE}/cpp/generated/sample.hpp`, 'void clear_cache();\n');
  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
  put(
    root,
    'package.json',
    JSON.stringify({ scripts: { 'ffi:generate': scripts['ffi:generate'] } })
  );
  put(
    root,
    `${MODULE}/package.json`,
    JSON.stringify({ scripts: { generate: 'node generate.cjs' } })
  );
  put(
    root,
    GENERATOR,
    `const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve('../..');
const output = process.argv[process.argv.indexOf('--out-dir') + 1];
fs.writeFileSync(path.join(root, 'output.path'), output);
fs.mkdirSync(path.join(output, 'src/generated'), { recursive: true });
fs.mkdirSync(path.join(output, 'cpp/generated'), { recursive: true });
fs.writeFileSync(path.join(output, 'src/generated/sample.ts'), fs.readFileSync(path.join(root, '${SOURCE}')));
fs.writeFileSync(path.join(output, 'cpp/generated/sample.hpp'), 'void clear_cache();\\n');
`
  );
  initFixtureRepo(root);
  return root;
}

function runGuard(root: string): { status: number | null; output: string } {
  const listing = runScript(RUNNER, ['--set', 'all', '--json'], { cwd: root });
  const guards = (JSON.parse(listing.stdout) as { name: string; cmd: string[] }[])
    .filter((guard) => guard.name === 'check:bindings-fresh')
    .map((guard) => ({
      ...guard,
      cmd: guard.cmd.map((arg) => (arg.startsWith('scripts/') ? join(ROOT, arg) : arg)),
    }));
  const guardsFile = `${root}.guards.json`;
  roots.push(guardsFile);
  writeFileSync(guardsFile, JSON.stringify(guards));
  const { status, output } = runScript(
    RUNNER,
    ['--only', 'check:bindings-fresh', '--guards', guardsFile],
    { cwd: root }
  );
  return { status, output };
}

describe('runGuards', () => {
  describe('runGuardsBound', () => {
    /**
     * Scenario: a guard's process freezes before its script starts, with no CPU and no output, and
     * the runner waits on it with no time limit, so every landing behind the gate waits with it.
     * Expected behaviour: a guard that passes its bound is killed with every child it started, and is
     * retried once. A guard that freezes on both runs is reported as a timeout naming the guard and
     * its bound, and is not a rule failure. A guard that freezes once and then passes leaves the
     * runner green. A guard that fails its rule is not retried.
     */

    // The bound a guard without its own `bound` runs under, `DEFAULT_BOUND` in the runner.

    afterEach(() => {
      for (const pid of children.splice(0)) {
        if (survives(pid)) process.kill(pid, 'SIGKILL');
      }
    });

    afterAll(() => {
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    });

    /** True while the process exists and is not a zombie. */

    /** Writes each stub as a shell script and returns the guard list the runner reads with --guards. */

    describe('guard runner bounds each guard', () => {
      it('kills a frozen guard with its children, retries it once, and reports a timeout', () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-guards-freeze-'));
        dirs.push(dir);
        const log = join(dir, 'runs.log');
        const pidFile = join(dir, 'child.pid');
        const { status, output } = runStubs([
          {
            name: 'freeze-forever',
            bound: 2,
            body: `echo run >> ${log}\nsleep 600 &\necho $! > ${pidFile}\nwait`,
          },
        ]);
        expect(status).not.toBeNull();
        expect(status).not.toBe(0);
        expect(output).toContain('freeze-forever');
        expect(output).toContain('2 s');
        expect(output).toMatch(/timed out twice/);
        expect(output).not.toMatch(/--- freeze-forever failed/);
        expect(linesOf(log)).toHaveLength(2);
        const child = Number(readFileSync(pidFile, 'utf8').trim());
        children.push(child);
        expect(survives(child)).toBe(false);
      }, 120_000);

      it('leaves the runner green when a guard freezes once and then passes', () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-guards-retry-'));
        dirs.push(dir);
        const log = join(dir, 'runs.log');
        const marker = join(dir, 'second-run');
        const { status, output } = runStubs([
          {
            name: 'freeze-then-pass',
            bound: 2,
            body: `echo run >> ${log}\nif [ -f ${marker} ]; then exit 0; fi\ntouch ${marker}\nsleep 600`,
          },
        ]);
        expect(status).toBe(0);
        expect(output).toContain('guards passed');
        expect(output).not.toMatch(/timed out/);
        expect(linesOf(log)).toHaveLength(2);
      }, 120_000);

      it('gives the unchecked-index guard a bound above the runner default', () => {
        const run = spawnSync('node', [RUNNER, '--set', 'all', '--json'], {
          cwd: ROOT,
          encoding: 'utf8',
          env: gitFreeEnv(),
        });
        expect(run.status).toBe(0);
        const guards: { name: string; bound?: number }[] = JSON.parse(run.stdout);
        const guard = guards.find((g) => g.name === 'lint:unchecked-index');
        expect(guard).toBeDefined();
        expect(guard?.bound).toBeGreaterThan(RUNNER_DEFAULT_BOUND_SECONDS);
      });

      it('does not retry a guard that fails its rule, and reports it as a failure', () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-guards-rule-'));
        dirs.push(dir);
        const log = join(dir, 'runs.log');
        const { status, output } = runStubs([
          {
            name: 'rule-broken',
            bound: 2,
            body: `echo run >> ${log}\necho 'the rule is broken'\nexit 1`,
          },
        ]);
        expect(status).toBe(1);
        expect(output).toContain('--- rule-broken failed');
        expect(output).not.toMatch(/timed out/);
        expect(linesOf(log)).toHaveLength(1);
      });

      it('reports a guard that could not run as not judged, still refuses, and blames no rule', () => {
        const { status, output } = runStubs([
          { name: 'no-compiler', bound: 2, body: `echo 'cargo is missing'\nexit 75` },
        ]);
        expect(status).toBe(75);
        expect(output).toContain('--- no-compiler not judged');
        expect(output).not.toMatch(/--- no-compiler failed/);
      });

      it('keeps a rule failure at status 1 when another guard was not judged', () => {
        const { status, output } = runStubs([
          { name: 'no-compiler', bound: 2, body: 'exit 75' },
          { name: 'rule-broken', bound: 2, body: 'exit 1' },
        ]);
        expect(status).toBe(1);
        expect(output).toContain('--- rule-broken failed');
        expect(output).toContain('--- no-compiler not judged');
      });
    });
  });

  describe('bindingsFreshGuard', () => {
    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    it('refuses changed Rust documentation with stale indexed bindings', () => {
      const root = fixtureBindingsFreshGuard();
      put(root, SOURCE, CHANGED);
      runGit(['add', SOURCE], root);

      const result = runGuard(root);

      expect(result.status).toBe(1);
      expect(result.output).toContain(BINDING);
      expect(result.output).toContain('npm run ffi:generate');
      expect(readFileSync(join(root, BINDING), 'utf8')).toBe(ORIGINAL);
      expect(existsSync(readFileSync(join(root, 'output.path'), 'utf8'))).toBe(false);
    });

    it('requires regenerated bindings in the index and preserves unstaged edits', () => {
      const root = fixtureBindingsFreshGuard();
      put(root, SOURCE, CHANGED);
      put(root, BINDING, CHANGED);

      expect(runGuard(root).status).toBe(1);
      expect(readFileSync(join(root, BINDING), 'utf8')).toBe(CHANGED);

      runGit(['add', SOURCE, BINDING], root);
      put(root, BINDING, 'local edit\n');

      expect(runGuard(root).status).toBe(0);
      expect(readFileSync(join(root, BINDING), 'utf8')).toBe('local edit\n');
    });

    it('refuses bindings that still declare an export the Rust source removed', () => {
      const root = fixtureBindingsFreshGuard();
      put(root, SOURCE, '');
      runGit(['add', SOURCE], root);

      const result = runGuard(root);

      expect(result.status).toBe(1);
      expect(result.output).toContain(BINDING);
    });

    it('runs in the set the canary judges, so a landing that left the bindings stale turns it red', () => {
      const listing = runScript(RUNNER, ['--set', 'canary', '--json'], { cwd: ROOT });
      const names = (JSON.parse(listing.stdout) as { name: string }[]).map((g) => g.name);

      expect(names).toContain('check:bindings-fresh');
    });

    it('refuses stale C++ bindings', () => {
      const root = fixtureBindingsFreshGuard();
      const header = `${MODULE}/cpp/generated/sample.hpp`;
      put(root, header, 'void old_export();\n');
      runGit(['add', header], root);

      const result = runGuard(root);

      expect(result.status).toBe(1);
      expect(result.output).toContain(header);
    });
  });
});

describe('--only', () => {
  function onlyFixture(): string {
    const dir = mkdtempSync(join(tmpdir(), 'only-guards-'));
    writeFileSync(
      join(dir, 'guard.js'),
      `const [name, code, ...rest] = process.argv.slice(2);
require('fs').appendFileSync('ran.log', [name, ...rest].join(' ') + '\\n');
process.exit(Number(code));`
    );
    const record = (name: string, code: number) => ({
      name,
      kind: 'style',
      catches: `a ${name} rule being broken in the fixture`,
      cmd: ['node', 'guard.js', name, String(code)],
    });
    writeFileSync(join(dir, 'guards.json'), JSON.stringify([record('a', 0), record('b', 3)]));
    return dir;
  }

  it('runs only the named guard, hands it the trailing arguments and exits with its status', () => {
    const dir = onlyFixture();
    const r = runnerIn(dir, '--guards', join(dir, 'guards.json'), '--only', 'b', '--', '--write');
    expect(r.status).toBe(3);
    expect(readFileSync(join(dir, 'ran.log'), 'utf8').trim().split('\n')).toEqual(['b --write']);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses an unknown name with status 2 and names it', () => {
    const dir = onlyFixture();
    const r = runnerIn(dir, '--guards', join(dir, 'guards.json'), '--only', 'nope');
    expect(r.status).toBe(2);
    expect(r.output).toContain('nope');
    expect(existsSync(join(dir, 'ran.log'))).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});

const SCHEMA_CRATE = 'modules/veloqrs/rust/veloqrs';
const SCHEMA_GUARD = join(ROOT, 'scripts/check-schema-golden.mjs');

function schemaFixture(migrations: number, golden: string | null): string {
  const root = mkdtempSync(join(tmpdir(), 'schema-golden-'));
  mkdirSync(join(root, SCHEMA_CRATE, 'src/persistence'), { recursive: true });
  mkdirSync(join(root, SCHEMA_CRATE, 'tests/fixtures/schema'), { recursive: true });
  const includes = Array.from(
    { length: migrations },
    (_, i) => `    include_str!("../migrations/m2026_${i}.sql"),\n`
  ).join('');
  writeFileSync(
    join(root, SCHEMA_CRATE, 'src/persistence/schema.rs'),
    `const MIGRATION_SQL: &[&str] = &[\n${includes}];\npub const SUPPORTED_SCHEMA_VERSION: i32 = MIGRATION_SQL.len() as i32;\n`
  );
  if (golden !== null)
    writeFileSync(join(root, SCHEMA_CRATE, 'tests/fixtures/schema/fresh.txt'), golden);
  return root;
}

function schemaGuardIn(root: string): { status: number; output: string } {
  const r = spawnSync('node', [SCHEMA_GUARD, '--root', root], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return { status: r.status ?? -1, output: `${r.stdout}${r.stderr}` };
}

/** The fresh-install golden is one file, and its user_version is the number of migrations listed. */
describe('check-schema-golden', () => {
  const make = (migrations: number, golden: string | null) => {
    const d = schemaFixture(migrations, golden);
    dirs.push(d);
    return d;
  };

  it('fails when there is no golden, and names the write form', () => {
    const r = schemaGuardIn(make(3, null));
    expect(r.status).toBe(1);
    expect(r.output).toContain('fresh.txt');
    expect(r.output).toContain('UPDATE_GOLDEN=1');
  });

  it('passes when the golden stamps the listed migration count', () => {
    expect(schemaGuardIn(make(3, 'table a\nuser_version 3\n')).status).toBe(0);
  });

  it('fails when the golden stamps another count, as after two builds each add one migration', () => {
    const r = schemaGuardIn(make(4, 'table a\nuser_version 3\n'));
    expect(r.status).toBe(1);
    expect(r.output).toContain('UPDATE_GOLDEN=1');
  });

  it('fails when the migration list cannot be read', () => {
    const root = make(3, 'user_version 3\n');
    writeFileSync(join(root, SCHEMA_CRATE, 'src/persistence/schema.rs'), '// nothing\n');
    expect(schemaGuardIn(root).status).toBe(1);
  });
});

const TABLE_GUARD = join(ROOT, 'scripts/check-table-registrations.mjs');

interface TableTree {
  /** Tables the committed fresh golden holds. */
  before: string[];
  /** Tables the working fresh golden holds. */
  after: string[];
  owner: string[];
  clear: string[];
  seed: string[];
  migrations: string[];
  checksums: string[];
}

function tableTree(t: TableTree): string {
  const root = mkdtempSync(join(tmpdir(), 'table-registrations-'));
  const crate = join(root, SCHEMA_CRATE);
  for (const d of ['src/persistence/activity', 'src/persistence/tests', 'src/migrations'])
    mkdirSync(join(crate, d), { recursive: true });
  mkdirSync(join(crate, 'tests/fixtures/schema'), { recursive: true });
  const golden = (names: string[]) => names.map((n) => `table ${n}\n  column id\n`).join('');
  const goldenPath = join(crate, 'tests/fixtures/schema/fresh.txt');
  writeFileSync(goldenPath, golden(t.before));
  const git = (...args: string[]) =>
    spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      env: gitFreeEnv(),
    });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'previous golden');
  writeFileSync(goldenPath, golden(t.after));
  writeFileSync(
    join(crate, 'src/persistence/tables.rs'),
    t.owner.map((n) => `    t(\n        "${n}",\n        Derived,\n    ),\n`).join('')
  );
  writeFileSync(
    join(crate, 'src/persistence/activity/removal.rs'),
    `"${t.clear.map((n) => `DELETE FROM ${n};`).join('\n')}"\n`
  );
  writeFileSync(
    join(crate, 'src/persistence/tests/full_backup.rs'),
    t.seed.map((n) => `"INSERT INTO ${n} (id) VALUES (1)"\n`).join('')
  );
  for (const m of t.migrations) writeFileSync(join(crate, 'src/migrations', m), 'select 1;\n');
  writeFileSync(
    join(crate, 'tests/fixtures/migration_checksums.txt'),
    `# header\n${t.checksums.map((m) => `${m}  abc123\n`).join('')}`
  );
  return root;
}

function tableGuardIn(root: string): { status: number; output: string } {
  const r = spawnSync('node', [TABLE_GUARD, '--root', root], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return { status: r.status ?? -1, output: `${r.stdout}${r.stderr}` };
}

/** A new table owes an owner, a wipe on clear, a seeded backup row and a checksum line. */
describe('check-table-registrations', () => {
  const complete: TableTree = {
    before: ['old_one'],
    after: ['old_one', 'fresh_two'],
    owner: ['old_one', 'fresh_two'],
    clear: ['old_one', 'fresh_two'],
    seed: ['old_one', 'fresh_two'],
    migrations: ['001_a.sql', 'm20260101_000000_fresh_two.sql'],
    checksums: ['001_a.sql', 'm20260101_000000_fresh_two.sql'],
  };
  const make = (over: Partial<TableTree>) => {
    const d = tableTree({ ...complete, ...over });
    dirs.push(d);
    return d;
  };

  it('passes when every piece is present', () => {
    expect(tableGuardIn(make({})).status).toBe(0);
  });

  it.each([
    ['owner', { owner: ['old_one'] }, 'owner'],
    ['clear', { clear: ['old_one'] }, 'clear'],
    ['seed', { seed: ['old_one'] }, 'backup'],
    ['checksum', { checksums: ['001_a.sql'] }, 'm20260101_000000_fresh_two.sql'],
  ])('fails naming the missing %s', (_n, over, word) => {
    const r = tableGuardIn(make(over));
    expect(r.status).toBe(1);
    expect(r.output).toContain(word);
  });

  it('lists every missing piece at once', () => {
    const r = tableGuardIn(make({ owner: [], clear: [], seed: [], checksums: [] }));
    expect(r.status).toBe(1);
    for (const word of ['owner', 'clear', 'backup', 'm20260101_000000_fresh_two.sql'])
      expect(r.output).toContain(word);
    expect(r.output).toContain('fresh_two');
  });

  it('does not ask a table the committed golden already held to be new', () => {
    expect(tableGuardIn(make({ clear: ['fresh_two'], seed: ['fresh_two'] })).status).toBe(0);
  });

  it('accepts a table declared Meta without a wipe on clear', () => {
    const root = make({ clear: ['old_one'] });
    const f = join(root, SCHEMA_CRATE, 'src/persistence/tables.rs');
    writeFileSync(f, `t("old_one", Derived, ""),\nt("fresh_two", Meta, ""),\n`);
    expect(tableGuardIn(root).status).toBe(0);
  });
});

/**
 * Scenario: a directory a tool made inside the checkout was staged by `git add -A`, so the index
 * held a gitlink (mode 160000) at a path that is no submodule. The commit carrying it passed every
 * gate, and the landed tree had a directory git treats as a nested repository.
 *
 * Expected behaviour: a gitlink at any path the repository does not declare in `.gitmodules` is
 * refused, and the refusal names the path. The declared submodule pointer alone passes.
 */
describe('check-staged-gitlinks', () => {
  const SUBMODULE = 'modules/veloqrs/rust/tracematch';
  const GITLINK_GUARD = join(ROOT, 'scripts/check-staged-gitlinks.mjs');
  const trees: string[] = [];

  afterAll(() => {
    for (const root of trees) rmSync(root, { recursive: true, force: true });
  });

  /** A repository with one commit, and `.gitmodules` declaring the engine submodule when asked. */
  function gitlinkCheckout({ submodule = false }: { submodule?: boolean } = {}): string {
    const root = mkdtempSync(join(tmpdir(), 'staged-gitlinks-'));
    trees.push(root);
    writeFileSync(join(root, 'file.txt'), 'one\n');
    if (submodule) {
      writeFileSync(
        join(root, '.gitmodules'),
        `[submodule "${SUBMODULE}"]\n\tpath = ${SUBMODULE}\n\turl = git@example.invalid:engine.git\n`
      );
    }
    initFixtureRepo(root);
    runGit(['commit', '-q', '-m', 'fixture'], root);
    return root;
  }

  /** Stages a gitlink at `path`, pinned to the head as `git add` of a nested repository pins it. */
  function stageGitlink(root: string, path: string): void {
    const sha = runGit(['rev-parse', 'HEAD'], root).trim();
    runGit(['update-index', '--add', '--cacheinfo', `160000,${sha},${path}`], root);
  }

  it('refuses a gitlink staged at a path that is not a declared submodule, and names it', () => {
    const root = gitlinkCheckout({ submodule: true });
    stageGitlink(root, '.scratch-worktree-example');

    const { status, output } = runScript(GITLINK_GUARD, [], { cwd: root, env: gitFreeEnv() });

    expect(status).toBe(1);
    expect(output).toContain('.scratch-worktree-example');
  });

  it('passes the declared submodule pointer alone', () => {
    const root = gitlinkCheckout({ submodule: true });
    stageGitlink(root, SUBMODULE);

    expect(runScript(GITLINK_GUARD, [], { cwd: root, env: gitFreeEnv() }).status).toBe(0);
  });

  it('passes a tree with no gitlink at all', () => {
    const root = gitlinkCheckout();

    expect(runScript(GITLINK_GUARD, [], { cwd: root, env: gitFreeEnv() }).status).toBe(0);
  });
});

describe('check-name-lists', () => {
  const guard = join(ROOT, 'scripts/check-name-lists.mjs');
  const pair = 'every EngineObserver callback Rust declares is in the committed bindings';
  const methods = ['on_sync', 'on_phase', 'on_error', 'on_done', 'on_tick', 'on_close'];
  const bound = ['onSync', 'onPhase', 'onError', 'onDone', 'onTick', 'onClose'];

  function observerTree(rustMethods: string[], boundMethods: string[]): string {
    const root = mkdtempSync(join(tmpdir(), 'name-lists-'));
    dirs.push(root);
    const files: Record<string, string> = {
      'modules/veloqrs/rust/veloqrs/src/observer.rs': [
        '#[uniffi::export(with_foreign)]',
        'pub trait EngineObserver {',
        ...rustMethods.map((name) => `    fn ${name}(&self);`),
        '}',
        '',
      ].join('\n'),
      'modules/veloqrs/src/generated/veloqrs.ts': [
        'export interface EngineObserver {',
        ...boundMethods.map((name) => `  ${name}(): void;`),
        '}',
        '',
      ].join('\n'),
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    return root;
  }

  const run = (root: string, filter = pair) =>
    runScript(guard, ['--root', root, '--filter', filter]);

  it('passes when both sides list the same names', () => {
    expect(run(observerTree(methods, bound)).status).toBe(0);
  });

  it('names a callback Rust declares that the bindings lack', () => {
    const result = run(observerTree([...methods, 'on_extra_change'], bound));
    expect(result.status).toBe(1);
    expect(result.output).toContain(pair);
    expect(result.output).toContain('onExtraChange');
  });

  it('refuses an empty read as a broken extractor', () => {
    const result = run(observerTree([], []));
    expect(result.status).toBe(1);
    expect(result.output).toContain('broken extractor');
  });

  it('names a set whose files are missing', () => {
    const root = mkdtempSync(join(tmpdir(), 'name-lists-'));
    dirs.push(root);
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain(pair);
  });

  it('exits 2 when no set matches the filter', () => {
    const root = mkdtempSync(join(tmpdir(), 'name-lists-'));
    dirs.push(root);
    expect(run(root, 'no such pair').status).toBe(2);
  });
});

describe('check-name-lists on the nested widget snapshot objects', () => {
  const guard = join(ROOT, 'scripts/check-name-lists.mjs');
  const sources = [
    'modules/veloqrs/rust/veloqrs/src/widget_snapshot/types.rs',
    'modules/veloqrs/rust/veloqrs/src/widget_snapshot/summary.rs',
    'widget/android/java/WidgetSnapshot.kt',
    'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
    'widget/ios/VeloqWidget/StrengthWidgetModel.swift',
    'widget/ios/VeloqWidget/InsightsWidgetModel.swift',
    'modules/veloqrs/rust/veloqrs/src/ffi_types/activity_pattern.rs',
  ];

  function copyOf(edit: (file: string, text: string) => string): string {
    const root = mkdtempSync(join(tmpdir(), 'name-lists-'));
    dirs.push(root);
    for (const file of sources) {
      put(root, file, edit(file, readFileSync(join(ROOT, file), 'utf8')));
    }
    return root;
  }

  const run = (root: string) => runScript(guard, ['--root', root, '--filter', 'widget snapshot']);

  it('agrees on the tree as it stands', () => {
    expect(run(copyOf((_, text) => text)).status).toBe(0);
  });

  it('names a nested field the Kotlin stops reading', () => {
    const root = copyOf((file, text) =>
      file.endsWith('WidgetSnapshot.kt')
        ? text.replace('tintHex = l.optString("tintHex", ""),', '')
        : text
    );
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain('latest activity: the Kotlin reads');
    expect(result.output).toContain('tintHex');
  });

  it('names a nested field the Swift decode drops', () => {
    const root = copyOf((file, text) =>
      file.endsWith('WidgetSnapshotModel.swift')
        ? text.replace('  let formAfterZone: String?\n', '')
        : text
    );
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain('impact: the Swift decode');
    expect(result.output).toContain('formAfterZone');
  });

  it('names a plot window key the Kotlin stops reading', () => {
    const root = copyOf((file, text) =>
      file.endsWith('WidgetSnapshot.kt')
        ? text.replace('window.optInt("days", line.size)', 'line.size')
        : text
    );
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain('plot window: the Kotlin reads');
    expect(result.output).toContain('days');
  });

  it('names a change key the Swift decode drops', () => {
    const root = copyOf((file, text) =>
      file.endsWith('WidgetSnapshotModel.swift')
        ? text.replace('  let words: String?\n  let spoken: String?\n}', '  let words: String?\n}')
        : text
    );
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain('plot change: the Swift decode');
  });

  it('names a nested field the engine adds that neither platform reads', () => {
    const root = copyOf((file, text) =>
      file.endsWith('widget_snapshot/types.rs')
        ? text.replace('pub struct Weekly {', 'pub struct Weekly {\n    pub best_day: u32,')
        : text
    );
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain('weekly: the Swift decode');
    expect(result.output).toContain('weekly: the Kotlin reads');
    expect(result.output).toContain('bestDay');
  });
});

const SEALED_GUARD = join(ROOT, 'scripts/check-sealed-releases.mjs');
const SEALED_MOD = 'modules/veloqrs/rust/veloqrs/tests/migration_support/mod.rs';

interface SealedTree {
  version: string;
  /** Release rows in RELEASES, by name. */
  releases: string[];
  /** Release rows in SEALED_RELEASES, by name. Each one's archive is written unless listed in `missing`. */
  sealed: string[];
  missing?: string[];
}

function sealedTree({ version, releases, sealed, missing = [] }: SealedTree): string {
  const root = mkdtempSync(join(tmpdir(), 'sealed-releases-'));
  dirs.push(root);
  const rel = releases
    .map(
      (name) =>
        `    Release {\n        name: "${name}",\n        user_version: 81,\n        last_migration: "m.sql",\n        library: None,\n    },\n`
    )
    .join('');
  const sealedRows = sealed
    .map(
      (name) =>
        `    SealedRelease {\n        name: "${name}",\n        archive: include_bytes!("../fixtures/sealed/releases/${name}.sealed"),\n        activity: None,\n    },\n`
    )
    .join('');
  put(root, 'package.json', JSON.stringify({ version }));
  put(
    root,
    SEALED_MOD,
    `pub const RELEASES: &[Release] = &[\n${rel}];\n\npub const SEALED_RELEASES: &[SealedRelease] = &[\n${sealedRows}];\n`
  );
  for (const name of sealed) {
    if (missing.includes(name)) continue;
    put(root, `modules/veloqrs/rust/veloqrs/tests/fixtures/sealed/releases/${name}.sealed`, 'x');
  }
  return root;
}

function sealedGuardIn(root: string): { status: number; output: string } {
  const r = spawnSync('node', [SEALED_GUARD, '--root', root], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return { status: r.status ?? -1, output: `${r.stdout}${r.stderr}` };
}

/**
 * A release from 0.5.0 on ships the sealed container, so once a build is past 0.5.0 its archive
 * must be in SEALED_RELEASES, where the later-version restore test opens it.
 */
describe('check-sealed-releases', () => {
  it('passes at 0.5.0 while no sealed release has shipped', () => {
    expect(
      sealedGuardIn(sealedTree({ version: '0.5.0', releases: ['0.4.1'], sealed: [] })).status
    ).toBe(0);
  });

  it('fails past 0.5.0 when SEALED_RELEASES is empty, and names the first sealing release', () => {
    const r = sealedGuardIn(sealedTree({ version: '0.5.1', releases: ['0.4.1'], sealed: [] }));
    expect(r.status).toBe(1);
    expect(r.output).toContain('0.5.0');
    expect(r.output).toContain('SEALED_RELEASES');
  });

  it('fails past 0.5.0 when 0.5.0 is in RELEASES but has no sealed row', () => {
    const r = sealedGuardIn(
      sealedTree({ version: '0.5.1', releases: ['0.4.1', '0.5.0'], sealed: [] })
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain('SEALED_RELEASES');
  });

  it('fails at 0.5.0 when a release from 0.5.0 on has no sealed row', () => {
    const r = sealedGuardIn(sealedTree({ version: '0.5.0', releases: ['0.5.0'], sealed: [] }));
    expect(r.status).toBe(1);
    expect(r.output).toContain('0.5.0');
  });

  it('passes past 0.5.0 once 0.5.0 is in both tables with its archive present', () => {
    expect(
      sealedGuardIn(
        sealedTree({ version: '0.5.1', releases: ['0.4.1', '0.5.0'], sealed: ['0.5.0'] })
      ).status
    ).toBe(0);
  });

  it('names a sealed row whose archive file is missing', () => {
    const r = sealedGuardIn(
      sealedTree({
        version: '0.5.0',
        releases: ['0.5.0'],
        sealed: ['0.5.0'],
        missing: ['0.5.0'],
      })
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain('0.5.0.sealed');
  });
});
