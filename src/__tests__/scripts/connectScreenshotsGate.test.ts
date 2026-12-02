/**
 * Scenario: the screenshot run reads each page's accessibility report.
 *
 * Expected behaviour: a serious or critical violation fails the run, and so do a repeated
 * landmark name and a blank table header, which axe rates moderate and minor. Other lesser
 * violations pass.
 */

import { blocksRun } from '../../../scripts/connect-screenshots';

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
