import { ROUTES, blocksRun } from '../../../scripts/connect-screenshots';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const ROOT = join(__dirname, '../../..');

/**
 * Scenario: the screenshot run reads each page's accessibility report.
 *
 * Expected behaviour: a serious or critical violation fails the run, and so do a repeated
 * landmark name and a blank table header, which axe rates moderate and minor. Other lesser
 * violations pass.
 */

describe('which violations fail the screenshot run', () => {
  it.each([
    ['button-name', 'critical', true],
    ['color-contrast', 'serious', true],
    ['landmark-unique', 'moderate', true],
    ['empty-table-header', 'minor', true],
    ['region', 'moderate', false],
    ['heading-order', 'minor', false],
    ['region', null, false],
  ])('%s at %s blocks: %s', (id, impact, blocks) => {
    expect(blocksRun({ id, impact })).toBe(blocks);
  });
});

describe('connectToolsLoad', () => {
  /**
   * Scenario: the screenshot tool and the mock-up tool run under tsx, outside
   * Jest, and load the demo library the browser harness serves. A module that
   * library imports and that reaches React Native cannot be transformed there.
   *
   * Expected behaviour: both tools load under tsx and exit cleanly.
   */

  it('loads the screenshot and mock-up tools under tsx', () => {
    const run = spawnSync(
      join(ROOT, 'node_modules/.bin/tsx'),
      ['-e', "require('./scripts/connect-screenshots'); require('./scripts/connect-mockups')"],
      { cwd: ROOT, encoding: 'utf8' }
    );
    const failure = run.stderr.split('\n').find((line) => /Error/.test(line)) ?? '';
    expect({ status: run.status, failure }).toEqual({ status: 0, failure: '' });
  }, 60_000);
});

describe('the activity edit capture', () => {
  /**
   * Scenario: the activity page's edit panel opens from the route's `edit=1` query.
   *
   * Expected behaviour: a capture named for it loads that route and is ready only once the panel
   * is drawn.
   */

  it('opens the edit panel and waits for it', () => {
    const capture = ROUTES['activity-edit'];
    expect(capture?.hash).toMatch(/^#\/activity\/[^?]+\?edit=1$/);
    expect(capture?.ready).toContain('#activity-edit');
  });
});
