/**
 * Scenario: the map key and the grouping legend are colour keys.
 * Expected behaviour: no label carries a count; the sheet holds the numbers.
 */

import { previewKeyLabelKey } from '@/features/routes/components/preview/previewKey';
import { groupingLegendRows } from '@/features/routes/lib/groupingLegend';
import { resolvedLocale } from '../../i18n/resolvedLocale';
import { mapPalette } from '@/theme';

const settings = resolvedLocale('en-GB').settings as unknown as Record<string, string>;

describe('count-free key labels', () => {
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
