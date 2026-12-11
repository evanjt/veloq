/**
 * Scenario: a worker in a fresh checkout runs the test-suite classifier with --help to learn its arguments.
 * Expected behaviour: a usage line on stdout and exit 0, without the census the script prints by default.
 */

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const REPO = join(__dirname, '../../..');
const CLASSIFY = join(REPO, 'measure/test-suite-census/classify.mjs');

describe.each(['--help', '-h'])('measure/test-suite-census/classify.mjs %s', (flag) => {
  it('prints a usage line and exits 0 instead of the census', () => {
    const result = spawnSync('node', [CLASSIFY, flag], {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/^Usage: node measure\/test-suite-census\/classify\.mjs/);
    expect(result.stdout).not.toMatch(/^\[/);
  });
});
