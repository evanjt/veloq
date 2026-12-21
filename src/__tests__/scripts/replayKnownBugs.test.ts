import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';

const SCRIPT = path.resolve(__dirname, '../../../scripts/replay-known-bugs.mjs');

const ADDER = `export function add(a, b) {\n  return a + b;\n}\n`;
const UNCOVERED = `export function shout(s) {\n  return s.toUpperCase();\n}\n`;
/** Prints a failing test's id the way a runner does, so the replay can tell what failed. */
const FAIL_LINE = "console.log('        FAIL [   0.001s] fixture check.mjs::add');";
const CHECK = [
  "import { add } from './adder.mjs';",
  `if (add(2, 3) !== 5) { ${FAIL_LINE} process.exit(1); }`,
  '',
].join('\n');

/** A repository whose one check covers `add` and nothing covers `shout`. */
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-known-bugs-'));
  fs.writeFileSync(path.join(root, 'adder.mjs'), ADDER);
  fs.writeFileSync(path.join(root, 'shout.mjs'), UNCOVERED);
  fs.writeFileSync(path.join(root, 'check.mjs'), CHECK);
  initFixtureRepo(root);
  runGit(['commit', '-q', '-m', 'fixture'], root);
  fs.mkdirSync(path.join(root, 'patches'));
  return root;
}

