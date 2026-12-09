// The export pane: save the library from the phone as one file. The athlete may name a period and
// sport families, and picks the form the phone writes: encrypted (the default) or decrypted, which
// the phone unseals itself so the page never holds a key, a zip of GPX or of FIT per ride, or one
// CSV table of the activity list. Where the phone lists `export.estimate`, the pane shows the rides
// and an upper estimate of the bytes before Start. A phone that does not list that method is
// offered the two original forms and no sport filter. The pane shows the phone writing the archive as rides done,
// then the bytes saved against its length. A link that dropped mid-pull reads as resumed, because
// the session carries on from the bytes already saved.

import type { ParseKeys } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { unreadableOriginalNames } from '@/features/settings/lib/unreadableOriginals';

import { AWAY_KEY } from './connection';
import type { ExportForm, ExportOptions } from './exportArchive';
import { boundsOf, type Period } from './period';
import type { LibraryExport } from './session';
import { Alert, Button, Chip, ChipGroup, SegmentedControl } from './ui';
import { PeriodPicker } from './ui/PeriodPicker';
import { useQueries, useRead } from './useRead';

const PHASE_KEY = {
  building: 'connectPage.export.building',
  reading: 'connectPage.export.reading',
  waiting: 'connectPage.export.waiting',
  finished: 'connectPage.export.finished',
  failed: 'connectPage.export.failed',
} as const satisfies Record<LibraryExport['phase'], ParseKeys>;

const RUNNING: readonly LibraryExport['phase'][] = ['building', 'reading', 'waiting'];

/**
 * The forms offered to a phone that does not list `export.estimate`. That method came with the
 * sport filter, so such a phone is offered neither the other forms nor the filter.
 */
const ORIGINAL_FORMS: readonly [ExportForm, ParseKeys][] = [
  ['encrypted', 'connectPage.export.encrypted'],
  ['decrypted', 'connectPage.export.decrypted'],
];

/** Every form the phone writes, in the order the pane offers them. */
const FORMS: readonly [ExportForm, ParseKeys][] = [
  ...ORIGINAL_FORMS,
  ['gpx', 'connectPage.export.gpx'],
  ['fit', 'connectPage.export.fit'],
  ['table', 'connectPage.export.table'],
];

/** The sport families the phone keeps by name, as the activity feed orders them. */
const SPORTS: readonly [sport: string, label: ParseKeys][] = [
  ['Ride', 'connectPage.families.ride'],
  ['Run', 'connectPage.families.run'],
  ['Winter', 'connectPage.families.winter'],
  ['Water', 'connectPage.families.water'],
  ['Foot', 'connectPage.families.foot'],
  ['Strength', 'connectPage.families.strength'],
  ['Other', 'connectPage.families.other'],
];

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
  const queries = useQueries();
  const extended = queries.lists('export.estimate');
  const [period, setPeriod] = useState<Period | null>(null);
  const [form, setForm] = useState<ExportForm>('encrypted');
  const [sports, setSports] = useState<string[]>([]);
  const now = new Date();
  const since = sinceOf(period, now);
  const until = untilOf(period, now);
  const sportsAsked = sports.length > 0 ? sports : null;
  const estimate = useRead(
    'export.estimate',
    extended ? { since, until, form, sports: sportsAsked, keys: null } : null
  );
  const running = libraryExport !== null && RUNNING.includes(libraryExport.phase);
  const forms = extended ? FORMS : ORIGINAL_FORMS;
  return (
    <section id="export">
      <h2>{t('connectPage.export.title')}</h2>
      <p className="note">{t('connectPage.export.note')}</p>
      <PeriodPicker value={period} onChange={setPeriod} />
      <SegmentedControl<ExportForm>
        id="export-form"
        label={t('connectPage.export.form')}
        value={form}
        options={forms.map(([value, label]) => ({ value, label: t(label) }))}
        onChange={setForm}
      />
      {extended ? (
        <ChipGroup label={t('connectPage.library.sportLabel')}>
          {SPORTS.map(([sport, label]) => (
            <Chip
              key={sport}
              selected={sports.includes(sport)}
              onToggle={() =>
                setSports((held) =>
                  held.includes(sport) ? held.filter((kept) => kept !== sport) : [...held, sport]
                )
              }
            >
              {t(label)}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      {form === 'decrypted' ? (
        <Alert tone="warning" id="export-decrypted-warning">
          {t('connectPage.export.decryptedWarning')}
        </Alert>
      ) : null}
      {extended && estimate.error ? (
        <p id="export-estimate" role="status">
          {t('connectPage.export.estimateFailed')}
        </p>
      ) : null}
      {extended && estimate.data ? (
        <p id="export-estimate" role="status">
          {t('connectPage.export.estimate', {
            count: estimate.data.rides,
            size: megabytes(estimate.data.bytes),
          })}
        </p>
      ) : null}
      <Button
        id="export-start"
        variant="primary"
        disabled={running}
        onClick={() => {
          void exportLibrary({
            since,
            until,
            form,
            ...(sportsAsked ? { sports: sportsAsked } : {}),
          });
        }}
      >
        {t('connectPage.export.start')}
      </Button>
      {libraryExport ? (
        <div id="export-pull">
          <p id="export-status" role="status">
            {t(
              libraryExport.phase === 'waiting' && libraryExport.away
                ? AWAY_KEY
                : PHASE_KEY[libraryExport.phase],
              {
                done:
                  libraryExport.phase === 'building'
                    ? libraryExport.ridesDone
                    : megabytes(libraryExport.written),
                rides: libraryExport.rides,
                size: megabytes(libraryExport.bytes),
              }
            )}
          </p>
          {libraryExport.phase === 'reading' || libraryExport.phase === 'waiting' ? (
            <progress
              id="export-progress"
              value={libraryExport.written}
              max={libraryExport.bytes}
            />
          ) : null}
          {libraryExport.phase === 'finished' && libraryExport.unreadableOriginals.length > 0 ? (
            <Alert tone="warning" id="export-unreadable">
              {t('connectPage.export.unreadable', {
                count: libraryExport.unreadableOriginals.length,
                activities: unreadableOriginalNames(libraryExport.unreadableOriginals),
              })}
            </Alert>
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
