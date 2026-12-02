/**
 * Scenario: the formatter wraps a long write-policy entry over several lines.
 *
 * Expected behaviour: the guard reads a wrapped entry as listed, and still fails
 * a write method with no entry at all.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(__dirname, '../../../scripts/check-connect-write-policy.mjs');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function runGuard(table: string): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'write-policy-'));
  roots.push(root);
  mkdirSync(join(root, 'web/connect'), { recursive: true });
  writeFileSync(
    join(root, 'web/connect/methods.json'),
    JSON.stringify([
      { name: 'orchard.rename', write: true },
      { name: 'orchard.uproot', write: true },
      { name: 'orchard.read' },
    ])
  );
  writeFileSync(join(root, 'web/connect/routesEdits.ts'), table);
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('check-connect-write-policy', () => {
  it('reads an entry the formatter wrapped over several lines', () => {
    const result = runGuard(
      [
        'export const WRITE_POLICY: Record<string, WritePolicy> = {',
        "  'orchard.rename': { safe: 'undo', reason: 'renamed back to the old name' },",
        "  'orchard.uproot': {",
        "    safe: 'confirm',",
        '    reason:',
        "      'the trees are gone for good, so the dialog names the orchard',",
        '  },',
        '};',
        '',
      ].join('\n')
    );
    expect(result.status).toBe(0);
  });

  it('fails a write method with no entry', () => {
    const result = runGuard(
      [
        'export const WRITE_POLICY: Record<string, WritePolicy> = {',
        "  'orchard.rename': { safe: 'undo', reason: 'renamed back to the old name' },",
        '};',
        '',
      ].join('\n')
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain('orchard.uproot has no entry in WRITE_POLICY');
  });
});