function writePatch(
  root: string,
  name: string,
  header: string[],
  from: string,
  to: string,
  file: string
) {
  const original = runGit(['show', `HEAD:${file}`], root);
  const lines = original.split('\n');
  const body = [
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${lines.length - 1} +1,${lines.length - 1} @@`,
    ...lines.slice(0, -1).map((l) => (l === from ? `-${l}\n+${to}` : ` ${l}`)),
    '',
  ].join('\n');
  fs.writeFileSync(
    path.join(root, 'patches', `${name}.patch`),
    [...header, `diff --git a/${file} b/${file}`, body].join('\n')
  );
}

function replay(root: string) {
  const report = path.join(root, 'report.txt');
  const result = spawnSync(
    process.execPath,
    [SCRIPT, '--root', root, '--patches', path.join(root, 'patches'), '--report', report],
    { encoding: 'utf8', env: gitFreeEnv() }
  );
  return {
    status: result.status,
    report: result.stdout,
    reportFileWritten: fs.existsSync(report),
  };
}

const CATCHES = ['# bug: addition returns the wrong sum', '# catches: node check.mjs'];

describe('replay-known-bugs', () => {
  it('reports a patch a covering check fails on as caught, and exits zero when all are caught', () => {
    const root = fixture();
    writePatch(root, 'wrong-sum', CATCHES, '  return a + b;', '  return a - b;', 'adder.mjs');
    const { status, report, reportFileWritten } = replay(root);
    expect(reportFileWritten).toBe(true);
    expect(report).toMatch(/^caught\s+wrong-sum/m);
    expect(status).toBe(0);
  });

  it('reports a patch no check covers as missed and exits non-zero', () => {
    const root = fixture();
    writePatch(
      root,
      'wrong-case',
      CATCHES,
      '  return s.toUpperCase();',
      '  return s;',
      'shout.mjs'
    );
    const { status, report } = replay(root);
    expect(report).toMatch(/^missed\s+wrong-case/m);
    expect(status).not.toBe(0);
  });

  it('reports a patch that no longer applies as stale and exits non-zero', () => {
    const root = fixture();
    writePatch(root, 'moved', CATCHES, '  return a + b;', '  return a - b;', 'adder.mjs');
    fs.writeFileSync(path.join(root, 'adder.mjs'), 'export const add = (a, b) => a + b;\n');
    runGit(['commit', '-q', '-am', 'rewrite'], root);
    const { status, report } = replay(root);
    expect(report).toMatch(/^stale\s+moved/m);
    expect(status).not.toBe(0);
  });

  it('leaves the working tree untouched and removes its scratch worktree', () => {
    const root = fixture();
    writePatch(root, 'wrong-sum', CATCHES, '  return a + b;', '  return a - b;', 'adder.mjs');
    replay(root);
    expect(runGit(['status', '--porcelain', '--untracked-files=no'], root)).toBe('');
    expect(runGit(['worktree', 'list'], root).trim().split('\n')).toHaveLength(1);
  });

  it('restores the scratch tree after each patch, so a second patch on the same line applies to HEAD', () => {
    const root = fixture();
    writePatch(root, 'wrong-sum', CATCHES, '  return a + b;', '  return a - b;', 'adder.mjs');
    writePatch(root, 'wrong-product', CATCHES, '  return a + b;', '  return a * b;', 'adder.mjs');
    const { status, report } = replay(root);
    expect(report).toMatch(/^caught\s+wrong-product/m);
    expect(report).toMatch(/^caught\s+wrong-sum/m);
    expect(status).toBe(0);
  });

  it('refuses a patch with no catches line rather than counting it', () => {
    const root = fixture();
    writePatch(root, 'headless', [], '  return a + b;', '  return a - b;', 'adder.mjs');
    const { status, report } = replay(root);
    expect(report).toMatch(/^error\s+headless/m);
    expect(status).not.toBe(0);
  });

  it('links a path over the empty directory a fresh worktree holds for a submodule', () => {
    const root = fixture();
    const sha = runGit(['rev-parse', 'HEAD'], root).trim();
    runGit(['update-index', '--add', '--cacheinfo', `160000,${sha},vendor/lib`], root);
    runGit(['commit', '-q', '-m', 'pin a submodule'], root);
    fs.mkdirSync(path.join(root, 'vendor/lib'), { recursive: true });
    fs.writeFileSync(path.join(root, 'vendor/lib/value.txt'), '5\n');
    fs.writeFileSync(
      path.join(root, 'check.mjs'),
      [
        "import fs from 'node:fs';",
        "import { add } from './adder.mjs';",
        "if (!fs.existsSync('vendor/lib/value.txt')) process.exit(2);",
        `if (add(2, 3) !== 5) { ${FAIL_LINE} process.exit(1); }`,
        '',
      ].join('\n')
    );
    runGit(['add', 'check.mjs'], root);
    runGit(['commit', '-q', '-m', 'check reads the submodule'], root);
    writePatch(root, 'wrong-sum', CATCHES, '  return a + b;', '  return a - b;', 'adder.mjs');
    const result = spawnSync(
      process.execPath,
      [SCRIPT, '--root', root, '--patches', path.join(root, 'patches'), '--link', 'vendor/lib'],
      { encoding: 'utf8', env: gitFreeEnv() }
    );
    expect(result.stdout).toMatch(/^caught\s+wrong-sum/m);
    expect(result.status).toBe(0);
  });

  it('reports a patch as unproven when its command already fails on the unpatched tree', () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, 'adder.mjs'), 'export const add = () => 0;\n');
    runGit(['commit', '-q', '-am', 'break the tree'], root);
    writePatch(
      root,
      'wrong-sum',
      CATCHES,
      'export const add = () => 0;',
      'export const add = () => 1;',
      'adder.mjs'
    );
    const { status, report } = replay(root);
    expect(report).toMatch(/^unproven\s+wrong-sum/m);
    expect(status).not.toBe(0);
  });

  it('reports a patch whose command fails without naming a test as unproven', () => {
    const root = fixture();
    writePatch(
      root,
      'wrong-sum',
      ['# bug: addition returns the wrong sum', '# catches: node -e "process.exit(1)" check.mjs'],
      '  return a + b;',
      '  return a - b;',
      'adder.mjs'
    );
    const { status, report } = replay(root);
    expect(report).toMatch(/^unproven\s+wrong-sum/m);
    expect(status).not.toBe(0);
  });

  it('reports a patch as unproven when only a test the catches line does not name fails', () => {
    const root = fixture();
    writePatch(
      root,
      'wrong-sum',
      ['# bug: addition returns the wrong sum', '# catches: node check.mjs other.mjs'],
      '  return a + b;',
      '  return a - b;',
      'adder.mjs'
    );
    const { status, report } = replay(root);
    expect(report).toMatch(/^unproven\s+wrong-sum/m);
    expect(status).not.toBe(0);
  });

  it('runs each command in a scratch worktree outside the checkout, so git add -A cannot stage it', () => {
    const root = fixture();
    // The probe leaves a marker named for where it ran, so the test reads names, not file text.
    fs.writeFileSync(
      path.join(root, 'probe.mjs'),
      [
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        "const outside = path.relative(process.env.REPLAY_ROOT, process.cwd()).startsWith('..');",
        "fs.writeFileSync(path.join(process.env.REPLAY_MARKS, outside ? 'outside' : 'inside'), '');",
        '',
      ].join('\n')
    );
    runGit(['add', 'probe.mjs'], root);
    runGit(['commit', '-q', '-m', 'probe records where it runs'], root);
    writePatch(
      root,
      'probed',
      ['# bug: addition returns the wrong sum', '# catches: node probe.mjs'],
      '  return a + b;',
      '  return a - b;',
      'adder.mjs'
    );
    const marks = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-marks-'));
    const result = spawnSync(
      process.execPath,
      [SCRIPT, '--root', root, '--patches', path.join(root, 'patches')],
      {
        encoding: 'utf8',
        env: {
          ...gitFreeEnv(),
          REPLAY_ROOT: fs.realpathSync(root),
          REPLAY_MARKS: marks,
        },
      }
    );
    const ranOutside = fs.existsSync(path.join(marks, 'outside'));
    const ranInside = fs.existsSync(path.join(marks, 'inside'));
    fs.rmSync(marks, { recursive: true, force: true });
    expect(ranOutside).toBe(true);
    expect(ranInside).toBe(false);
    expect(result.stdout).toMatch(/^missed\s+probed/m);
  });

  it('does not count the migration checksum test as a catch', () => {
    const root = fixture();
    fs.writeFileSync(
      path.join(root, 'check.mjs'),
      [
        "import { add } from './adder.mjs';",
        "if (add(2, 3) !== 5) { console.log('FAIL [ 0.1s] veloqrs released_migrations_are_immutable'); process.exit(1); }",
        '',
      ].join('\n')
    );
    runGit(['commit', '-q', '-am', 'check prints the checksum test'], root);
    writePatch(
      root,
      'wrong-sum',
      ['# bug: addition returns the wrong sum', '# catches: node check.mjs veloqrs'],
      '  return a + b;',
      '  return a - b;',
      'adder.mjs'
    );
    const { status, report } = replay(root);
    expect(report).toMatch(/^unproven\s+wrong-sum/m);
    expect(status).not.toBe(0);
  });
});
