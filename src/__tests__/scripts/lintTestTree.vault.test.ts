/**
 * Scenario: three rules over the whole test tree ran only when the vault did: a test that runs
 * git must not inherit a hook's git environment, an app suite names no tooling path, and the
 * engine binding is mocked through the shared stub. The first once left a merge holding a
 * fixture's two files in place of the repository's.
 *
 * Expected behaviour: the guard refuses each shape in a fixture tree, accepts the shape each
 * asks for, and holds the spawns that predate the rule at their ceiling.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-test-tree.mjs');
const roots: string[] = [];

const ONE_TEST = { 'src/__tests__/scripts/probe.test.ts': "it('a', () => {});\n" };

function run(
  rules: 'git' | 'style',
  files: Record<string, string>,
  ceilings: Record<string, number> = { gitEnvSpawns: 0 }
): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'test-tree-'));
  roots.push(root);
  const all = { 'config/suite-ceilings.json': JSON.stringify(ceilings), ...files };
  for (const [rel, text] of Object.entries(all)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  try {
    const output = execFileSync('node', [SCRIPT, '--rules', rules, '--root', root], {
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

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('git rules', () => {
  it('refuses a test that calls git without gitFreeEnv', () => {
    const { status, output } = run('git', {
      'src/__tests__/scripts/probe.test.ts': "execFileSync('git', ['add', '-A'], { cwd: dir });\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/scripts/probe.test.ts');
  });

  it('accepts a git call whose environment gitFreeEnv builds', () => {
    const { status } = run('git', {
      'src/__tests__/scripts/probe.test.ts':
        "execFileSync('git', ['add', '-A'], { cwd: dir, env: gitFreeEnv() });\n",
    });
    expect(status).toBe(0);
  });

  it('refuses a spawn in a git-using file once the count passes its ceiling', () => {
    const files = {
      'src/__tests__/scripts/probe.test.ts': [
        "import { gitFreeEnv } from '../__shared__/gitFixture';",
        "execFileSync('node', [SCRIPT], { cwd: dir });",
      ].join('\n'),
    };
    expect(run('git', files, { gitEnvSpawns: 0 }).status).toBe(1);
    expect(run('git', files, { gitEnvSpawns: 1 }).status).toBe(0);
  });

  it('refuses a spawn count under its ceiling, naming the number to lower it to', () => {
    const { status, output } = run('git', ONE_TEST, { gitEnvSpawns: 2 });
    expect(status).toBe(1);
    expect(output).toContain('Lower the ceiling to 0.');
  });

  it('refuses a ceilings file with no gitEnvSpawns, rather than a ceiling of zero', () => {
    const { status, output } = run('git', ONE_TEST, {});
    expect(status).toBe(1);
    expect(output).toContain('gitEnvSpawns');
  });

  it('accepts a spawn marked deliberate', () => {
    const { status } = run('git', {
      'src/__tests__/scripts/probe.test.ts': [
        "import { gitFreeEnv } from '../__shared__/gitFixture';",
        '// inherits-git-env: deliberate, the hostile environment is the subject',
        "execFileSync('node', [SCRIPT], { cwd: dir });",
      ].join('\n'),
    });
    expect(status).toBe(0);
  });

  it('reads nothing as a failure, not a pass', () => {
    expect(run('git', {}).status).toBe(1);
  });

  it('reads an environment built above the spawn from the inherited one as unsafe', () => {
    const { status } = run('git', {
      'src/__tests__/scripts/probe.test.ts': [
        "import { gitFreeEnv } from '../__shared__/gitFixture';",
        'const clean = { ...process.env };',
        "execFileSync('bash', [GUARD], { cwd: root, env: { ...clean, ...env } });",
      ].join('\n'),
    });
    expect(status).toBe(1);
  });

  it('accepts a spawn whose environment gitFreeEnv builds at the call', () => {
    const { status } = run('git', {
      'src/__tests__/scripts/probe.test.ts': [
        "import { gitFreeEnv } from '../__shared__/gitFixture';",
        "execFileSync('bash', [GUARD], { cwd: root, env: { ...gitFreeEnv(inherited) } });",
      ].join('\n'),
    });
    expect(status).toBe(0);
  });

  it('does not read a RegExp exec as a spawn', () => {
    const { status } = run('git', {
      'src/__tests__/scripts/probe.test.ts': [
        "import { gitFreeEnv } from '../__shared__/gitFixture';",
        'const name = /^var\\((--[\\w-]+)\\)$/.exec(reference)?.[1];',
      ].join('\n'),
    });
    expect(status).toBe(0);
  });

  it('does not count a spawn written inside a string fixture', () => {
    const { status } = run(
      'git',
      {
        'src/__tests__/scripts/probe.test.ts': [
          "import { gitFreeEnv } from '../__shared__/gitFixture';",
          'const shape = "execFileSync(\'node\', [SCRIPT], { cwd: dir });";',
        ].join('\n'),
      },
      { gitEnvSpawns: 0 }
    );
    expect(status).toBe(0);
  });

  it('does not refuse a git call written inside a string fixture', () => {
    const { status } = run('git', {
      'src/__tests__/scripts/probe.test.ts':
        "const shape = \"execFileSync('git', ['add', '-A'], { cwd: dir });\";\n",
    });
    expect(status).toBe(0);
  });

  it('still counts a spawn that follows a closed string on the same line', () => {
    const { status } = run(
      'git',
      {
        'src/__tests__/scripts/probe.test.ts': [
          "import { gitFreeEnv } from '../__shared__/gitFixture';",
          "const label = 'node'; execFileSync('node', [SCRIPT], { cwd: dir });",
        ].join('\n'),
      },
      { gitEnvSpawns: 0 }
    );
    expect(status).toBe(1);
  });
});

describe('style rules', () => {
  it('refuses an app suite that requires a path under config/', () => {
    const { status, output } = run('style', {
      'src/__tests__/lib/probe.test.ts': "const x = require('../../../config/x');\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/lib/probe.test.ts');
  });

  it('accepts the same path in a tooling directory, a vault suite and a contract', () => {
    const body = "const x = require('../../../config/x');\n";
    const { status } = run('style', {
      'src/__tests__/scripts/probe.test.ts': body,
      'src/__tests__/lib/probe.vault.test.ts': body,
      'src/__tests__/contracts/probe.test.ts': body,
    });
    expect(status).toBe(0);
  });

  it('refuses a mock of the engine binding with its own object', () => {
    const { status, output } = run('style', {
      'src/__tests__/lib/probe.test.ts': "jest.mock('veloqrs', () => ({ sync: {} }));\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('veloqrsStub');
  });

  it('accepts a mock built from the shared stub', () => {
    const { status } = run('style', {
      'src/__tests__/lib/probe.test.ts':
        "jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));\n",
    });
    expect(status).toBe(0);
  });

  it('refuses a test that writes a fixture under src/', () => {
    const { status, output } = run('style', {
      'src/__tests__/lib/probe.test.ts': "writeFileSync(join(ROOT, 'src/fixture.ts'), 'x');\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('under src/');
  });

  it('accepts a read of a tracked file under src/', () => {
    const { status } = run('style', {
      'src/__tests__/lib/probe.test.ts': "readFileSync(join(ROOT, 'src/theme/colors.ts'));\n",
    });
    expect(status).toBe(0);
  });

  it('reads the whole factory, so a stub named after a long preamble still counts', () => {
    const { status } = run('style', {
      'src/__tests__/lib/probe.test.ts': [
        "jest.mock('veloqrs', () => {",
        `  const note = '${'x'.repeat(150)}';`,
        "  return require('../__shared__/veloqrsStub').withOverrides({});",
        '});',
      ].join('\n'),
    });
    expect(status).toBe(0);
  });

  it('ends the factory at its own call, past an apostrophe in a comment', () => {
    const { status } = run('style', {
      'src/__tests__/lib/probe.test.ts': [
        "jest.mock('veloqrs', () => {",
        "  // the stub isn't reached here",
        '  return { basemapStore: () => null };',
        '});',
        "const later = require('../__shared__/veloqrsStub');",
      ].join('\n'),
    });
    expect(status).toBe(1);
  });

  it('refuses a runGuard that spawns node itself, naming the file and line', () => {
    const { status, output } = run('style', {
      'src/__tests__/scripts/probe.test.ts': [
        "import { execFileSync } from 'node:child_process';",
        'function runGuard(root: string) {',
        "  return execFileSync('node', [SCRIPT, '--root', root], { encoding: 'utf8' });",
        '}',
        '',
      ].join('\n'),
    });
    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/scripts/probe.test.ts:3');
    expect(output).toContain('runScript');
  });

  it('refuses a runGuard that spawns node with spawnSync', () => {
    const { status, output } = run('style', {
      'src/__tests__/scripts/probe.test.ts':
        "function runGuard(root: string) { return spawnSync('node', [SCRIPT, root]); }\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/scripts/probe.test.ts:1');
  });

  it('refuses a runGuard that spawns a shell or the running node binary', () => {
    for (const spawn of [
      "execFileSync('sh', [SCRIPT, root])",
      'spawnSync(process.execPath, [SCRIPT, root])',
    ]) {
      const { status, output } = run('style', {
        'src/__tests__/scripts/probe.test.ts': `function runGuard(root: string) { return ${spawn}; }\n`,
      });
      expect(status).toBe(1);
      expect(output).toContain('src/__tests__/scripts/probe.test.ts:1');
    }
  });

  it('accepts a runGuard that delegates to runScript, and a spawn outside a runGuard', () => {
    const { status } = run('style', {
      'src/__tests__/scripts/probe.test.ts': [
        "import { runScript } from '../__shared__/scriptFixture';",
        'function runGuard(root: string) {',
        "  return runScript(SCRIPT, ['--root', root]);",
        '}',
        "const shared = execFileSync('node', [SCRIPT]);",
        '',
      ].join('\n'),
    });
    expect(status).toBe(0);
  });
});
