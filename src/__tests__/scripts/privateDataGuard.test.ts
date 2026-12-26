/**
 * Scenario: the private-data guard read only the staged paths and ran only in
 * `pre-commit`. A worktree runs no hooks until `npm run prepare`, the landing
 * merge runs with hooks off, and CI stages nothing, so a `routes.db` committed
 * there reached main and then the remote with nothing refusing it.
 *
 * Expected behaviour: one set of path rules judges the index, the whole tree,
 * a list on stdin and every commit of a range, and `pre-push` refuses a range
 * that adds personal data even when a later commit in it deletes the file.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = join(__dirname, '../../..');
const GUARD = join(ROOT, 'scripts/check-no-private-data.sh');

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, contents = 'x\n') {
  const full = join(root, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, contents);
}

function repo(files: string[] = ['src/app.ts']): string {
  const root = mkdtempSync(join(tmpdir(), 'private-data-'));
  roots.push(root);
  runGit(['init', '-q', '-b', 'main'], root);
  for (const file of files) write(root, file);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '--no-verify', '-m', 'base'], root);
  return root;
}

function commit(root: string, message: string) {
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '--no-verify', '-m', message], root);
}

function run(cmd: string, args: string[], root: string, input = ''): number {
  try {
    // The push gate has its own suite, so a push of main here must not run it.
    execFileSync(cmd, args, {
      cwd: root,
      env: { ...gitFreeEnv(), VELOQ_PUSH_GATE_BRANCH: 'no-such-branch' },
      input,
      stdio: 'pipe',
    });
    return 0;
  } catch (error) {
    return (error as { status: number }).status;
  }
}

const guard = (root: string, args: string[] = [], input = '') =>
  run('bash', [GUARD, ...args], root, input);

// Credential files by name. A real one is copied from its example, so the
// example env file stays committable and is not in this list.
const CREDENTIALS = [
  'demo-firebase-adminsdk-7k2.json',
  'nested/AuthKey_EXAMPLE.p8',
  'signing/release.keystore',
  'signing/upload.jks',
  'certs/cert.p12',
  'profiles/app.mobileprovision',
  '.env',
  '.env.production',
  'app/.env.local',
  'client_secret_example.json',
  'android/app/google-services.json',
];

// Git quotes a path holding a non-ASCII byte unless told not to, and the quote
// hid the extension and the directory from every rule. The real corpus names
// its files after the activity, `Savièse Hiking.gpx` among them.
const PRIVATE = [
  ...CREDENTIALS,
  'modules/veloqrs/rust/veloqrs/tests/fixtures/private/notes.sql',
  'routes.db',
  'data/ride.gpx',
  'data/ride.fit.gz',
  'data/export.SQLITE3',
  'data/Course à pied.gpx',
  'private/Zürich.txt',
  'screenshots/after-login.png',
  'after-login.png',
  'after-login.PNG',
  'data/a"b.gpx',
  'data/a\\b.gpx',
  'data/a\tb.gpx',
  'private/a"b.txt',
  'screenshots/a"b.txt',
  'fullcorpus/a.gpx',
  'fullcorpus/notes.json',
  'modules/engine/tests/citycorpus/sections.json',
  'fullcorpus/_bitwise_golden.txt',
  'tests/fixtures/_bitwise_golden.txt',
  'tests/fixtures/city_bitwise_golden.txt',
  // Whole-account exports: the files a platform's account download holds beside its rides.
  'exports/UDSFile_0001.json',
  'exports/summarizedActivities.json',
  'exports/activities.csv',
  'DI_CONNECT/DI-Connect-Fitness/sample.json',
  'exports/00000000-0000-4000-8000-000000000001_1.zip',
];

// The public corpus's golden is fetched data run on public tracks, and the
// engine's own corpus tests sit in a directory named for what they test.
const PUBLIC = [
  'src/app.ts',
  'tests/fixtures/v12_demo.sql',
  'modules/engine/tests/fixtures/geolife_bitwise_golden.txt',
  'modules/engine/tests/corpus/main.rs',
  'modules/engine/tests/corpus_migration.rs',
];

describe('the staged mode', () => {
  it('passes with nothing staged', () => {
    expect(guard(repo())).toBe(0);
  });

  it.each(PRIVATE)('refuses %s staged', (path) => {
    const root = repo();
    write(root, path);
    runGit(['add', '-f', path], root);
    expect(guard(root)).toBe(1);
  });

  it('passes a staged source file, the reviewable SQL fixture and the store screenshots', () => {
    const root = repo();
    write(root, 'src/other.ts');
    write(root, 'tests/fixtures/v12_demo.sql');
    write(root, 'site/static/screenshots/01-feed.png');
    write(root, 'assets/icon.png');
    runGit(['add', '-A'], root);
    expect(guard(root)).toBe(0);
  });
});

describe('a path holding a newline', () => {
  it('is refused in the staged and whole-tree modes', () => {
    const root = repo(['src/app.ts']);
    write(root, 'data/a\nb.txt');
    runGit(['add', '-f', 'data/a\nb.txt'], root);
    expect(guard(root)).toBe(1);
    expect(guard(root, ['--all'])).toBe(1);
  });
});

describe('the whole-tree mode', () => {
  it('passes a clean tree', () => {
    expect(guard(repo(PUBLIC), ['--all'])).toBe(0);
  });

  it.each(PRIVATE)('refuses %s already tracked, which staging never sees again', (path) => {
    const root = repo(['src/app.ts', path]);
    expect(guard(root)).toBe(0);
    expect(guard(root, ['--all'])).toBe(1);
  });
});

describe('the stdin mode', () => {
  it('judges the paths it is given and nothing else', () => {
    const root = repo();
    expect(guard(root, ['--stdin'], 'src/a.ts\nsrc/b.ts\n')).toBe(0);
    expect(guard(root, ['--stdin'], 'src/a.ts\ndata/ride.gpx\n')).toBe(1);
    expect(guard(root, ['--stdin'], '')).toBe(0);
  });

  it.each(CREDENTIALS)('refuses the credential file %s', (path) => {
    expect(guard(repo(), ['--stdin'], `${path}\n`)).toBe(1);
  });

  it.each(['.env.example', 'config/settings.json', 'src/app.json'])(
    'passes %s, an example env file or an ordinary JSON file',
    (path) => {
      expect(guard(repo(), ['--stdin'], `${path}\n`)).toBe(0);
    }
  );

  // A SQLite library is whole in one file. Its sidecars and the copies the
  // engine quarantines hold the same pages, so each is refused by its name.
  it.each([
    'library.veloqdb',
    'library.veloqdb-wal',
    'nested/routes.db-wal',
    'routes.db-shm',
    'routes.db-journal',
    'routes.db.corrupt-1',
    'routes.db.corrupt-1-wal',
    'backup.sealed',
    'export.veloq',
  ])('refuses the database or sealed file %s', (path) => {
    expect(guard(repo(), ['--stdin'], `${path}\n`)).toBe(1);
  });

  // The sealed-format test vectors are tracked by path, so they stay allowed.
  it.each([
    'modules/veloqrs/rust/veloqrs/tests/fixtures/sealed/v1/archive.sealed',
    'modules/veloqrs/rust/veloqrs/tests/fixtures/sealed/pack-v1/pack.sealed',
  ])('passes the tracked sealed fixture %s by path', (path) => {
    expect(guard(repo(), ['--stdin'], `${path}\n`)).toBe(0);
  });

  it('passes a tracked sealed fixture in the whole-tree mode', () => {
    const root = repo([
      'src/app.ts',
      'modules/veloqrs/rust/veloqrs/tests/fixtures/sealed/v1/archive.sealed',
    ]);
    expect(guard(root, ['--all'])).toBe(0);
  });
});

// The header is assembled rather than written out, so this file carries none
// when the guard runs over the tracked tree.
const PEM_HEADERS = ['RSA', 'OPENSSH', 'EC', ''].map((kind) =>
  ['-----BEGIN', kind, 'PRIVATE KEY-----'].filter(Boolean).join(' ')
);

describe('a private key header in the content', () => {
  it.each(PEM_HEADERS)('refuses a staged file holding %s, whatever it is named', (header) => {
    const root = repo();
    write(root, 'src/config.txt', `${header}\nMIIEvQIBADANBg\n`);
    runGit(['add', '-A'], root);
    expect(guard(root)).toBe(1);
  });

  it('refuses a tracked file holding the header in the whole-tree mode', () => {
    const root = repo(['src/app.ts', 'notes/keys.txt']);
    write(root, 'notes/keys.txt', `${PEM_HEADERS[0]}\nMIIEvQIBADANBg\n`);
    runGit(['add', '-A'], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'keys'], root);
    expect(guard(root, ['--all'])).toBe(1);
  });

  it('refuses a range whose commit adds the header and a later commit deletes the file', () => {
    const root = repo();
    const base = runGit(['rev-parse', 'HEAD'], root).trim();
    write(root, 'notes/keys.txt', `${PEM_HEADERS[0]}\nMIIEvQIBADANBg\n`);
    runGit(['add', '-A'], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'add'], root);
    runGit(['rm', '-q', 'notes/keys.txt'], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'remove'], root);
    expect(guard(root, ['--all'])).toBe(0);
    expect(guard(root, ['--range', `${base}..HEAD`])).toBe(1);
  });

  it('passes a staged source file that names the header in prose without the key', () => {
    const root = repo();
    write(root, 'src/docs.ts', '// The guard refuses a PEM private key header.\n');
    runGit(['add', '-A'], root);
    expect(guard(root)).toBe(0);
  });
});

describe('the range mode', () => {
  it('passes a range of source commits', () => {
    const root = repo();
    const base = runGit(['rev-parse', 'HEAD'], root).trim();
    write(root, 'src/next.ts');
    commit(root, 'next');
    expect(guard(root, ['--range', `${base}..HEAD`])).toBe(0);
  });

  it.each(['data/ride.gpx', 'data/Course à pied.gpx'])(
    'refuses a range that adds %s and a later commit deletes it',
    (path) => {
      const root = repo();
      const base = runGit(['rev-parse', 'HEAD'], root).trim();
      write(root, path);
      runGit(['add', '-f', path], root);
      runGit(['commit', '-q', '--no-verify', '-m', 'add'], root);
      runGit(['rm', '-q', path], root);
      runGit(['commit', '-q', '--no-verify', '-m', 'remove'], root);
      expect(guard(root, ['--all'])).toBe(0);
      expect(guard(root, ['--range', `${base}..HEAD`])).toBe(1);
    }
  );

  it('refuses a file a merge commit adds itself, which a later commit deletes', () => {
    const root = repo();
    const base = runGit(['rev-parse', 'HEAD'], root).trim();
    runGit(['checkout', '-q', '-b', 'side'], root);
    write(root, 'src/side.ts');
    commit(root, 'side');
    runGit(['checkout', '-q', 'main'], root);
    runGit(['merge', '-q', '--no-ff', '--no-commit', 'side'], root);
    write(root, 'routes.db');
    runGit(['add', '-f', 'routes.db'], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'merge'], root);
    runGit(['rm', '-q', 'routes.db'], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'remove'], root);
    expect(guard(root, ['--range', `${base}..HEAD`])).toBe(1);
  });
});

describe('the merge mode', () => {
  function branchAddingAndDeleting(root: string, path: string) {
    runGit(['checkout', '-q', '-b', 'side'], root);
    write(root, path);
    runGit(['add', '-f', path], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'add'], root);
    runGit(['rm', '-q', path], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'remove'], root);
    runGit(['checkout', '-q', 'main'], root);
  }

  // The merge battery exports the landing's own base and runs this suite under
  // it, and `gitFreeEnv` drops it, so the fixture's base is the one it passes.
  const merge = (root: string, env: Record<string, string> = {}) => {
    try {
      execFileSync('bash', [GUARD, '--merge'], {
        cwd: root,
        env: { ...gitFreeEnv(), ...env },
      });
      return 0;
    } catch (error) {
      return (error as { status: number }).status;
    }
  };

  it('refuses a landed fast-forward whose commits added personal data', () => {
    const root = repo();
    const base = runGit(['rev-parse', 'HEAD'], root).trim();
    branchAddingAndDeleting(root, 'routes.db');
    runGit(['merge', '-q', '--ff-only', 'side'], root);
    expect(merge(root, { VELOQ_MERGE_BASE: base })).toBe(1);
  });

  it('passes a landed fast-forward of source commits', () => {
    const root = repo();
    const base = runGit(['rev-parse', 'HEAD'], root).trim();
    runGit(['checkout', '-q', '-b', 'side'], root);
    write(root, 'src/side.ts');
    commit(root, 'side');
    runGit(['checkout', '-q', 'main'], root);
    runGit(['merge', '-q', '--ff-only', 'side'], root);
    expect(merge(root, { VELOQ_MERGE_BASE: base })).toBe(0);
  });

  it('refuses a merge in progress whose branch added personal data', () => {
    const root = repo();
    write(root, 'src/main.ts');
    commit(root, 'main moves');
    branchAddingAndDeleting(root, 'data/ride.gpx');
    runGit(['merge', '-q', '--no-ff', '--no-commit', 'side'], root);
    expect(merge(root)).toBe(1);
  });

  it('passes with no merge to judge', () => {
    expect(merge(repo())).toBe(0);
  });
});

describe('pre-push', () => {
  const ZERO = '0000000000000000000000000000000000000000';

  function withHook(): string {
    const root = repo();
    mkdirSync(join(root, '.husky'), { recursive: true });
    mkdirSync(join(root, 'scripts'), { recursive: true });
    copyFileSync(join(ROOT, '.husky/pre-push'), join(root, '.husky/pre-push'));
    copyFileSync(GUARD, join(root, 'scripts/check-no-private-data.sh'));
    copyFileSync(
      join(ROOT, 'scripts/check-submodule-pin-pushed.sh'),
      join(root, 'scripts/check-submodule-pin-pushed.sh')
    );
    copyFileSync(
      join(ROOT, 'scripts/check-push-gate.sh'),
      join(root, 'scripts/check-push-gate.sh')
    );
    commit(root, 'hook');
    return root;
  }

  const push = (root: string, local: string, remote: string) =>
    run(
      'sh',
      ['.husky/pre-push', 'origin', 'url'],
      root,
      `refs/heads/main ${local} refs/heads/main ${remote}\n`
    );

  it('passes a push of source commits', () => {
    const root = withHook();
    const remote = runGit(['rev-parse', 'HEAD'], root).trim();
    write(root, 'src/next.ts');
    commit(root, 'next');
    expect(push(root, runGit(['rev-parse', 'HEAD'], root).trim(), remote)).toBe(0);
  });

  it('refuses a push whose commits add personal data, even deleted again', () => {
    const root = withHook();
    const remote = runGit(['rev-parse', 'HEAD'], root).trim();
    write(root, 'routes.db');
    runGit(['add', '-f', 'routes.db'], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'add'], root);
    runGit(['rm', '-q', 'routes.db'], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'remove'], root);
    expect(push(root, runGit(['rev-parse', 'HEAD'], root).trim(), remote)).toBe(1);
  });

  it('refuses a new branch carrying personal data the remote has never seen', () => {
    const root = withHook();
    write(root, 'data/ride.gpx');
    runGit(['add', '-f', 'data/ride.gpx'], root);
    runGit(['commit', '-q', '--no-verify', '-m', 'add'], root);
    expect(push(root, runGit(['rev-parse', 'HEAD'], root).trim(), ZERO)).toBe(1);
  });

  it('passes a branch deletion, which pushes no commits', () => {
    const root = withHook();
    expect(push(root, ZERO, runGit(['rev-parse', 'HEAD'], root).trim())).toBe(0);
  });
});

// CI checks out a tree and stages nothing, and a commit made in a hookless
// clone meets no hook at all, so CI is the one judge every push reaches.
describe('the CI workflow', () => {
  type Step = { name?: string; uses?: string; run?: string };
  type Job = { if?: string; needs?: string | string[]; steps?: Step[] };
  const yaml = require('js-yaml') as { load: (source: string) => unknown };
  const workflow = yaml.load(readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8')) as {
    on: Record<string, unknown>;
    jobs: Record<string, Job>;
  };

  const unconditional = Object.entries(workflow.jobs).filter(
    ([, job]) => job.if === undefined && job.needs === undefined
  );
  const guardStep = (job: Job) =>
    (job.steps ?? []).findIndex((step) =>
      /scripts\/check-no-private-data\.sh --all/.test(step.run ?? '')
    );

  function runStep(files: string[]): number {
    const [, job] = unconditional.find(([, j]) => guardStep(j) >= 0)!;
    const step = job.steps![guardStep(job)];
    const root = repo(files);
    mkdirSync(join(root, 'scripts'), { recursive: true });
    copyFileSync(GUARD, join(root, 'scripts/check-no-private-data.sh'));
    return run('bash', ['-e', '-c', step.run!], root);
  }

  it('fails the step on a tree holding a private corpus track', () => {
    expect(runStep(['src/app.ts', 'fullcorpus/a.gpx'])).not.toBe(0);
  });

  it('fails the step on a tree holding the private golden', () => {
    expect(runStep(['src/app.ts', 'fullcorpus/_bitwise_golden.txt'])).not.toBe(0);
  });

  it('passes the step on a clean tree', () => {
    expect(runStep(PUBLIC)).toBe(0);
  });
});
