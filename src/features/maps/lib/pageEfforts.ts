import type { TFunction } from 'i18next';
import { formatDuration } from '@/shared/format/format';
import type { MapPopupEffort } from '../components/regional/MapPopup';

/** The two attempts a sheet previews under its head figures, as the page's own read names them. */
export interface MapPagePreview {
  best: { timeSeconds: number; activityName: string } | null;
  latest: { timeSeconds: number; activityName: string } | null;
}

/** The sheet's effort rows for a page preview, each test id led by the sheet's own. */
export function pageEfforts(
  testIdPrefix: string,
  preview: MapPagePreview,
  t: TFunction
): MapPopupEffort[] {
  const efforts: MapPopupEffort[] = [];
  for (const [kind, record, label] of [
    ['best', preview.best, t('sections.best')],
    ['latest', preview.latest, t('systemSurfaces.latestActivity')],
  ] as const) {
    if (!record) continue;
    efforts.push({
      testID: `${testIdPrefix}-${kind}`,
      label,
      value: `${formatDuration(record.timeSeconds)} · ${record.activityName}`,
    });
  }
  return efforts;
}
