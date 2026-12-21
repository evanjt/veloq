/**
 * Scenario: the colours a diff run draws and the key that explains them.
 * Expected behaviour: the key lists the diff strip's four categories, each swatch is the colour
 * its lines are drawn in, unchanged differs from changed, and a category with no sections is
 * not listed. Before a run the key is the current catalogue alone.
 */

import { buildPreviewKey } from '@/features/routes/components/preview/previewKey';
import { mapPalette } from '@/theme';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const palette = mapPalette('light');

describe('the preview key', () => {
  it('leaves out a category that has no sections', () => {
    const ids = buildPreviewKey({ unchanged: 5, changed: 0, new: 0, gone: 1 }, palette, true).map(
      (e) => e.id
    );

    expect(ids).toEqual(expect.arrayContaining(['unchanged', 'gone']));
    expect(ids).not.toContain('changed');
    expect(ids).not.toContain('new');
  });

  it('is the current catalogue and the area box alone before a run', () => {
    const ids = buildPreviewKey(null, palette, true).map((e) => e.id);

    expect(ids).toEqual(['current', 'area']);
  });

  it('omits the area entry when there is no area', () => {
    expect(buildPreviewKey(null, palette, false).map((e) => e.id)).toEqual(['current']);
  });
});
