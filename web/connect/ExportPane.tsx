// The export pane: save the whole library from the phone as one ZIP file. The athlete may name a
// period, of which the archive keeps rides from its first day on, and whether each ride's original
// file goes in; the pane shows the phone writing the archive as rides done, then the bytes saved against its length. A link that dropped mid-pull
// reads as resumed, because the session carries on from the bytes already saved.

import type { ParseKeys } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ExportOptions } from './exportArchive';
import { boundsOf, type Period } from './period';
import type { LibraryExport } from './session';
import { Alert, Button, Checkbox, PeriodPicker } from './ui';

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
 * stored in, or null for all time. The archive takes a first date only, so a period's last day
 * does not cut it.
 */
export function sinceOf(period: Period | null, today: Date): number | null {
  return boundsOf(period, today).oldestTs;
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
  const [originals, setOriginals] = useState(true);
  const running = libraryExport !== null && RUNNING.includes(libraryExport.phase);
  return (
    <section id="export">
      <h2>{t('connectPage.export.title')}</h2>
      <p className="note">{t('connectPage.export.note')}</p>
      <PeriodPicker value={period} onChange={setPeriod} />
      <Checkbox
        id="export-originals"
        label={t('connectPage.export.originals')}
        checked={originals}
        onChange={setOriginals}
      />
      <Button
        id="export-start"
        variant="primary"
        disabled={running}
        onClick={() => void exportLibrary({ since: sinceOf(period, new Date()), originals })}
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
