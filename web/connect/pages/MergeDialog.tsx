// The confirmation a merge is asked for: the section kept, the candidate that
// leaves, the rides the engine says the merge takes out and the laps it
// re-measures. Both the section page and the routes page open it, so the wording
// and the list come from one place.

import { useTranslation } from 'react-i18next';

import { epochDayKeyUtc } from '@/shared/format/format';

import { km } from '../format';
import { Button, Dialog } from '../ui';
import type { Methods } from '../schema';

const NO_NAME = 'connectPage.routes.unnamedSection';

/** The candidate a merge is asked about, with the engine's preview of it once read. */
export type MergePending = {
  candidate: { sectionId: string; name: string | null };
  dropped: Methods['section.mergePreview']['result']['dropped'];
  laps: number;
};

export function MergeDialog({
  kept,
  pending,
  onCancel,
  onConfirm,
}: {
  kept: { name: string | null; distanceMeters: number; visitCount: number };
  pending: MergePending | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={pending !== null}
      title={t('connectPage.sections.mergeTitle', {
        name: pending?.candidate.name ?? t(NO_NAME),
      })}
      description={t('connectPage.sections.mergeBody', { count: pending?.dropped.length ?? 0 })}
      onClose={onCancel}
      actions={
        <>
          <Button onClick={onCancel}>{t('connectPage.sections.cancel')}</Button>
          <Button variant="destructive" onClick={onConfirm}>
            {t('connectPage.sections.merge')}
          </Button>
        </>
      }
    >
      <p className="meta">
        {t('connectPage.sections.mergeKept', {
          name: kept.name ?? t(NO_NAME),
          length: km(kept.distanceMeters) ?? '',
          count: kept.visitCount,
        })}
      </p>
      <p className="meta" id="merge-laps">
        {t('connectPage.sections.mergeLaps', { count: pending?.laps ?? 0 })}
      </p>
      <ul className="merge-dropped">
        {(pending?.dropped ?? []).slice(0, 8).map((ride) => (
          <li key={ride.activityId}>
            {epochDayKeyUtc(ride.startDate)} · {ride.name}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
