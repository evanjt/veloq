// The Library's Sources section: a table with a row a source, and the open row's panel beside it.
// The address names the open panel (`?selected=garmin`), so a row is a link and a panel closes by
// going back to the bare section.

import type { ParseKeys, TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { GarminPane } from './GarminPane';
import { dayText, groupedNumber, localDateTime } from './format';
import { IMPORT_EXPORT_HREF } from './library';
import { reasonKey } from './libraryStatus';
import { SOURCE_NAMES, selectedSource, sourceHref, sourceRows, type SourceRow } from './sources';
import { Profile } from './settingsParts';
import type { SettingsReads } from './settingsReads';
import { ReadNotice } from './shell/StatePanes';
import { useRead } from './useRead';

const STATE_NAMES: Record<string, ParseKeys> = {
  connected: 'connectPage.settings.garmin.connected',
  keyNeeded: 'connectPage.sourcesTable.states.keyNeeded',
  off: 'connectPage.settings.garmin.off',
};

/**
 * A row's state in words: its own run, else the reason its last run failed, else its connection.
 * An account with no state was never connected.
 */
function stateText(row: SourceRow, t: TFunction): string {
  const state = row.state;
  if (!state) return t('connectPage.sourcesTable.states.notConnected');
  const source = t(SOURCE_NAMES[row.id]);
  switch (state.kind) {
    case 'loading':
      return t('connectPage.read.loading');
    case 'removed':
      return t('connectPage.sourcesTable.states.removed');
    case 'accessNeeded':
      return t('connectPage.sourcesTable.states.needsAccess');
    case 'running':
      return t('connectPage.settings.syncState.syncing');
    case 'paused':
      return t('emptyState.syncError.paused', {
        source,
        time: localDateTime(state.resumesAtMs) ?? '',
      });
    case 'reason':
      return t(reasonKey(state.reason), { source });
    case 'connector':
      return t(STATE_NAMES[state.status] ?? SOURCE_STATE_UNKNOWN);
    case 'connected':
      return t('connectPage.settings.garmin.connected');
    case 'imported':
      break;
  }
  return t('connectPage.sourcesTable.states.imported');
}

const SOURCE_STATE_UNKNOWN: ParseKeys = 'connectPage.sourcesTable.states.unknown';

function Panel({ id, reads }: { id: SourceRow['id']; reads: Readonly<SettingsReads> }) {
  const { t } = useTranslation();
  return (
    <section id={`source-panel-${id}`} aria-labelledby={`source-panel-${id}-title`}>
      <h3 id={`source-panel-${id}-title`} className="panel-title">
        {t(SOURCE_NAMES[id])}
      </h3>
      <p>
        <a id="source-panel-close" href={sourceHref(null)}>
          {t('connectPage.sourcesTable.close')}
        </a>
      </p>
      {id === 'garmin' ? <GarminPane /> : null}
      {id === 'intervals' ? (
        <>
          <Profile reads={reads} />
          <p className="note">{t('connectPage.sourcesTable.signInOnPhone')}</p>
        </>
      ) : null}
      {id === 'files' ? (
        <p>
          <a href={IMPORT_EXPORT_HREF}>{t('connectPage.sourcesTable.importMore')}</a>
        </p>
      ) : null}
      {id === 'phone' ? (
        <p>
          <a href="#/recordings">{t('connectPage.sourcesTable.openRecordings')}</a>
        </p>
      ) : null}
      {id === 'healthConnect' || id === 'appleHealth' ? (
        <p className="note">{t('connectPage.sourcesTable.healthOnPhone')}</p>
      ) : null}
    </section>
  );
}

export function SourcesPane({
  reads,
  query,
}: {
  reads: Readonly<SettingsReads>;
  query: readonly (readonly [string, string])[];
}) {
  const { t } = useTranslation();
  const library = useRead('status.library', { unused: null });
  const garmin = useRead('garmin.state', { unused: null });
  const rows = sourceRows({
    library: library.data,
    garmin: garmin.data,
    profile: reads['settings.profile'],
  });
  const selected = selectedSource(query);
  return (
    <>
      {library.error ? (
        <ReadNotice
          error={library.error}
          subject={t('connectPage.read.subject.library')}
          onRetry={library.retry}
        />
      ) : null}
      {garmin.error ? (
        <ReadNotice error={garmin.error} subject={t(SOURCE_NAMES.garmin)} onRetry={garmin.retry} />
      ) : null}
      <table id="sources-table" className="settings-table">
        <thead>
          <tr>
            <th scope="col">{t('connectPage.sourcesTable.columns.source')}</th>
            <th scope="col">{t('connectPage.sourcesTable.columns.state')}</th>
            <th scope="col">{t('connectPage.sourcesTable.columns.account')}</th>
            <th scope="col">{t('connectPage.sourcesTable.columns.activities')}</th>
            <th scope="col">{t('connectPage.sourcesTable.columns.newest')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} id={`source-row-${row.id}`} aria-selected={row.id === selected}>
              <th scope="row">
                <a href={sourceHref(row.id)}>{t(SOURCE_NAMES[row.id])}</a>
              </th>
              <td>{stateText(row, t)}</td>
              <td>{row.account ?? ''}</td>
              <td id={`source-count-${row.id}`}>{groupedNumber(row.activities)}</td>
              <td>{row.newest === null ? '' : dayText(row.newest)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">{t('connectPage.sourcesTable.wellnessOrderOnPhone')}</p>
      {selected ? <Panel id={selected} reads={reads} /> : null}
    </>
  );
}
