// The panes both Settings and Library draw from the phone's reads: a list of facts, the library's
// status and the athlete's profile with where each value comes from.

import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';

import { groupedNumber, localDateTime, megabytes as megabytesOf } from './format';
import { EXPORT_HREF } from './library';
import {
  detectionOwed,
  downloadsHold,
  holdKey,
  jobKey,
  lastRuns,
  libraryCell,
  type JobRun,
  outcomeKey,
  reasonLine,
  stepKey,
  yearHref,
} from './libraryStatus';
import type { FfiBackupScreenData, FfiLibraryStatus } from './schema';
import { measurementKey, profileRows, syncStateKey } from './settings';
import type { SettingsReads } from './settingsReads';
import { ReadNotice } from './shell/StatePanes';
import { SOURCE_IDS, SOURCE_NAMES } from './sources';
import { useRead } from './useRead';
import { Card, LinkButton } from './ui';
import { Alert } from './ui/Alert';
import { StatStrip, StatTile } from './ui/StatTile';

/** The facts that have a value, each a form row: its label, then the value beside it. */
export function Facts({
  id,
  facts,
}: {
  id: string;
  facts: [label: string, value: string | null][];
}) {
  return (
    <dl id={id} className="settings-facts">
      {facts
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label} data-kit="field" data-beside>
            <dt data-field-label>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

const megabytes = (bytes: number) => `${megabytesOf(bytes)} MB`;
const instant = (ms: number | null | undefined) => localDateTime(ms) ?? null;

/** The sync's state, step, last clean run and the last failure in the page's words. */
function SyncLines({ sync }: { sync: NonNullable<SettingsReads['status.sync']> }) {
  const { t } = useTranslation();
  const state = syncStateKey(sync.state);
  const step = sync.step ? stepKey(sync.step) : null;
  const clean = sync.lastSuccessAt ? instant(Date.parse(sync.lastSuccessAt)) : null;
  return (
    <>
      <Facts
        id="sync-lines"
        facts={[
          [t('connectPage.libraryStatus.sync'), state ? t(state) : sync.state],
          [
            t('connectPage.libraryStatus.syncStep'),
            sync.step ? (step ? t(step) : sync.step) : null,
          ],
          [t('connectPage.libraryStatus.lastClean'), clean ?? t('connectPage.libraryStatus.never')],
          [t('connectPage.libraryStatus.retryAt'), instant(sync.retryAtMs)],
        ]}
      />
      {sync.lastErrorReason ? (
        <p id="sync-failure" className="note">
          <strong>{t('connectPage.libraryStatus.failure')}</strong>{' '}
          {reasonLine(t, sync.lastErrorReason, t(SOURCE_NAMES.intervals))}
        </p>
      ) : null}
    </>
  );
}

/** The table by year and source, each figure the phone's own. */
function YearTable({ library }: { library: FfiLibraryStatus }) {
  const { t } = useTranslation();
  const sources = SOURCE_IDS.filter((id) => library.bySource.some((row) => row.source === id));
  return (
    <table id="library-years" className="settings-table">
      <thead>
        <tr>
          <th scope="col">{t('connectPage.libraryStatus.year')}</th>
          {sources.map((id) => (
            <th key={id} scope="col">
              {t(SOURCE_NAMES[id])}
            </th>
          ))}
          <th scope="col">{t('connectPage.libraryStatus.total')}</th>
        </tr>
      </thead>
      <tbody>
        {library.byYear.map((row) => (
          <tr key={row.year} id={`library-year-${row.year}`}>
            <th scope="row">
              {row.year === null ? null : <a href={yearHref(row.year)}>{row.year}</a>}
            </th>
            {sources.map((id) => {
              const cell = row.year === null ? undefined : libraryCell(library.rows, row.year, id);
              return (
                <td key={id} id={`library-cell-${row.year}-${id}`}>
                  {cell ? groupedNumber(cell.activities) : ''}
                </td>
              );
            })}
            <td>{groupedNumber(row.activities)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr id="library-total">
          <th scope="row">{t('connectPage.libraryStatus.allSources')}</th>
          {sources.map((id) => (
            <td key={id}>
              {groupedNumber(library.bySource.find((row) => row.source === id)?.activities ?? 0)}
            </td>
          ))}
          <td>{groupedNumber(library.total.activities)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** One row a background job: its last run and what it did. */
function JobsTable({ runs }: { runs: JobRun[] }) {
  const { t } = useTranslation();
  if (runs.length === 0) return null;
  const columns = [
    'job',
    'finished',
    'outcome',
    'handled',
    'added',
    'changed',
    'retired',
    'failed',
  ];
  return (
    <table id="library-jobs" className="settings-table">
      <thead>
        <tr>
          {columns.map((name) => (
            <th key={name} scope="col">
              {t(`connectPage.libraryStatus.columns.${name}` as ParseKeys)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {runs.map((run) => {
          const job = jobKey(run.job);
          const outcome = outcomeKey(run.outcome);
          return (
            <tr key={run.job} id={`job-row-${run.job}`}>
              <th scope="row">{job ? t(job) : run.job}</th>
              <td>{instant(run.finishedAt)}</td>
              <td>{outcome ? t(outcome) : run.outcome}</td>
              <td>{groupedNumber(run.handled)}</td>
              <td>{groupedNumber(run.added)}</td>
              <td>{groupedNumber(run.changed)}</td>
              <td>{groupedNumber(run.retired)}</td>
              <td>{groupedNumber(run.failed)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * The library's state on the phone: the sync, the table by year and source, the storage and the
 * background jobs. A phone without the library read keeps the totals it has and a one-line notice.
 */
export function LibraryStatus({ reads }: { reads: Readonly<SettingsReads> }) {
  const { t } = useTranslation();
  const library = useRead('status.library', { unused: null });
  const coverage = reads['status.coverage'];
  const cache = reads['status.cache'];
  const jobs = reads['status.jobsList'];
  const runs = jobs ? lastRuns(jobs.rows) : [];
  const awaiting = jobs ? detectionOwed(jobs.rows) : null;
  const holdOf = jobs ? downloadsHold(jobs.rows) : null;
  const sync = reads['status.sync'];
  const held = holdOf?.untilMs ?? null;
  const cause = holdOf ? holdKey(holdOf.cause) : null;
  return (
    <>
      {sync ? <SyncLines sync={sync} /> : null}
      <Facts
        id="settings-status"
        facts={[
          [
            t('connectPage.settings.activitiesOnPhone'),
            coverage && coverage.upstream > 0
              ? `${coverage.fetched} of ${coverage.upstream}`
              : null,
          ],
          [
            t('connectPage.settings.tracksOnPhone'),
            coverage && coverage.tracksUpstream > 0
              ? `${coverage.tracksStored} of ${coverage.tracksUpstream}`
              : null,
          ],
          [t('connectPage.settings.streamCache'), cache ? megabytes(cache.streamStoreBytes) : null],
          [
            t('connectPage.libraryStatus.detectionAwaiting'),
            awaiting === null ? null : String(awaiting),
          ],
          [
            t('connectPage.libraryStatus.downloadsHeld'),
            held === null ? null : `${instant(held)}${cause ? ` (${t(cause)})` : ''}`,
          ],
        ]}
      />
      {library.data ? (
        <>
          <h3 className="panel-title">{t('connectPage.libraryStatus.byYear')}</h3>
          <YearTable library={library.data} />
          <h3 className="panel-title">{t('connectPage.libraryStatus.storage')}</h3>
          <Facts
            id="library-storage"
            facts={[
              [
                t('connectPage.libraryStatus.streamBytes'),
                megabytes(library.data.total.streamBytes),
              ],
              [
                t('connectPage.libraryStatus.originalBytes'),
                megabytes(library.data.total.originalBytes),
              ],
            ]}
          />
        </>
      ) : library.error ? (
        <ReadNotice
          error={library.error}
          subject={t('connectPage.libraryStatus.byYear')}
          onRetry={library.retry}
        />
      ) : null}
      {runs.length > 0 ? (
        <>
          <h3 className="panel-title">{t('connectPage.libraryStatus.jobs')}</h3>
          <JobsTable runs={runs} />
        </>
      ) : null}
    </>
  );
}

/** The athlete's profile, each value with where the page got it and where it is changed. */
export function Profile({ reads }: { reads: Readonly<SettingsReads> }) {
  const { t } = useTranslation();
  const rows = profileRows(reads['settings.profile']);
  const labels = {
    name: t('connectPage.settings.name'),
    units: t('connectPage.settings.units'),
    weight: t('connectPage.settings.weight'),
  };
  return (
    <table id="settings-profile" className="settings-table">
      <thead>
        <tr>
          <th scope="col">{t('connectPage.settings.columns.setting')}</th>
          <th scope="col">{t('connectPage.settings.columns.value')}</th>
          <th scope="col">{t('connectPage.settings.columns.source')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const value =
            row.key === 'units'
              ? t(measurementKey(row.value === 'imperial' ? 'feet' : 'meters') as ParseKeys)
              : row.value;
          return (
            <tr key={row.key}>
              <th scope="row">{labels[row.key]}</th>
              <td>{value}</td>
              <td className="settings-source">
                {row.source ? t(row.source) : null}
                {row.link ? (
                  <>
                    {' '}
                    <a href={`#/settings/${row.link}`}>{t('connectPage.settings.changeIn')}</a>
                  </>
                ) : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** The phone's own name for each backup destination, as the phone's settings write it. */
const DESTINATION_NAMES: Record<string, ParseKeys> = {
  device: 'backupDestinations.device',
  webdav: 'backupDestinations.webdav',
  folder: 'backupDestinations.folder',
  googleDrive: 'backupDestinations.googleDrive',
  icloud: 'backupDestinations.icloud',
};

/** The latest moment any backup took, from the library or a destination; nothing before the first. */
function latestBackupAt(screen: FfiBackupScreenData): number | null {
  const stamps = [
    screen.lastBackupAt,
    ...screen.destinations.map((destination) => destination.lastAt),
  ].filter((at): at is number => at != null);
  return stamps.length > 0 ? Math.max(...stamps) : null;
}

/** The backup pane: the state the last backup left, each destination and the restore's gaps. */
export function BackupStatus({ reads }: { reads: Readonly<SettingsReads> }) {
  const { t } = useTranslation();
  const screen = reads['status.backup'];
  const latest = screen ? latestBackupAt(screen) : null;
  // A destination the phone names nothing for is shown by its id.
  const destinationName = (id: string) => (DESTINATION_NAMES[id] ? t(DESTINATION_NAMES[id]) : id);
  const state = latest === null ? 'never' : (screen?.monthsPending ?? 0) > 0 ? 'behind' : 'current';
  const holding = Boolean(screen?.sealed && (screen?.ridesTotal ?? 0) > 0);
  const content = (
    <>
      {screen ? (
        <>
          <p id="settings-backup-state" data-state={state}>
            {state === 'never' ? t('connectPage.settings.backupBoard.never') : null}
            {state === 'behind'
              ? t('connectPage.settings.backupBoard.behind', {
                  count: screen.monthsPending,
                  time: localDateTime(latest),
                })
              : null}
            {state === 'current'
              ? t('connectPage.settings.backupBoard.current', { time: localDateTime(latest) })
              : null}
          </p>
          {screen.ridesTotal > 0 ? (
            <p id="settings-backup-activities">
              {t('connectPage.settings.backupBoard.activitiesBackedUp', {
                backedUp: screen.ridesBackedUp,
                total: screen.ridesTotal,
              })}
            </p>
          ) : null}
          {screen.recordBackupRun !== null ? (
            <p id="settings-backup-running">{t('connectPage.settings.backupBoard.running')}</p>
          ) : null}
          {screen.sealed && screen.ridesTotal > 0 ? (
            <progress
              id="settings-backup-coverage"
              value={screen.ridesBackedUp}
              max={screen.ridesTotal}
              aria-label={t('connectPage.settings.backupBoard.activitiesBackedUp', {
                backedUp: screen.ridesBackedUp,
                total: screen.ridesTotal,
              })}
            />
          ) : null}
          {screen.destinations.length > 0 ? (
            <table id="settings-backup-destinations" className="settings-table">
              <thead>
                <tr>
                  <th scope="col">{t('connectPage.settings.backupBoard.columns.destination')}</th>
                  <th scope="col">{t('connectPage.settings.backupBoard.columns.lastBackup')}</th>
                  {holding ? (
                    <th scope="col">{t('connectPage.settings.backupBoard.columns.activities')}</th>
                  ) : null}
                  <th scope="col">{t('connectPage.settings.backupBoard.columns.held')}</th>
                </tr>
              </thead>
              <tbody>
                {screen.destinations.map((destination) => {
                  // A run in flight is the library's; a place behind the newest backup is the engine's
                  // word for that place, whatever months the library as a whole still owes.
                  const heldState =
                    screen.recordBackupRun != null
                      ? 'running'
                      : destination.behind
                        ? 'behind'
                        : 'current';
                  return (
                    <tr key={destination.id} id={`backup-destination-${destination.id}`}>
                      <th scope="row">{destinationName(destination.id)}</th>
                      <td>{localDateTime(destination.lastAt)}</td>
                      {holding ? (
                        <td>
                          {t('connectPage.settings.backupBoard.destinationHolding', {
                            backedUp: destination.ridesBackedUp,
                            total: screen.ridesTotal,
                          })}
                        </td>
                      ) : null}
                      <td>
                        <span className="backup-held" data-held data-state={heldState}>
                          {heldState === 'running'
                            ? t('connectPage.settings.backupBoard.held.running')
                            : heldState === 'behind'
                              ? t('connectPage.settings.backupBoard.held.lagging')
                              : t('connectPage.settings.backupBoard.held.current')}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
          {screen.notRestored > 0 || screen.namesNotRestored > 0 ? (
            <>
              <Alert tone="warning" id="settings-backup-left-out-banner">
                {t('connectPage.settings.backupBoard.restoreLeftOutBanner')}
              </Alert>
              <StatStrip
                id="settings-backup-left-out"
                label={t('connectPage.settings.backupBoard.restoreLeftOutLabel')}
              >
                {screen.notRestored > 0 ? (
                  <StatTile
                    label={t('connectPage.settings.backupBoard.historyTile')}
                    value={groupedNumber(screen.notRestored)}
                  />
                ) : null}
                {screen.namesNotRestored > 0 ? (
                  <StatTile
                    label={t('connectPage.settings.backupBoard.namesTile')}
                    value={groupedNumber(screen.namesNotRestored)}
                  />
                ) : null}
              </StatStrip>
            </>
          ) : null}
        </>
      ) : null}
      <p>{t('connectPage.settings.backupBoard.startOnPhone')}</p>
      <p>
        {state === 'never' ? (
          <LinkButton id="library-backup-export" variant="primary" href={EXPORT_HREF}>
            {t('connectPage.settings.saveLibraryLink')}
          </LinkButton>
        ) : (
          <a id="library-backup-export" href={EXPORT_HREF}>
            {t('connectPage.settings.saveLibraryLink')}
          </a>
        )}
      </p>
    </>
  );
  return (
    <section id="settings-backup">
      {state === 'never' ? (
        <Card as="article" id="settings-backup-never">
          {content}
        </Card>
      ) : (
        content
      )}
    </section>
  );
}
