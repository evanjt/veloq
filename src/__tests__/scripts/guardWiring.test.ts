/**
 * Scenario: a guard script is written and never called, so the rule it states holds nothing.
 * Expected behaviour: a script named only in a comment, or by nothing, is refused; one a workflow,
 * an npm script or the guard runner names is accepted.
 */
import { resolve } from 'node:path';

import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const GUARD = resolve(__dirname, '../../../scripts/check-guard-wiring.mjs');

afterAll(removeTrees);

function run(files: Record<string, string>) {
  const root = writeTree(
    { 'package.json': '{"scripts":{}}', 'scripts/run-guards.mjs': '', ...files },
    { prefix: 'guard-wiring-' }
  );
  return runScript(GUARD, ['--root', root]);
}

describe('check-guard-wiring', () => {
  it('refuses a script nothing runs and one named only in a comment', () => {
    const result = run({
      'scripts/check-orphan.mjs': '',
      'scripts/check-commented.mjs': '',
      '.github/workflows/w.yml': '# node scripts/check-commented.mjs\non: push\n',
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('scripts/check-orphan.mjs');
    expect(result.output).toContain('scripts/check-commented.mjs');
  });

  it('accepts a script a workflow or an npm script runs', () => {
    const result = run({
      'scripts/check-a.mjs': '',
      'scripts/check-b.sh': '',
      '.github/workflows/w.yml': 'steps:\n  - run: node scripts/check-a.mjs\n',
      'package.json': '{"scripts":{"check:b":"scripts/check-b.sh"}}',
    });
    expect(result.output).toContain('every lint and check script has a caller');
    expect(result.status).toBe(0);
  });
});
