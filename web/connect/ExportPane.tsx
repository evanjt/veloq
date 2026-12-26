// The export builder: save the library, or a list's selection, from the phone as one file. The
// athlete may name a period and sport families, and picks the form the phone writes: encrypted
// (the default) or decrypted, which the phone unseals itself so the page never holds a key, a zip
// of GPX or of FIT per ride, or one CSV table of the activity list. A selection arrives as its
// activity keys and the form it was asked in. Where the phone lists `export.estimate`, the builder
// asks it for every form with the same choices: the chosen form's answer shows the rides and an
// upper estimate of the bytes before the build, and a form the phone refuses by name is disabled
// with its reason. The form, the scope and the summary card sit in three columns on a wide page;
// the card holds the estimate, the file name, the export privacy trim the phone holds and the
// build button. A phone that does not list
// that method is offered the two original forms and no sport filter. The pane shows the phone
// writing the archive as rides done, then the bytes saved against its length. A link that dropped
// mid-pull reads as resumed, because the session carries on from the bytes already saved.

import type { ParseKeys } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { unreadableOriginalNames } from '@/features/settings/lib/unreadableOriginals';

import { AWAY_KEY } from './connection';
import { exportDay, exportFileName, type ExportForm, type ExportOptions } from './exportArchive';
import { EXPORT_FORMS, openingFormOf, refusalOf } from './exportBuilder';
import { groupedNumber, megabytes, climb } from './format';
import { EXPORT_HREF } from './library';
import { boundsOf, type Period } from './period';
import type { FfiLinkExportBeginAsk, FfiLinkExportEstimate } from './schema';
import type { LibraryExport } from './session';
import { exportValues } from './trayRows';
import { Alert, Button, Chip, ChipGroup, SegmentedControl } from './ui';
import { PeriodPicker } from './ui/PeriodPicker';
import { useQueries, useRead, useReads } from './useRead';

const PHASE_KEY = {
  building: 'connectPage.export.building',
  reading: 'connectPage.export.reading',
  waiting: 'connectPage.export.waiting',
  finished: 'connectPage.export.finished',
  failed: 'connectPage.export.failed',
} as const satisfies Record<LibraryExport['phase'], ParseKeys>;

const RUNNING: readonly LibraryExport['phase'][] = ['building', 'reading', 'waiting'];

const FORM_LABELS: Record<ExportForm, ParseKeys> = {
  encrypted: 'connectPage.export.encrypted',
  decrypted: 'connectPage.export.decrypted',
  gpx: 'connectPage.export.gpx',
  fit: 'connectPage.export.fit',
  table: 'connectPage.export.table',
};

/** Every form the phone writes, in the order the builder offers them. */
const FORMS: readonly [ExportForm, ParseKeys][] = EXPORT_FORMS.map((form) => [
  form,
  FORM_LABELS[form],
]);

/**
 * The forms offered to a phone that does not list `export.estimate`. That method came with the
 * sport filter, so such a phone is offered neither the other forms nor the filter.
 */
const ORIGINAL_FORMS = FORMS.filter(([form]) => form === 'encrypted' || form === 'decrypted');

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

