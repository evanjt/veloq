// The GPX and FIT items of one activity's Export menu. Each format is listed when the activity holds
// something to write; one the phone cannot write is disabled with the reason beside it, as
// `activityExportsOn` decides. An activity with neither a track nor samples lists nothing.

import type { TFunction } from 'i18next';

import {
  activityExportsOn,
  EXPORT_REASON_KEYS,
  exportActivityFile,
  fitSourceLine,
  type ActivityFormat,
} from './activityFiles';
import type { QueryClient } from './query';
import type { FfiSourceKind, FitSource } from './schema';
import type { MenuItem } from './ui';
import type { useSingleExport } from './useSingleExport';

const FORMATS = ['gpx', 'fit'] as const satisfies readonly ActivityFormat[];

const LABELS = {
  gpx: 'connectPage.export.gpxTrack',
  fit: 'connectPage.export.fitActivity',
} as const;

export function activityExportItems(props: {
  t: TFunction;
  queries: QueryClient | undefined;
  id: string;
  /** What the engine holds for the activity; unknown while it is read, when only the phone's methods decide. */
  facts:
    | {
        hasGpsTrack: boolean;
        hasSamples: boolean;
        trackWithoutTimes?: boolean;
        fitSource?: FitSource | null;
        fitKeptFrom?: FfiSourceKind | null;
      }
    | undefined;
  run: ReturnType<typeof useSingleExport>['run'];
}): MenuItem[] {
  const { t, queries } = props;
  if (!queries) return [];
  const facts = props.facts ?? { hasGpsTrack: true, hasSamples: true };
  if (!facts.hasGpsTrack && !facts.hasSamples) return [];
  const exports = activityExportsOn(queries, facts);
  return FORMATS.map((format) => {
    const offer = exports[format];
    const source = format === 'fit' && offer.available ? facts.fitSource : null;
    return {
      id: `export-${format}`,
      label: t(LABELS[format]),
      onSelect: () =>
        void props.run(format, () => exportActivityFile(queries, format, props.id), true),
      ...(source ? { note: fitSourceLine(source, facts.fitKeptFrom, t) } : {}),
      ...(offer.available ? {} : { disabled: true, hint: t(EXPORT_REASON_KEYS[offer.reason]) }),
    };
  });
}
