// The export pane: save the whole library from the phone as one ZIP file. The athlete may name a
// period, of which the archive keeps the rides from its first day to its last, and picks the form: encrypted
// (the default) or decrypted, which the phone unseals itself so the page never holds a key. The
// pane shows the phone writing the archive as rides done, then the bytes saved against its length. A link that dropped mid-pull
// reads as resumed, because the session carries on from the bytes already saved.

import type { ParseKeys } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ExportForm, ExportOptions } from './exportArchive';
import { boundsOf, type Period } from './period';
import type { LibraryExport } from './session';
import { Alert, Button, PeriodPicker, SegmentedControl } from './ui';

const PHASE_KEY = {
  building: 'connectPage.export.building',
  reading: 'connectPage.export.reading',
  waiting: 'connectPage.export.waiting',
  finished: 'connectPage.export.finished',
  failed: 'connectPage.export.failed',
} as const satisfies Record<LibraryExport['phase'], ParseKeys>;

const RUNNING: readonly LibraryExport['phase'][] = ['building', 'reading', 'waiting'];

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

/**
 * The first moment a period keeps, midnight of its first day in the space activity dates are
 * stored in, or null for all time.
 */
export function sinceOf(period: Period | null, today: Date): number | null {
  return boundsOf(period, today).oldestTs;
}

/** The last second a period keeps, in the same space as `sinceOf`, or null for all time. */
export function untilOf(period: Period | null, today: Date): number | null {
  return boundsOf(period, today).newestTs;
}

export function ExportPane({
  libraryExport,
  exportLibrary,
}: {
  libraryExport: LibraryExport | null;
  exportLibrary: (options: ExportOptions) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<Period | null>(null);
  const [form, setForm] = useState<ExportForm>('encrypted');
  const running = libraryExport !== null && RUNNING.includes(libraryExport.phase);
  return (
    <section id="export">
      <h2>{t('connectPage.export.title')}</h2>
      <p className="note">{t('connectPage.export.note')}</p>
      <PeriodPicker value={period} onChange={setPeriod} />
      <SegmentedControl<ExportForm>
        id="export-form"
        label={t('connectPage.export.form')}
        value={form}
        options={[
          { value: 'encrypted', label: t('connectPage.export.encrypted') },
          { value: 'decrypted', label: t('connectPage.export.decrypted') },
        ]}
        onChange={setForm}
      />
      {form === 'decrypted' ? (
        <Alert tone="warning" id="export-decrypted-warning">
          {t('connectPage.export.decryptedWarning')}
        </Alert>
      ) : null}
      <Button
        id="export-start"
        variant="primary"
        disabled={running}
        onClick={() => {
          const now = new Date();
          void exportLibrary({ since: sinceOf(period, now), until: untilOf(period, now), form });
        }}
      >
        {t('connectPage.export.start')}
      </Button>
      {libraryExport ? (
        <div id="export-pull">
          <p id="export-status" role="status">
            {t(PHASE_KEY[libraryExport.phase], {
              done:
                libraryExport.phase === 'building'
                  ? libraryExport.ridesDone
                  : megabytes(libraryExport.written),
              rides: libraryExport.rides,
              size: megabytes(libraryExport.bytes),
            })}
          </p>
          {libraryExport.phase === 'reading' || libraryExport.phase === 'waiting' ? (
            <progress
              id="export-progress"
              value={libraryExport.written}
              max={libraryExport.bytes}
            />
          ) : null}
          {libraryExport.phase === 'failed' && libraryExport.error ? (
            <Alert tone="error" id="export-error">
              {libraryExport.error}
            </Alert>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
