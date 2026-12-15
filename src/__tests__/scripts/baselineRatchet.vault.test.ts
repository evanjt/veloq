/**
 * Scenario: a ratcheted count moves away from its baseline.
 *
 * Expected behaviour: a count above its baseline fails, and so does a count below it, naming the
 * entry to lower and the command that writes it.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';
import { runScript } from '../__shared__/scriptFixture';

const REPO = path.resolve(__dirname, '../../..');

function treeWith(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ratchet-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return root;
}

function runGuard(script: string, root: string, baseline: object) {
  const baselineFile = path.join(root, 'baseline.json');
  fs.writeFileSync(baselineFile, JSON.stringify(baseline));
  return runScript(path.join(REPO, 'scripts', script), [
    '--root',
    root,
    '--baseline',
    baselineFile,
  ]);
}

const RUST = 'modules/veloqrs/rust/veloqrs/src/zone.rs';
const TWO_TAKES = 'fn a() { with_engine(|e| 1); with_engine(|e| 2); }\n';
const TWO_TITLES = `
const styles = StyleSheet.create({
  title: { ...typography.sectionTitle },
  heading: { fontSize: typography.cardTitle.fontSize },
});
`;
const TWO_COLOURS = `
const shade = { fill: 'rgba(1, 2, 3, 0.5)', edge: 'rgba(4, 5, 6, 0.25)' };
`;
const TSX = 'src/features/a/A.tsx';

const CASES = [
  {
    name: 'the engine write-lock ratchet',
    script: 'lint-engine-write-lock.mjs',
    tree: () => treeWith({ [RUST]: TWO_TAKES }),
    file: RUST,
    at: 2,
  },
  {
    name: 'a style ratchet',
    script: 'lint-heading-tokens.mjs',
    tree: () => treeWith({ [TSX]: TWO_TITLES }),
    file: TSX,
    at: 2,
  },
  {
    name: 'the rgba literal ratchet',
    script: 'lint-rgba-literals.mjs',
    tree: () => treeWith({ [TSX]: TWO_COLOURS }),
    file: TSX,
    at: 2,
  },
];

describe.each(CASES)('$name', ({ script, tree, file, at }) => {
  it('refuses a tree below its baseline and names the entry and the write command', () => {
    const run = runGuard(script, tree(), { [file]: at + 1 });

    expect(run.status).toBe(1);
    expect(run.output).toContain(file);
    expect(run.output).toContain('--write');
  });

  it('refuses a tree above its baseline', () => {
    expect(runGuard(script, tree(), { [file]: at - 1 }).status).toBe(1);
  });

  it('passes a tree on its baseline', () => {
    expect(runGuard(script, tree(), { [file]: at }).status).toBe(0);
  });

  it('refuses a tree above one baseline entry even when another entry is below', () => {
    const run = runGuard(script, tree(), { [file]: at - 1, 'src/gone.ts': 1 });

    expect(run.status).toBe(1);
  });
});

const ONE_TAKE = 'fn a() { with_engine(|e| 1); }\n';

/** A checkout holding the source and its baseline, committed at two takes. */
function checkoutAtTwoTakes() {
  const root = treeWith({ [RUST]: TWO_TAKES, 'baseline.json': JSON.stringify({ [RUST]: 2 }) });
  initFixtureRepo(root);
  runGit(['commit', '-qm', 'base'], root);
  return root;
}

function runInCheckout(root: string) {
  return runScript(path.join(REPO, 'scripts', 'lint-engine-write-lock.mjs'), [
    '--root',
    root,
    '--baseline',
    path.join(root, 'baseline.json'),
  ]);
}

