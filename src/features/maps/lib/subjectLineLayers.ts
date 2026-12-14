import type { MapPalette } from '@/theme';
import type { MapLayerSpec } from '@/features/maps/lib/htmlBuilders';
import { SUBJECT_CASING_WIDTH, SUBJECT_LINE_WIDTH } from '@/features/maps/lib/mapLineWidths';

interface SubjectLineOptions {
  /** The layer ids are this followed by `-casing` and `-line`. */
  idPrefix: string;
  /** The source holding the line. */
  source: string;
  palette: MapPalette;
  /** Every width is drawn at this fraction, `MAP_3D_SCALE` over terrain. */
  scale?: number;
  /** The line is context under a selection: muted, and with no casing. */
  context?: boolean;
  /** A `line-gradient` expression, which takes the place of the line's colour. */
  gradient?: unknown[] | null | undefined;
  /** The line's colour, the palette's route colour (muted for context) when left out. */
  color?: string | undefined;
  /** The casing's colour, the palette's casing colour when left out. */
  casingColor?: string;
  /** Base widths before `scale`, the subject widths when left out. */
  lineWidth?: number;
  casingWidth?: number;
  /** Extra paint for the line, such as an opacity or a dash. */
  linePaint?: Record<string, unknown>;
}

const ROUND_LINE = { 'line-cap': 'round', 'line-join': 'round' } as const;

/**
 * The subject line of a detail map: a casing under a line, both with round
 * caps, so the activity, route and section maps draw it the same way.
 */
export function subjectLineLayers({
  idPrefix,
  source,
  palette,
  scale = 1,
  context = false,
  gradient,
  color,
  casingColor,
  lineWidth = SUBJECT_LINE_WIDTH,
  casingWidth = SUBJECT_CASING_WIDTH,
  linePaint = {},
}: SubjectLineOptions): MapLayerSpec[] {
  return [
    {
      id: `${idPrefix}-casing`,
      type: 'line',
      source,
      layout: { ...ROUND_LINE },
      paint: {
        'line-color': casingColor ?? palette.casing,
        'line-width': casingWidth * scale,
        'line-opacity': context ? 0 : 1,
      },
    },
    {
      id: `${idPrefix}-line`,
      type: 'line',
      source,
      layout: { ...ROUND_LINE },
      paint: {
        ...(gradient
          ? { 'line-gradient': gradient }
          : { 'line-color': color ?? (context ? palette.muted : palette.route) }),
        'line-width': lineWidth * scale,
        ...linePaint,
      },
    },
  ];
}
