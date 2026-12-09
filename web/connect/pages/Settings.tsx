// The settings hub: a list of the phone's screens beside the chosen one, each
// readable pane showing the phone's values.

import type { ParseKeys } from 'i18next';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DetectionPane } from '../DetectionPane';
import { ExportPane } from '../ExportPane';
import { GarminPane } from '../GarminPane';
import { ImportPane } from '../ImportPane';
import { openSink } from '../archiveSink';
import { exportDay, exportFileName } from '../exportArchive';
import { ThresholdsPane } from '../ThresholdsPane';
import { deviceLines } from '../link';
import {
  DETECTION_SCREEN,
  GARMIN_SCREEN,
  PREFERENCE_SCREENS,
  IMPORT_EXPORT_HREF,
  IMPORT_EXPORT_SCREEN,
  LINK_SCREEN,
  PANE_NOTE,
  PROFILE_SCREEN,
  SCREEN_SETTINGS,
  SETTINGS_GROUPS,
  THRESHOLDS_SCREEN,
  measurementKey,
  profileRows,
  syncStateKey,
  pane,
  paneControls,
  isPreferenceScreen,
  metricNameKey,
  preferenceNameKey,
  readsScreen,
  type Pane,
  type PreferenceScreen,
} from '../settings';
import { useSportName } from '../names';
import { usePageName } from '../shell/pageName';
import { ReadNotice } from '../shell/StatePanes';
import { useSettingsReads, type SettingsReads } from '../settingsReads';
import { Card as Panel, Select, Skeleton, WriteReason } from '../ui';
import { LinkPane } from '../LinkPane';
import { useSavedWrite } from '../useSavedWrite';
import type { PageProps } from './types';

/** A definition list of the facts that have a value. */
function Facts({ id, facts }: { id: string; facts: [label: string, value: string | null][] }) {
  return (
    <dl id={id} className="settings-facts">
      {facts
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </Fragment>
        ))}
    </dl>
  );
}