describe('a ratchet over a checkout', () => {
  const moveToOneTake = (root: string) => {
    fs.writeFileSync(path.join(root, RUST), ONE_TAKE);
    fs.writeFileSync(path.join(root, 'baseline.json'), JSON.stringify({ [RUST]: 1 }));
  };

  it('judges the source and the baseline the index holds while a change to both is unstaged', () => {
    const root = checkoutAtTwoTakes();
    moveToOneTake(root);

    expect(runInCheckout(root).status).toBe(0);
  });

  it('passes the same change once it is staged', () => {
    const root = checkoutAtTwoTakes();
    moveToOneTake(root);
    runGit(['add', '-A'], root);

    expect(runInCheckout(root).status).toBe(0);
  });

  it('still refuses a staged source whose baseline the index does not carry', () => {
    const root = checkoutAtTwoTakes();
    moveToOneTake(root);
    runGit(['add', RUST], root);

    expect(runInCheckout(root).status).toBe(1);
  });
});

/**
 * The shared count ratchet runs in its own process, as the ESM helper does not load under Jest.
 * The driver reads one JSON request from stdin and returns the helper's exit code.
 */
const COUNT_DRIVER = `import { fileCountRatchet } from ${JSON.stringify(
  path.join(REPO, 'scripts', 'lib', 'baselineRatchet.mjs')
)};
import { readFileSync } from 'node:fs';
const request = JSON.parse(readFileSync(0, 'utf8'));
process.exitCode = fileCountRatchet({
  counts: request.counts,
  baselineFile: request.baselineFile,
  label: 'fixture guard',
  header: ['A fixture above its baseline.', ''],
  writeCommand: 'npm run guard -- lint:fixture --write',
  write: request.write,
});
`;

function fileCountRun(args: {
  counts: Record<string, number>;
  baseline: Record<string, number>;
  write?: boolean;
}) {
  const root = treeWith({});
  const baselineFile = path.join(root, 'baseline.json');
  fs.writeFileSync(baselineFile, JSON.stringify(args.baseline));
  const driver = path.join(root, 'driver.mjs');
  fs.writeFileSync(driver, COUNT_DRIVER);
  try {
    const stdout = execFileSync('node', [driver], {
      input: JSON.stringify({
        counts: args.counts,
        baselineFile,
        write: args.write ?? false,
      }),
      encoding: 'utf8',
      env: gitFreeEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { status: 0, output: stdout, baselineFile };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { status: e.status, output: `${e.stdout}${e.stderr}`, baselineFile };
  }
}

describe('fileCountRatchet', () => {
  it('refuses a file above its baseline, names it with its count and the baseline', () => {
    const run = fileCountRun({ counts: { 'src/a.tsx': 3 }, baseline: { 'src/a.tsx': 2 } });

    expect(run.status).toBe(1);
    expect(run.output).toContain('A fixture above its baseline.');
    expect(run.output).toContain('src/a.tsx  3, baseline 2');
  });

  it('passes a tree on its baseline and says so', () => {
    const run = fileCountRun({ counts: { 'src/a.tsx': 2 }, baseline: { 'src/a.tsx': 2 } });

    expect(run.status).toBe(0);
    expect(run.output).toContain('fixture guard: 2 across 1 files, all at baseline.');
  });

  it('refuses a file below its baseline and names the write command', () => {
    const run = fileCountRun({ counts: { 'src/a.tsx': 1 }, baseline: { 'src/a.tsx': 2 } });

    expect(run.status).toBe(1);
    expect(run.output).toContain('src/a.tsx  1, baseline 2');
    expect(run.output).toContain('npm run guard -- lint:fixture --write');
  });

  it('reports a file the tree no longer holds as below its baseline', () => {
    const run = fileCountRun({ counts: {}, baseline: { 'src/gone.tsx': 1 } });

    expect(run.status).toBe(1);
    expect(run.output).toContain('src/gone.tsx  0, baseline 1');
  });

  it('writes the counts in path order and drops a file the tree no longer holds', () => {
    const run = fileCountRun({
      counts: { 'src/b.tsx': 2, 'src/a.tsx': 1 },
      baseline: { 'src/a.tsx': 4, 'src/gone.tsx': 1 },
      write: true,
    });

    expect(run.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(run.baselineFile, 'utf8'))).toEqual({
      'src/a.tsx': 1,
      'src/b.tsx': 2,
    });
    expect(Object.keys(JSON.parse(fs.readFileSync(run.baselineFile, 'utf8')))).toEqual([
      'src/a.tsx',
      'src/b.tsx',
    ]);
  });
});
