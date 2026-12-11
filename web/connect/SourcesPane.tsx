// The Library's Sources section: a table with a row a source, and the open row's panel beside it.
// The address names the open panel (`?selected=garmin`), so a row is a link and a panel closes by
// going back to the bare section.

import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';

import { GarminPane } from './GarminPane';
import { dayText, groupedNumber } from './format';
import { IMPORT_EXPORT_HREF } from './library';
import { SOURCE_NAMES, selectedSource, sourceHref, sourceRows, type SourceRow } from './sources';
import { Profile } from './settingsParts';
import type { SettingsReads } from './settingsReads';
import { useRead } from './useRead';

const STATE_NAMES: Record<string, ParseKeys> = {
  connected: 'connectPage.settings.garmin.connected',
  keyNeeded: 'connectPage.sourcesTable.states.keyNeeded',
  off: 'connectPage.settings.garmin.off',
};

/** A row's state in words: the connector's for Garmin, the sync's for intervals.icu, none for files. */
function stateText(
  row: SourceRow,
  sync: string | undefined,
  t: (key: ParseKeys) => string
): string {
  if (row.id === 'garmin')
    return row.state ? t(STATE_NAMES[row.state] ?? SOURCE_STATE_UNKNOWN) : '';
  if (row.id === 'intervals') return sync ? t(INTERVALS_STATES[sync] ?? SOURCE_STATE_UNKNOWN) : '';
  return t('connectPage.sourcesTable.states.imported');
}

const SOURCE_STATE_UNKNOWN: ParseKeys = 'connectPage.sourcesTable.states.unknown';

const INTERVALS_STATES: Record<string, ParseKeys> = {
  idle: 'connectPage.settings.syncState.idle',
  syncing: 'connectPage.settings.syncState.syncing',
  paused: 'connectPage.settings.syncState.paused',
  authExpired: 'connectPage.settings.syncState.authExpired',
};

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
      {id === 'file' ? (
        <p>
          <a href={IMPORT_EXPORT_HREF}>{t('connectPage.sourcesTable.importMore')}</a>
        </p>
      ) : null}
      {id === 'recording' ? (
        <p>
          <a href="#/recordings">{t('connectPage.sourcesTable.openRecordings')}</a>
        </p>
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
              <td>{stateText(row, reads['status.sync']?.state, t)}</td>
              <td>{row.account ?? ''}</td>
              <td id={`source-count-${row.id}`}>{groupedNumber(row.activities)}</td>
              <td>{row.newest === null ? '' : dayText(row.newest)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {selected ? <Panel id={selected} reads={reads} /> : null}
    </>
  );
}