/** The phone's controls for a screen: a choice writes `settings.set`, a text is shown only. */
function SettingControls({ screen, reads }: { screen: string; reads: Readonly<SettingsReads> }) {
  const { t } = useTranslation();
  const controls = paneControls(screen, reads['settings.get']);
  const { save, refusal, clearRefusal, blocked } = useSavedWrite(['settings.get']);
  const why = blocked ? t(blocked) : undefined;
  // The row the last write came from, so a refusal is shown under the control it belongs to.
  const [writtenAt, setWrittenAt] = useState<string | null>(null);
  return (
    <Panel label={t('connectPage.screens.settings')}>
      <WriteReason reason={why} />
      <ul id="settings-rows" className="settings-list">
        {controls.map((control) => {
          const label = t('connectPage.settings.scope.phone', { setting: t(control.label) });
          const withDefault = (text: string) =>
            control.isDefault ? t('connectPage.settings.withDefault', { value: text }) : text;
          const option = (value: string) => {
            const known =
              control.kind === 'choice' && control.options.find((o) => o.value === value);
            return known ? t(known.label) : value;
          };
          return (
            <li key={control.key} className="settings-row">
              {control.kind === 'choice' ? (
                <Select
                  id={`setting-${control.key}`}
                  label={label}
                  beside
                  value={control.value ?? ''}
                  error={writtenAt === control.key ? refusal : null}
                  disabled={blocked !== null}
                  onChange={(value) => {
                    clearRefusal();
                    setWrittenAt(control.key);
                    void save(
                      { method: 'settings.set', params: { key: control.key, value } },
                      control.value === null
                        ? undefined
                        : {
                            previous: {
                              method: 'settings.set',
                              params: { key: control.key, value: control.value },
                            },
                          }
                    );
                  }}
                  options={[
                    ...(control.value === null
                      ? [
                          {
                            value: '',
                            label: withDefault(t('connectPage.settings.followsLibrary')),
                          },
                        ]
                      : []),
                    ...control.options.map((choice) => ({
                      value: choice.value,
                      label:
                        choice.value === control.value
                          ? withDefault(t(choice.label))
                          : t(choice.label),
                    })),
                  ]}
                />
              ) : (
                <>
                  <span className="settings-label">{label}</span>
                  <span className="settings-value">
                    {control.value === null
                      ? t('connectPage.settings.notSet')
                      : withDefault(option(control.value))}
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** The library's state on the phone: sync, what is downloaded, the cache and detection. */
function LibraryStatus({ reads }: { reads: Readonly<SettingsReads> }) {
  const { t } = useTranslation();
  const coverage = reads['status.coverage'];
  const cache = reads['status.cache'];
  const jobs = reads['status.backgroundJobs'];
  const sync = reads['status.sync'];
  return (
    <Facts
      id="settings-status"
      facts={[
        [
          t('connectPage.settings.sync'),
          sync
            ? syncStateKey(sync.state)
              ? t(syncStateKey(sync.state) as ParseKeys)
              : sync.state
            : null,
        ],
        [
          t('connectPage.settings.activitiesOnPhone'),
          coverage && coverage.upstream > 0 ? `${coverage.fetched} of ${coverage.upstream}` : null,
        ],
        [
          t('connectPage.settings.tracksOnPhone'),
          coverage && coverage.tracksUpstream > 0
            ? `${coverage.tracksStored} of ${coverage.tracksUpstream}`
            : null,
        ],
        [
          t('connectPage.settings.streamCache'),
          cache ? `${(cache.streamStoreBytes / 1e6).toFixed(1)} MB` : null,
        ],
        [
          t('connectPage.settings.awaitingDetection'),
          jobs?.detectionAwaiting == null ? null : String(jobs.detectionAwaiting),
        ],
      ]}
    />
  );
}

/**
 * What the phone holds for a readable screen, read-only, or nothing when the
 * page does not read that screen's values.
 */
function ScreenReadout({ screen, reads }: { screen: string; reads: Readonly<SettingsReads> }) {
  const { t } = useTranslation();
  if (screen === PROFILE_SCREEN) return <Profile reads={reads} />;
  if (isPreferenceScreen(screen)) return <Preferences screen={screen} reads={reads} />;
  if (screen in SCREEN_SETTINGS) return <SettingControls screen={screen} reads={reads} />;
  if (screen === 'linked-devices') {
    const devices = reads['status.linkedDevices'];
    return (
      <ul id="settings-devices">
        {(devices ? deviceLines(devices) : []).map((line, at) => (
          <li key={at}>
            {line.thisBrowser
              ? t('connectPage.settings.deviceThisBrowser', { name: line.name })
              : line.name}
          </li>
        ))}
      </ul>
    );
  }
  if (screen === 'backup-settings') {
    return (
      <>
        <Facts
          id="settings-backup"
          facts={[
            [
              t('connectPage.settings.backup'),
              reads['status.backup'] ? t('connectPage.settings.backupSetUp') : null,
            ],
          ]}
        />
        <p>
          <a id="settings-backup-export" href={IMPORT_EXPORT_HREF}>
            {t('connectPage.settings.saveLibraryLink')}
          </a>
        </p>
      </>
    );
  }
  return <LibraryStatus reads={reads} />;
}

/** The map, summary card and notification choices, each as a named fact. */
function Preferences({
  screen,
  reads,
}: {
  screen: PreferenceScreen;
  reads: Readonly<SettingsReads>;
}) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const answer = reads['settings.preferences'];
  const id = PREFERENCE_SCREENS[screen];
  const choiceName = (value: string) => {
    const key = preferenceNameKey(value);
    return key ? t(key) : value;
  };
  const metricName = (metric: string) => {
    const key = metricNameKey(metric);
    return key ? t(key) : metric;
  };
  const onOff = (value: boolean) =>
    t(value ? 'connectPage.settings.preferences.on' : 'connectPage.settings.preferences.off');
  if (!answer) return <Facts id={id} facts={[]} />;
  if (screen === 'map-settings') {
    const { maps } = answer;
    return (
      <Facts
        id={id}
        facts={[
          [t('connectPage.settings.preferences.maps.defaultStyle'), choiceName(maps.defaultStyle)],
          [
            t('connectPage.settings.preferences.maps.exploreStyle'),
            maps.exploreStyle
              ? choiceName(maps.exploreStyle)
              : t('connectPage.settings.preferences.followsDefault'),
          ],
          [t('connectPage.settings.preferences.maps.terrain'), choiceName(maps.terrainMode)],
          ...maps.sports.map((sport): [string, string] => [
            sportName(sport.activityType),
            [
              sport.style ? choiceName(sport.style) : null,
              sport.terrainMode
                ? t('connectPage.settings.preferences.maps.terrainFor', {
                    mode: choiceName(sport.terrainMode),
                  })
                : null,
            ]
              .filter(Boolean)
              .join(', '),
          ]),
        ]}
      />
    );
  }
  if (screen === 'summary-card-settings') {
    const card = answer.summaryCard;
    return (
      <Facts
        id={id}
        facts={[
          [t('connectPage.settings.preferences.card.enabled'), onOff(card.enabled)],
          [t('connectPage.settings.preferences.card.hero'), metricName(card.heroMetric)],
          [t('connectPage.settings.preferences.card.sparkline'), onOff(card.showSparkline)],
          [
            t('connectPage.settings.preferences.card.supporting'),
            card.supportingMetrics.length
              ? card.supportingMetrics.map((metric) => metricName(metric)).join(', ')
              : t('connectPage.settings.preferences.none'),
          ],
        ]}
      />
    );
  }
  const notifications = answer.notifications;
  return (
    <Facts
      id={id}
      facts={[
        [t('connectPage.settings.preferences.notifications.enabled'), onOff(notifications.enabled)],
        [
          t('connectPage.settings.preferences.notifications.sectionPr'),
          onOff(notifications.sectionPr),
        ],
        [
          t('connectPage.settings.preferences.notifications.fitnessMilestone'),
          onOff(notifications.fitnessMilestone),
        ],
      ]}
    />
  );
}

/** The athlete's profile, each value with where the page got it and where it is changed. */
function Profile({ reads }: { reads: Readonly<SettingsReads> }) {
  const { t } = useTranslation();
  const rows = profileRows(reads['settings.profile'], reads['settings.get']?.values);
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
                {row.source === 'phone'
                  ? t('connectPage.settings.source.phone')
                  : t('connectPage.settings.source.intervals')}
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

/** The phone's settings hub as a list on the left and the chosen screen on the right. */
function SettingsPane({
  id,
  reads,
  transfer,
}: {
  id: string | null;
  reads: Readonly<SettingsReads>;
  transfer: PageProps;
}) {
  const { t } = useTranslation();
  return (
    <section id="settings" className="settings-page">
      <nav id="settings-list" aria-label={t('connectPage.screens.settings')}>
        {SETTINGS_GROUPS.map((group, at) => {
          const labelId = `settings-group-${at}`;
          return (
            <div
              key={group.title}
              className="settings-group"
              role="group"
              aria-labelledby={labelId}
            >
              <div id={labelId} className="settings-group-title">
                {t(group.title)}
              </div>
              <ul>
                {group.rows.map((row) => (
                  <li key={row.screen}>
                    <a href={`#/settings/${row.screen}`} aria-current={id === row.screen}>
                      {t(row.title)}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <p id="settings-phone-only" className="note">
          {t('connectPage.settings.phoneOnlyLine')}
        </p>
      </nav>
      <div id="settings-pane" className="settings-form">
        <SettingsBody shown={pane(id)} screen={id} reads={reads} transfer={transfer} />
      </div>
    </section>
  );
}

function SettingsBody({
  shown,
  screen,
  reads,
  transfer,
}: {
  shown: Pane;
  screen: string | null;
  reads: Readonly<SettingsReads>;
  transfer: PageProps;
}) {
  const { t } = useTranslation();
  // The top bar names the pane, so the crumb above it reads Settings and the title reads the pane.
  usePageName(
    shown.kind === 'readable' || shown.kind === 'phone'
      ? t(shown.title)
      : shown.kind === 'unknown'
        ? t('connectPage.settings.notOnBrowser')
        : null
  );
  if (shown.kind === 'readable' && screen === IMPORT_EXPORT_SCREEN) {
    return (
      <>
        <h3 id="settings-title" className="panel-title">
          {t(shown.title)}
        </h3>
        <ImportPane
          upload={transfer.snapshot.upload}
          notice={transfer.snapshot.writeNotice}
          importArchive={transfer.session.importArchive}
          stopImport={transfer.session.stopImport}
          confirmImport={transfer.session.confirmImport}
        />
        <ExportPane
          libraryExport={transfer.snapshot.libraryExport}
          exportLibrary={async (options) => {
            const day = exportDay(new Date());
            // The save picker needs the click, so the file is chosen before the phone is asked.
            const sink = await openSink(exportFileName(options.form, day)).catch(() => null);
            if (sink) await transfer.session.exportLibrary(options, sink);
          }}
        />
      </>
    );
  }
  if (shown.kind === 'readable' && screen === DETECTION_SCREEN) {
    return (
      <>
        <h2 id="settings-title" className="panel-title">
          {t(shown.title)}
        </h2>
        <DetectionPane />
      </>
    );
  }
  if (shown.kind === 'readable' && screen === LINK_SCREEN) {
    return (
      <>
        <h2 id="settings-title" className="panel-title">
          {t(shown.title)}
        </h2>
        <LinkPane session={transfer.session} />
      </>
    );
  }
  if (shown.kind === 'readable' && screen === GARMIN_SCREEN) {
    return (
      <>
        <h2 id="settings-title" className="panel-title">
          {t(shown.title)}
        </h2>
        <GarminPane />
      </>
    );
  }
  if (shown.kind === 'readable' && screen === THRESHOLDS_SCREEN) {
    return (
      <>
        <h2 id="settings-title" className="panel-title">
          {t(shown.title)}
        </h2>
        <ThresholdsPane />
      </>
    );
  }
  if (shown.kind === 'readable') {
    return (
      <>
        <h2 id="settings-title" className="panel-title">
          {t(shown.title)}
        </h2>
        {shown.note ? <p className="note">{t(shown.note)}</p> : null}
        {screen && readsScreen(screen) ? <ScreenReadout screen={screen} reads={reads} /> : null}
      </>
    );
  }
  if (shown.kind === 'phone') {
    return (
      <>
        <h2 id="settings-title" className="panel-title">
          {t(shown.title)}
        </h2>
        <p>{t(shown.why)}</p>
        <p className="note">{t('connectPage.settings.openOnPhone')}</p>
      </>
    );
  }
  if (shown.kind === 'unknown') {
    return (
      <>
        <h2 id="settings-title" className="panel-title">
          {t('connectPage.settings.notOnBrowser')}
        </h2>
        <p>{t('connectPage.settings.notOnBrowserBody')}</p>
      </>
    );
  }
  return (
    <div className="settings-landing">
      <h2 id="settings-title" className="panel-title">
        {t('connectPage.settings.pick')}
      </h2>
      <p className="note">{t(PANE_NOTE)}</p>
      <Panel label={t('connectPage.settings.profile')}>
        <h3>{t('connectPage.settings.profile')}</h3>
        <Profile reads={reads} />
      </Panel>
      <Panel label={t('connectPage.settings.libraryStatus')}>
        <h3>{t('connectPage.settings.libraryStatus')}</h3>
        <LibraryStatus reads={reads} />
      </Panel>
    </div>
  );
}

export function SettingsPage(props: PageProps) {
  const { route } = props;
  const { reads, errors, loading, retry } = useSettingsReads();
  const { t } = useTranslation();
  const first = Object.values(errors)[0];
  return (
    <>
      {first && Object.keys(reads).length === 0 ? (
        <ReadNotice
          error={first}
          subject={t('connectPage.read.subject.settings')}
          onRetry={retry}
        />
      ) : null}
      {loading && Object.keys(reads).length === 0 && !first ? (
        <Skeleton lines={6} label={t('connectPage.read.loading')} />
      ) : null}
      <SettingsPane id={route.id} reads={reads} transfer={props} />
    </>
  );
}
