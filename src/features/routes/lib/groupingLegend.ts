import { opacity, type MapPalette } from '@/theme';
import type { MapLayerSpec } from '@/features/maps';
import { previewAreaLayerSpec } from './previewAreaOutline';

type GroupingLayerKind = 'largest' | 'merging' | 'other' | 'dropped';

type GroupingLayerPaint = Record<
  GroupingLayerKind,
  { colour: string; opacity: number; width: number }
>;

/** How a preview layer draws, shared by the map's line layers and the legend swatches. */
export function groupingLayerPaint({ layer, casing }: MapPalette): GroupingLayerPaint {
  return {
    dropped: { colour: casing, opacity: opacity.disabled, width: 1.5 },
    other: { colour: layer.proposed, opacity: opacity.dim, width: 2 },
    merging: { colour: layer.merging, opacity: opacity.pressed, width: 3 },
    largest: { colour: layer.proposed, opacity: 1, width: 4 },
  };
}

type LegendLabelKey =
  | 'settings.groupingLegendMostRidden'
  | 'settings.groupingLegendMerging'
  | 'settings.groupingLegendOther'
  | 'settings.groupingLegendDropped'
  | 'settings.previewAreaLayer';

interface GroupingLegendRow {
  kind: GroupingLayerKind | 'area';
  colour: string;
  opacity: number;
  labelKey: LegendLabelKey;
  /** The row keys a dashed box rather than a route line. */
  dashed?: boolean;
}

/**
 * One row per drawn layer, labelled by colour alone: the sheet holds the counts. The
 * area's box is listed last, while one is drawn.
 */
export function groupingLegendRows(palette: MapPalette, hasArea = false): GroupingLegendRow[] {
  const paint = groupingLayerPaint(palette);
  const row = (kind: GroupingLayerKind, labelKey: LegendLabelKey): GroupingLegendRow => ({
    kind,
    colour: paint[kind].colour,
    opacity: paint[kind].opacity,
    labelKey,
  });
  return [
    row('largest', 'settings.groupingLegendMostRidden'),
    row('merging', 'settings.groupingLegendMerging'),
    row('other', 'settings.groupingLegendOther'),
    row('dropped', 'settings.groupingLegendDropped'),
    ...(hasArea
      ? [
          {
            kind: 'area' as const,
            colour: palette.casing,
            opacity: paint.largest.opacity,
            labelKey: 'settings.previewAreaLayer' as const,
            dashed: true,
          },
        ]
      : []),
  ];
}

/** The preview map's layers, bottom to top: the area's box, dropped, other, merging, then the largest group. */
export function groupingPreviewLayers(palette: MapPalette): MapLayerSpec[] {
  const paint = groupingLayerPaint(palette);
  const roundLine = { 'line-cap': 'round', 'line-join': 'round' };
  return [
    previewAreaLayerSpec(palette),
    {
      id: 'grouping-dropped-line',
      type: 'line',
      source: 'grouping-dropped',
      layout: roundLine,
      paint: {
        'line-color': paint.dropped.colour,
        'line-opacity': paint.dropped.opacity,
        'line-width': paint.dropped.width,
        'line-dasharray': [3, 3],
      },
    },
    {
      id: 'grouping-other-line',
      type: 'line',
      source: 'grouping-other',
      layout: roundLine,
      paint: {
        'line-color': paint.other.colour,
        'line-opacity': paint.other.opacity,
        'line-width': paint.other.width,
      },
    },
    {
      id: 'grouping-merging-line',
      type: 'line',
      source: 'grouping-merging',
      layout: roundLine,
      paint: {
        'line-color': paint.merging.colour,
        'line-opacity': paint.merging.opacity,
        'line-width': paint.merging.width,
      },
    },
    {
      id: 'grouping-largest-line',
      type: 'line',
      source: 'grouping-largest',
      layout: roundLine,
      paint: {
        'line-color': paint.largest.colour,
        'line-opacity': paint.largest.opacity,
        'line-width': paint.largest.width,
      },
    },
  ];
}
