/**
 * Scenario: two test files of one unit are merged into one. One mocks a module without a member;
 * the other imports a module that reads that member as it loads. A third pair carries snapshots.
 *
 * Expected behaviour: an isolated block loads its own imports under its own mocks, so every block
 * passes alone, together and in either order. A snapshot is compared by the merged run, not
 * written. A merged file that does not load fails the verification instead of reading as no tests.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(__dirname, '../../..');
const MERGE = join(REPO, 'measure/test-suite-census/mergeUnit.mjs');
const JEST = join(REPO, 'node_modules/jest/bin/jest.js');

let dir: string;

const write = (name: string, text: string) => {
  mkdirSync(join(dir, name, '..'), { recursive: true });
  writeFileSync(join(dir, name), text);
};

const run = (command: string, args: string[], env: Record<string, string> = {}) => {
  const result = spawnSync(command, args, {
    cwd: REPO,
    encoding: 'utf8',
    env: { ...process.env, ...env, FORCE_COLOR: '0', NO_COLOR: '1' },
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
};

const merge = (out: string, inputs: string[], flags: string[] = []) =>
  run('node', [
    MERGE,
    '--jest-config',
    join(dir, 'jest.config.js'),
    ...flags,
    join(dir, out),
    ...inputs.map((f) => join(dir, f)),
  ]);

const jest = (file: string, extra: string[] = []) =>
  run('node', [
    JEST,
    '--config',
    join(dir, 'jest.config.js'),
    '--ci',
    '--runTestsByPath',
    join(dir, file),
    ...extra,
  ]);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'veloq-merge-unit-'));
  // The app project, collecting the fixtures in place of the repository's tests.
  write(
    'jest.config.js',
    `const app = require(${JSON.stringify(join(REPO, 'config/jest.config.js'))}).projects[0];
module.exports = {
  ...app,
  displayName: 'fixtures',
  roots: [${JSON.stringify(dir)}],
  testMatch: [${JSON.stringify(`${dir}/**/*.test.ts`)}],
  testPathIgnorePatterns: [],
  silent: true,
};
`
  );
  write('dep.ts', `export const Maker = { make: () => 'made' };\nexport const other = 0;\n`);
  write('consumer.ts', `import { Maker } from './dep';\n\nexport const built = Maker.make();\n`);
  write(
    'withoutMaker.test.ts',
    `import { other } from './dep';

jest.mock('./dep', () => ({ other: 1 }));

describe('stand-in without Maker', () => {
  it('sees the stand-in', () => {
    expect(other).toBe(1);
    expect((require('./dep') as { Maker?: unknown }).Maker).toBeUndefined();
  });
});
`
  );
  write(
    'readsMaker.test.ts',
    `import { built } from './consumer';

describe('reads Maker as it loads', () => {
  it('built with the real module', () => {
    expect(built).toBe('made');
  });
});
`
  );
  write(
    'first.test.ts',
    `it('renders the first', () => {
  expect({ first: 1 }).toMatchSnapshot();
});
`
  );
  write(
    'second.test.ts',
    `describe('group', () => {
  it('renders the second', () => {
    expect({ second: 2 }).toMatchSnapshot();
  });
});
`
  );
  write(
    '__snapshots__/first.test.ts.snap',
    `// Jest Snapshot v1, https://jestjs.io/docs/snapshot-testing

exports[\`renders the first 1\`] = \`
{
  "first": 1,
}
\`;
`
  );
  write(
    '__snapshots__/second.test.ts.snap',
    `// Jest Snapshot v1, https://jestjs.io/docs/snapshot-testing

exports[\`group renders the second 1\`] = \`
{
  "second": 2,
}
\`;
`
  );
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('mergeUnit.mjs isolated blocks', () => {
  it('fails to load when the import reads a member another block mocked away, and --verify says so', () => {
    const result = merge(
      'plain.test.ts',
      ['withoutMaker.test.ts', 'readsMaker.test.ts'],
      ['--verify']
    );

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/Test suite failed to run|Tests: +0 total/);
    expect(result.output).toMatch(/verify/);
  });

  it.each([
    ['withoutMaker first', ['withoutMaker.test.ts', 'readsMaker.test.ts']],
    ['readsMaker first', ['readsMaker.test.ts', 'withoutMaker.test.ts']],
  ])('passes with the vault on and off when isolated, %s', (name, inputs) => {
    const out = `isolated-${name.replace(/\W+/g, '-')}.test.ts`;
    const result = merge(out, inputs, ['--isolate', '--verify']);

    expect(result.output).not.toMatch(/refused/);
    expect(result.status).toBe(0);
    const text = readFileSync(join(dir, out), 'utf8');
    expect(text).toContain('jest.resetModules()');
    expect(text).not.toMatch(/^import \{ built \}/m);
  });

  it('runs each isolated block alone', () => {
    merge('alone.test.ts', ['withoutMaker.test.ts', 'readsMaker.test.ts'], ['--isolate']);

    for (const name of ['stand-in without Maker', 'reads Maker as it loads']) {
      const result = jest('alone.test.ts', ['-t', name]);
      expect(result.output).toMatch(/Tests:.*1 passed/);
      expect(result.status).toBe(0);
    }
  });
});

describe('mergeUnit.mjs snapshots', () => {
  it('compares the inputs snapshots under the merged describe path', () => {
    const result = merge('snapshots.test.ts', ['first.test.ts', 'second.test.ts'], ['--verify']);

    expect(result.output).not.toMatch(/written|obsolete/);
    expect(result.status).toBe(0);
    const snap = readFileSync(join(dir, '__snapshots__/snapshots.test.ts.snap'), 'utf8');
    expect(snap).toContain('exports[`first renders the first 1`]');
    expect(snap).toContain('exports[`group renders the second 1`]');
  });
});
