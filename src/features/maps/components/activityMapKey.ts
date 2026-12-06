/**
 * The rows of the activity map's key, read from the same input that builds its
 * layers, so every colour the map draws is named beside it.
 *
 * Some colours need no row of their own. The activity's own line is the
 * subject of the page. The casing, the edge, the badge ink and the location ring
 * outline or letter a mark that is already named. A section's hue is its own,
 * named by its numbered badge and the list disc, so no row repeats it. The endpoint discs carry their own
 * glyphs, the location dot is the athlete's position, the scrub point follows
 * the chart's cursor, and section creation draws under its own instructions.
 */
import type { MapPalette } from '@/theme';
import type { DivergingKind } from '../lib/divergingStep';

export interface ActivityKeyInput {
  palette: MapPalette;
  overlayHasData: boolean;
  /** What the overlay line is: the matched route, or the range of an interval a row picked. */
  overlayKind?: 'route' | 'interval' | undefined;
  gradientActive: boolean;
  hasSectionOverlays: boolean;
  /** A personal record is among the section portions or markers drawn. */
  hasRecord: boolean;
  highlightedSectionId?: string | null | undefined;
}

export type ActivityKeyRow =
  | { kind: 'diverging'; id: 'grade'; diverging: DivergingKind; colours: readonly string[] }
  | {
      kind: 'line';
      id: 'matched-route' | 'interval' | 'activity' | 'selected-section' | 'record';
      colour: string;
      /** The casing the map draws under the line, which the swatch repeats beneath its colour. */
      edge?: string | undefined;
      labelKey:
        | 'activityDetail.lineKeyRoute'
        | 'activityDetail.tabs.intervals'
        | 'activityDetail.lineKeyActivity'
        | 'maps.keySelectedSection'
        | 'sections.legendRecord';
    };

/** Layers whose marks name themselves, by the id prefix the layer builder gives them. */
export const UNKEYED_LAYER_PREFIXES = [
  'endpoint',
  'highlight-',
  'user-location',
  'section-creation-',
  'section-marker-label',
] as const;

/** Colours that outline or letter a mark rather than meaning anything of their own. */
export function unkeyedColours(palette: MapPalette): string[] {
  return [
    palette.route,
    palette.casing,
    palette.edge,
    ...palette.layer.sections,
    ...palette.layer.sectionInk,
    palette.badgeInk,
    palette.locationRing,
    palette.layer.boundaryCasing,
  ];
}

export function activityKeyRows(input: ActivityKeyInput): ActivityKeyRow[] {
  const { palette, overlayHasData, gradientActive, hasSectionOverlays, hasRecord } = input;
  const highlighted = !!input.highlightedSectionId;
  const rows: ActivityKeyRow[] = [];
  if (gradientActive) {
    rows.push({
      kind: 'diverging',
      id: 'grade',
      diverging: 'grade',
      colours: Object.values(palette.div),
    });
  }
  if (highlighted) {
    // The highlighted portion stands out in ink and the rest of the track,
    // matched route included, drops to the muted colour. The key sits on the
    // app's card rather than the base, so the swatch carries the casing the map
    // draws under the highlighted portion.
    rows.push({
      kind: 'line',
      id: 'selected-section',
      colour: palette.ink,
      edge: palette.edge,
      labelKey: 'maps.keySelectedSection',
    });
    rows.push({
      kind: 'line',
      id: 'activity',
      colour: palette.muted,
      labelKey: 'activityDetail.lineKeyActivity',
    });
  } else if (overlayHasData) {
    rows.push(
      input.overlayKind === 'interval'
        ? {
            kind: 'line',
            id: 'interval',
            colour: palette.muted,
            labelKey: 'activityDetail.tabs.intervals',
          }
        : {
            kind: 'line',
            id: 'matched-route',
            colour: palette.muted,
            labelKey: 'activityDetail.lineKeyRoute',
          }
    );
  }
  if (hasSectionOverlays && hasRecord) {
    rows.push({
      kind: 'line',
      id: 'record',
      colour: palette.record,
      labelKey: 'sections.legendRecord',
    });
  }
  return rows;
}

/** Every colour the rows name. */
export function keyedColours(rows: readonly ActivityKeyRow[]): Set<string> {
  return new Set(rows.flatMap((row) => (row.kind === 'diverging' ? row.colours : [row.colour])));
}
