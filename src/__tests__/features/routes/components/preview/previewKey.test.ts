/**
 * Scenario: the colours a diff run draws and the key that explains them.
 * Expected behaviour: the key lists the diff strip's four categories, each swatch is the colour
 * its lines are drawn in, unchanged differs from changed, and a category with no sections is
 * not listed. Before a run the key is the current catalogue alone.
 */

import { buildPreviewLayers } from '@/features/routes/components/preview/previewMapLayerSpecs';
import {
  buildPreviewKey,
  previewKeyLabelKey,
} from '@/features/routes/components/preview/previewKey';
import { groupingLegendRows } from '@/features/routes/lib/groupingLegend';
import { mapPalette } from '@/theme';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const palette = mapPalette('light');
const FULL = { unchanged: 20, changed: 4, new: 2, gone: 3 };

function proposedColourFor(status: string): string {
  const colour = buildPreviewLayers(palette, false, true).find((l) => l.id === 'proposed-line')
    ?.paint?.['line-color'] as unknown[];
  // ['match', ['get', 'status'], a, colourA, b, colourB, fallback]
  const at = colour.indexOf(status);
  return (at === -1 ? colour[colour.length - 1] : colour[at + 1]) as string;
}

describe('the preview key', () => {
  vaultIt(
    'lists all four categories after a run, each in the colour its lines are drawn in',
    () => {
      const key = buildPreviewKey(FULL, palette, true);

      for (const status of ['unchanged', 'changed', 'new'] as const) {
        expect(key.find((e) => e.id === status)?.swatch).toBe(proposedColourFor(status));
      }
      expect(key.find((e) => e.id === 'gone')?.swatch).toBe(
        buildPreviewLayers(palette, false, true).find((l) => l.id === 'gone-line')?.paint?.[
          'line-color'
        ]
      );
    }
  );

  vaultIt('draws unchanged sections apart from changed ones', () => {
    expect(proposedColourFor('unchanged')).not.toBe(proposedColourFor('changed'));
  });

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

  vaultIt('draws the area entry as a dashed outline', () => {
    expect(buildPreviewKey(null, palette, true).find((e) => e.id === 'area')?.dashed).toBe(true);
  });
});

describe('the current catalogue before a run', () => {
  vaultIt('takes each section its own palette colour rather than one grey', () => {
    const colour = buildPreviewLayers(palette, false, false).find((l) => l.id === 'current-line')
      ?.paint?.['line-color'] as unknown[];
    // ['case', ['has', 'colorIndex'], ['match', ['get', 'colorIndex'], 0, colourA, ..., fallback], grey]
    const slotColour = (colorIndex: number): string => {
      const match = colour[2] as unknown[];
      const at = match.indexOf(colorIndex, 2);
      return (at === -1 ? match[match.length - 1] : match[at + 1]) as string;
    };
    const slots = palette.layer.sections.map((_, i) => slotColour(i));

    expect(slots).toEqual([...palette.layer.sections]);
    expect(new Set(slots).size).toBe(palette.layer.sections.length);
    expect(colour[3]).toBe(palette.layer.current);
  });
});

const settings = resolvedLocale('en-GB').settings as unknown as Record<string, string>;

vaultDescribe('count-free key labels', () => {
  it.each(['current', 'area', 'unchanged', 'changed', 'new', 'gone'] as const)(
    'the map key label for %s has no count',
    (id) => {
      const label = settings[previewKeyLabelKey(id).replace('settings.', '')];
      expect(label).toBeTruthy();
      expect(label).not.toContain('{{');
    }
  );

  it('no grouping legend label has a count', () => {
    const palette = mapPalette('light');
    for (const row of groupingLegendRows(palette, true)) {
      const label = settings[row.labelKey.replace('settings.', '')];
      expect(label).toBeTruthy();
      expect(label).not.toContain('{{');
    }
  });
});
