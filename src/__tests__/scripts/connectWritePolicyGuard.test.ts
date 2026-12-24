/**
 * Scenario: a Connect component sends a method the write table marks `confirm`, and nothing in
 * that component asks the athlete first.
 *
 * Expected behaviour: the guard refuses a sender with no confirm dialog, accepts one that holds a
 * dialog or sits on the named allow list, and refuses an allow-list entry that no longer sends.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/check-connect-write-policy.mjs');
const roots: string[] = [];

const METHODS = JSON.stringify({
  methods: [
    { name: 'thing.wipe', write: true },
    { name: 'thing.rename', write: true },
  ],
});
const POLICY = `export const WRITE_POLICY: Record<string, WritePolicy> = {
  'thing.wipe': { safe: 'confirm', reason: 'nothing brings it back' },
  'thing.rename': { safe: 'undo', reason: 'renamed back' },
};
`;

// The guard's allow list names these files, and fails one that no longer names a confirm method.
const ALLOWED = [
  'detectionSettings.ts',
  'detectionLab.ts',
  'calendarLines.ts',
  'importFiles.ts',
  'StrengthImport.tsx',
  'upload.ts',
  'session.ts',
].map((name) => `web/connect/${name}`);
const ALLOWED_STUBS = Object.fromEntries(
  ALLOWED.map((file) => [file, `export const send = { method: 'thing.wipe' };`])
);

function run(files: Record<string, string>): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-write-policy-'));
  roots.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, env: gitFreeEnv() });
  const all = {
    'web/connect/methods.json': METHODS,
    'web/connect/routesEdits.ts': POLICY,
    ...ALLOWED_STUBS,
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  execFileSync('git', ['add', '-A'], { cwd: root, env: gitFreeEnv() });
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

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

it('refuses a component that sends a confirm method with no dialog', () => {
  const { status, output } = run({
    'web/connect/Pane.tsx': `export const Pane = () => <button onClick={() => send('thing.wipe', {})} />;`,
  });
  expect(status).toBe(1);
  expect(output).toContain('thing.wipe');
  expect(output).toContain('web/connect/Pane.tsx');
});

it('accepts a component that holds a confirm dialog', () => {
  const { status } = run({
    'web/connect/Pane.tsx': `export const Pane = () => <><ConfirmDialog /><b onClick={() => send('thing.wipe', {})} /></>;`,
  });
  expect(status).toBe(0);
});

it('accepts a send of an undo method with no dialog', () => {
  const { status } = run({
    'web/connect/Pane.tsx': `export const Pane = () => <b onClick={() => send('thing.rename', {})} />;`,
  });
  expect(status).toBe(0);
});

it('refuses an allow-list entry for a file that no longer sends a confirm method', () => {
  const { status, output } = run({
    'web/connect/detectionSettings.ts': `export const write = () => 1;`,
  });
  expect(status).toBe(1);
  expect(output).toContain('web/connect/detectionSettings.ts');
});

it('accepts a builder on the allow list', () => {
  const { status } = run({
    'web/connect/detectionSettings.ts': `export const write = () => ({ method: 'thing.wipe' });`,
  });
  expect(status).toBe(0);
});