/** A trim radius in the athlete's units: whole metres, or whole feet. */
const radiusText = (metres: number) => climb(metres) ?? '';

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
  keys = null,
  form: askedForm = null,
}: {
  libraryExport: LibraryExport | null;
  /** Begin the export, saved under the file name the builder showed. */
  exportLibrary: (options: ExportOptions, fileName: string) => Promise<void>;
  /** The activity keys of a selection to export; the whole library when null. */
  keys?: readonly string[] | null;
  /** The form a selection was asked in, which the builder opens on. */
  form?: ExportForm | null;
}) {
  const { t } = useTranslation();
  const queries = useQueries();
  const extended = queries.lists('export.estimate');
  const [period, setPeriod] = useState<Period | null>(null);
  const [chosen, setForm] = useState<ExportForm>(askedForm ?? 'encrypted');
  const [sports, setSports] = useState<string[]>([]);
  const forms = extended ? FORMS : ORIGINAL_FORMS;
  const asked = forms.some(([value]) => value === chosen) ? chosen : 'encrypted';
  const now = new Date();
  const since = sinceOf(period, now);
  const until = untilOf(period, now);
  const sportsAsked = sports.length > 0 ? sports : null;
  // A phone before the builder takes no selection, so it is offered the whole library.
  const keysAsked = extended && keys && keys.length > 0 ? [...keys] : null;
  const estimates = useReads(
    extended
      ? FORMS.map(([each]) => ({
          method: 'export.estimate',
          args: {
            since,
            until,
            form: each,
            sports: sportsAsked,
            keys: keysAsked,
          } satisfies FfiLinkExportBeginAsk,
        }))
      : []
  );
  const refusals = new Map(
    FORMS.map(([each], at) => [each, refusalOf(each, estimates[at]?.error ?? null)] as const)
  );
  // With no recovery key saved the phone refuses the sealed form: open on the open one instead.
  const form = openingFormOf(asked, (refusals.get('encrypted') ?? null) !== null);
  /** The reason a form is refused, in the page's language for the sealed form the phone names. */
  const reasonOf = (value: ExportForm): string | null => {
    const reason = refusals.get(value) ?? null;
    return reason !== null && value === 'encrypted' ? t('connectPage.export.keyNotSaved') : reason;
  };
  const estimate = estimates[FORMS.findIndex(([each]) => each === form)];
  const estimated = estimate?.data as FfiLinkExportEstimate | undefined;
  // Asked as the Library page's own reads ask it, so the two share one answer.
  const backup = useRead('status.backup', extended ? ({} as { unused: null }) : null);
  const trim = backup.data?.exportTrim;
  const fileName = exportFileName(form, exportDay(now));
  const running = libraryExport !== null && RUNNING.includes(libraryExport.phase);
  const refused = refusals.get(form) ?? null;
  return (
    <section id="export" data-testid="connect-export">
      <h2>{t('connectPage.export.title')}</h2>
      <p className="note">{t('connectPage.export.note')}</p>
      {keysAsked ? (
        <p id="export-selection" className="note">
          {t('connectPage.export.selection', { count: keysAsked.length })}{' '}
          <a href={EXPORT_HREF}>{t('connectPage.export.wholeLibrary')}</a>
        </p>
      ) : null}
      <div className="export-builder">
        <div className="export-column" id="export-forms">
          <SegmentedControl<ExportForm>
            id="export-form"
            label={t('connectPage.export.form')}
            value={form}
            options={forms.map(([value, label]) => {
              const reason = reasonOf(value);
              return reason === null
                ? { value, label: t(label) }
                : { value, label: t(label), disabled: true, reason };
            })}
            onChange={setForm}
          />
          {forms.map(([value, label]) => {
            const reason = reasonOf(value);
            return reason === null ? null : (
              <p key={value} id={`export-refused-${value}`} className="note">
                {t('connectPage.export.refused', { form: t(label), reason })}
              </p>
            );
          })}
          {form === 'decrypted' ? (
            <Alert tone="warning" id="export-decrypted-warning">
              {t('connectPage.export.decryptedWarning')}
            </Alert>
          ) : null}
        </div>
        <div className="export-column" id="export-scope">
          <PeriodPicker value={period} onChange={setPeriod} />
          {extended ? (
            <ChipGroup label={t('connectPage.library.sportLabel')}>
              {SPORTS.map(([sport, label]) => (
                <Chip
                  key={sport}
                  selected={sports.includes(sport)}
                  onToggle={() =>
                    setSports((held) =>
                      held.includes(sport)
                        ? held.filter((kept) => kept !== sport)
                        : [...held, sport]
                    )
                  }
                >
                  {t(label)}
                </Chip>
              ))}
            </ChipGroup>
          ) : null}
        </div>
        <div className="export-column" id="export-summary" role="status">
          <h3>{t('connectPage.export.summaryTitle')}</h3>
          {extended && estimate?.error && refused === null ? (
            <p id="export-estimate-failed">{t('connectPage.export.estimateFailed')}</p>
          ) : null}
          <dl className="settings-facts" id={extended ? 'export-estimate' : undefined}>
            {extended && estimated ? (
              <>
                <div data-kit="field" data-beside>
                  <dt data-field-label>{t('connectPage.export.rides')}</dt>
                  <dd id="export-estimate-rides">{groupedNumber(estimated.rides)}</dd>
                </div>
                <div data-kit="field" data-beside>
                  <dt data-field-label>{t('connectPage.export.size')}</dt>
                  <dd id="export-estimate-size">{`${megabytes(estimated.bytes)} MB`}</dd>
                </div>
              </>
            ) : null}
            <div data-kit="field" data-beside>
              <dt data-field-label>{t('connectPage.export.fileName')}</dt>
              <dd id="export-file-name">{fileName}</dd>
            </div>
          </dl>
          {trim === undefined ? null : (
            <p id="export-trim" className="note">
              {trim.around === 'home'
                ? t('connectPage.export.trimSet', { radius: radiusText(trim.radiusM) })
                : trim.around === 'ends'
                  ? t('connectPage.export.trimEnds', { radius: radiusText(trim.radiusM) })
                  : t('connectPage.export.trimNone')}
            </p>
          )}
          <Button
            id="export-start"
            variant="primary"
            disabled={running || refused !== null}
            onClick={() => {
              void exportLibrary(
                {
                  since,
                  until,
                  form,
                  ...(sportsAsked ? { sports: sportsAsked } : {}),
                  ...(keysAsked ? { keys: keysAsked } : {}),
                },
                fileName
              );
            }}
          >
            {t('connectPage.export.build')}
          </Button>
        </div>
      </div>
      {libraryExport ? (
        <div id="export-pull">
          <p id="export-status" role="status">
            {t(
              libraryExport.phase === 'waiting' && libraryExport.away
                ? AWAY_KEY
                : PHASE_KEY[libraryExport.phase],
              exportValues(libraryExport)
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
