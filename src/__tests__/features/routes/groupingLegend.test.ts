import {
  groupingLayerPaint,
  groupingLegendRows,
  groupingPreviewLayers,
} from '@/features/routes/lib/groupingLegend';
import { brand, mapPalette } from '@/theme';

const palette = mapPalette('light');

describe('groupingLegendRows', () => {
  it('keys the merging layer with a label that carries no count', () => {
    const merging = groupingLegendRows(palette).find((r) => r.kind === 'merging');
    expect(merging?.labelKey).toBe('settings.groupingLegendMerging');
    expect(merging).not.toHaveProperty('count');
  });

  vaultIt('gives each drawn layer its own row in the colour and opacity it paints', () => {
    const rows = groupingLegendRows(palette);
    expect(rows.map((r) => r.kind)).toEqual(['largest', 'merging', 'other', 'dropped']);
    const other = rows.find((r) => r.kind === 'other');
    const dropped = rows.find((r) => r.kind === 'dropped');
    expect(other?.colour).toBe(brand.blue600);
    expect(other?.opacity).toBe(groupingLayerPaint(palette).other.opacity);
    expect(dropped?.colour).toBe(mapPalette('light').casing);
    expect(dropped?.labelKey).toBe('settings.groupingLegendDropped');
  });

  vaultIt('lists the selected area as a dashed box, after the route layers', () => {
    const rows = groupingLegendRows(palette, true);
    expect(rows.map((r) => r.kind)).toEqual(['largest', 'merging', 'other', 'dropped', 'area']);
    const area = rows[rows.length - 1];
    expect(area?.dashed).toBe(true);
    expect(area?.labelKey).toBe('settings.previewAreaLayer');
    expect(groupingLegendRows(palette).some((r) => r.kind === 'area')).toBe(false);
  });

  vaultIt(
    'draws the area outline beneath every route layer, dashed like the section preview',
    () => {
      const layers = groupingPreviewLayers(palette);
      expect(layers[0]?.id).toBe('preview-area-line');
      expect(layers[0]?.source).toBe('preview-area');
      expect(layers[0]?.paint?.['line-dasharray']).toBeDefined();
    }
  );
});
