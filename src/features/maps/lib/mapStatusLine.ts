import type { TFunction } from 'i18next';

export interface MapStatusInput {
  /** Every activity in the library for the period, mapped or not */
  totalCount: number;
  /** The activities drawn on the map */
  mapped: number;
  /** Activities the map does not draw, by cause */
  unmapped: { withoutGps: number; downloading: number };
  /** The synced span, formatted for display; empty when nothing is synced */
  dateRange: string;
}

export interface MapStatusLine {
  /** The count line the sheet shows at rest: the library first, then the drawn subset */
  line: string;
  /** Each cause that holds an activity, then the range, shown on a tap */
  detail: string[];
  /** The whole sentence, the line and every detail part, for a screen reader */
  sentence: string;
}

const SEPARATOR = ' · ';

/**
 * The map sheet's status for the library window: the count line, and the
 * causes behind a tap. Each cause appears only when it holds an activity.
 */
export function mapStatusLine(input: MapStatusInput, t: TFunction): MapStatusLine {
  const { totalCount, mapped, unmapped, dateRange } = input;
  const line = t('mapScreen.activitySummary', {
    count: totalCount,
    mapped,
    defaultValue: '{{count}} activities · {{mapped}} on the map',
  }) as string;
  const detail = [
    unmapped.withoutGps > 0 &&
      (t('mapScreen.unmappedWithoutGps', {
        count: unmapped.withoutGps,
        defaultValue: '{{count}} without GPS',
      }) as string),
    unmapped.downloading > 0 &&
      (t('mapScreen.unmappedDownloading', {
        count: unmapped.downloading,
        defaultValue: '{{count}} downloading',
      }) as string),
    dateRange,
  ].filter((part): part is string => typeof part === 'string' && part.length > 0);
  return { line, detail, sentence: [line, ...detail].join(SEPARATOR) };
}
