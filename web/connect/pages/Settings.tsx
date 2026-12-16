// Settings on the sectioned pattern: the section list at the left and the shown section beside it,
// each readable section a card of form rows showing the phone's values. `#/settings` opens on the
// first section.

import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useThemeChoice, type ThemeChoice } from '../appearance';
import { LANGUAGE_NAMES, chooseLanguage } from '../i18n';
import { usePageActionsRegistered } from '../paletteActions';
import { useSingleKeyShortcuts } from '../shortcuts';
import { useCollapsedChoice } from '../shell/Sidebar';
import { DetectionPane } from '../DetectionPane';
import { EquipmentPane } from '../EquipmentPane';
import { ThresholdsPane } from '../ThresholdsPane';
import { DevicesPane } from '../DevicesPane';
import {
  DETECTION_SCREEN,
  EQUIPMENT_SCREEN,
  PREFERENCE_SCREENS,
  LINK_SCREEN,
  KEPT_LABELS,
  SCREEN_SETTINGS,
  SETTINGS_SECTIONS,
  SETTING_ROWS,
  THIS_BROWSER_SCREEN,
  THRESHOLDS_SCREEN,
  matchCounts,
  searchRows,
  settingRowHref,
  type SettingRow,
  pane,
  paneControls,
  isPreferenceScreen,
  metricNameKey,
  preferenceNameKey,
  readsScreen,
  shownSection,
  type Pane,
  type PreferenceScreen,
} from '../settings';
import { useSportName } from '../names';
import { usePageName } from '../shell/pageName';
import { ReadNotice } from '../shell/StatePanes';
import { Facts } from '../settingsParts';
import { useSettingsReads, type SettingsReads } from '../settingsReads';
import {
  Card as Panel,
  EmptyState,
  SectionList,
  SegmentedControl,
  Select,
  Skeleton,
  Switch,
  TextField,
  WriteReason,
} from '../ui';
import { LinkPane } from '../LinkPane';
import { useSavedWrite } from '../useSavedWrite';
import type { PageProps } from './types';

/** A section's card: its name as the pane's one heading, then its rows. */
function SectionCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel label={title} className="settings-card">
      <h2 id="settings-title" className="panel-title">
        {title}
      </h2>
      {children}
    </Panel>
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
    <>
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
            <li
              key={control.key}
              id={`setting-row-${SETTING_ROWS.find((row) => row.key === control.key)?.id ?? control.key}`}
              tabIndex={-1}
              className="settings-row"
              data-kit={control.kind === 'choice' ? undefined : 'field'}
              data-beside={control.kind === 'choice' ? undefined : true}
            >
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
                  <span className="settings-label" data-field-label>
                    {label}
                  </span>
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
    </>
  );
}

/**
 * What the phone holds for a readable screen, read-only, or nothing when the
 * page does not read that screen's values.
 */
function ScreenReadout({
  screen,
  reads,
  connected,
  onUnlink,
}: {
  screen: string;
  reads: Readonly<SettingsReads>;
  connected: boolean;
  onUnlink?: (alsoPhone: boolean) => void;
}) {
  if (isPreferenceScreen(screen)) return <Preferences screen={screen} reads={reads} />;
  if (screen in SCREEN_SETTINGS) return <SettingControls screen={screen} reads={reads} />;
  if (screen === 'linked-devices') {
    return (
      <DevicesPane
        answer={reads['status.linkedDevices']}
        connected={connected}
        onUnlink={onUnlink}
      />
    );
  }
  return null;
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

/** Where a row is kept, in words. */
function KeptNote({ row }: { row: SettingRow }) {
  const { t } = useTranslation();
  return (
    <span id={`kept-${row.id}`} className="settings-kept">
      {t('connectPage.settings.kept.label', { place: t(KEPT_LABELS[row.kept]) })}
    </span>
  );
}

/** The four choices this browser keeps, each through the owner that writes its one key. */
function ThisBrowserPane() {
  const { t, i18n } = useTranslation();
  const [theme, chooseTheme] = useThemeChoice();
  const [shortcuts, setShortcuts] = useSingleKeyShortcuts();
  const [collapsed, setCollapsed] = useCollapsedChoice();
  const rowOf = (id: string) => SETTING_ROWS.find((row) => row.id === id) as SettingRow;
  const rows = (id: string, label: string, control: ReactNode) => (
    <li id={`setting-row-${id}`} tabIndex={-1} className="settings-row">
      <span className="settings-label" data-field-label>
        {label}
      </span>
      {control}
      <KeptNote row={rowOf(id)} />
    </li>
  );
  return (
    <>
      <p className="note">{t('connectPage.settings.browser.note')}</p>
      <ul id="settings-rows" className="settings-list">
        {rows(
          'theme',
          t('connectPage.settings.values.theme'),
          <SegmentedControl<ThemeChoice>
            hideLabel
            id="browser-theme"
            label={t('connectPage.settings.values.theme')}
            value={theme}
            options={[
              { value: 'system', label: t('connectPage.settings.options.system') },
              { value: 'light', label: t('connectPage.settings.options.light') },
              { value: 'dark', label: t('connectPage.settings.options.dark') },
            ]}
            onChange={chooseTheme}
          />
        )}
        {rows(
          'language',
          t('connectPage.settings.values.language'),
          <Select
            hideLabel
            id="browser-language"
            label={t('connectPage.settings.values.language')}
            value={i18n.language}
            options={Object.entries(LANGUAGE_NAMES).map(([value, label]) => ({ value, label }))}
            onChange={(tag) => void chooseLanguage(i18n, tag)}
          />
        )}
        {rows(
          'shortcuts',
          t('connectPage.settings.browser.shortcuts'),
          <Switch
            id="browser-shortcuts"
            label={t('connectPage.settings.browser.shortcuts')}
            checked={shortcuts}
            onChange={setShortcuts}
          />
        )}
        {rows(
          'sidebar',
          t('connectPage.settings.browser.sidebar'),
          <Switch
            id="browser-sidebar"
            label={t('connectPage.settings.browser.sidebar')}
            checked={collapsed}
            onChange={setCollapsed}
          />
        )}
      </ul>
    </>
  );
}

/** Each row's label and value as the page shows them, for the search to read. */
function useRowWords(reads: Readonly<SettingsReads>) {
  const { t, i18n } = useTranslation();
  const [theme] = useThemeChoice();
  const [shortcuts] = useSingleKeyShortcuts();
  const [collapsed] = useCollapsedChoice();
  const onOff = (on: boolean) =>
    t(on ? 'connectPage.settings.search.on' : 'connectPage.settings.search.off');
  return (row: SettingRow): { label: string; value: string | null } => {
    const label = t(row.label);
    switch (row.id) {
      case 'theme':
        return { label, value: t(`connectPage.settings.options.${theme}`) };
      case 'language':
        return {
          label,
          value: LANGUAGE_NAMES[i18n.language as keyof typeof LANGUAGE_NAMES] ?? i18n.language,
        };
      case 'shortcuts':
        return { label, value: onOff(shortcuts) };
      case 'sidebar':
        return { label, value: onOff(collapsed) };
      default: {
        const control = paneControls('display-settings', reads['settings.get']).find(
          (candidate) => candidate.key === row.key
        );
        if (!control?.value) return { label, value: null };
        const option =
          control.kind === 'choice' && control.options.find((o) => o.value === control.value);
        return { label, value: option ? t(option.label) : control.value };
      }
    }
  };
}

/** The rows a search found, each with its value, where it is kept and a link to its section. */
function SearchResults({
  rows,
  words,
}: {
  rows: readonly SettingRow[];
  words: (row: SettingRow) => { label: string; value: string | null };
}) {
  const { t } = useTranslation();
  if (rows.length === 0) {
    return (
      <div id="settings-no-match">
        <EmptyState
          title={t('connectPage.settings.search.noMatch')}
          detail={t('connectPage.settings.search.noMatchDetail')}
        />
      </div>
    );
  }
  return (
    <ul
      id="settings-results"
      className="settings-list"
      aria-label={t('connectPage.settings.search.results')}
    >
      {rows.map((row) => {
        const { label, value } = words(row);
        return (
          <li key={row.id} id={`setting-row-${row.id}`} className="settings-row">
            <span className="settings-label">{label}</span>
            <span className="settings-value">{value ?? t('connectPage.settings.notSet')}</span>
            <KeptNote row={row} />
            <a href={settingRowHref(row)}>{t('connectPage.settings.search.open')}</a>
          </li>
        );
      })}
    </ul>
  );
}

/** Settings as the section list on the left and the shown section on the right. */
function SettingsPane({
  id,
  focusRow,
  reads,
  transfer,
}: {
  id: string | null;
  /** The row an address asked to open focused, if any. */
  focusRow: string | null;
  reads: Readonly<SettingsReads>;
  transfer: PageProps;
}) {
  const { t } = useTranslation();
  const screen = shownSection(id);
  const [query, setQuery] = useState('');
  const words = useRowWords(reads);
  const searching = query.trim() !== '';
  const found = searchRows(query, words);
  const counts = matchCounts(found);
  usePageActionsRegistered([
    {
      id: 'settings-search',
      label: t('connectPage.settings.search.label'),
      run: () => document.getElementById('settings-search')?.focus(),
    },
  ]);
  useEffect(() => {
    if (!focusRow) return;
    const target =
      document.getElementById(`setting-row-${focusRow}`) ??
      document.getElementById('settings-title');
    target?.focus();
  }, [screen, focusRow]);
  return (
    <section id="settings" className="settings-page">
      <div className="settings-side">
        <TextField
          id="settings-search"
          type="search"
          label={t('connectPage.settings.search.label')}
          value={query}
          onChange={setQuery}
        />
        <SectionList
          id="settings-list"
          label={t('connectPage.screens.settings')}
          sections={SETTINGS_SECTIONS.map((row) => ({
            href: `#/settings/${row.screen}`,
            label: searching ? `${t(row.title)} (${counts[row.screen] ?? 0})` : t(row.title),
          }))}
          current={`#/settings/${screen}`}
          foot={
            <p id="settings-phone-only" className="note">
              {t('connectPage.settings.phoneOnlyLine')}
            </p>
          }
        />
      </div>
      <div id="settings-pane" className="settings-form">
        {searching ? (
          <SearchResults rows={found} words={words} />
        ) : (
          <SettingsBody
            shown={pane(screen)}
            screen={screen}
            named={id !== null && id !== ''}
            reads={reads}
            transfer={transfer}
          />
        )}
      </div>
    </section>
  );
}

function SettingsBody({
  shown,
  screen,
  named,
  reads,
  transfer,
}: {
  shown: Pane;
  screen: string;
  /** Whether the address names the section; `#/settings` keeps the page's own title. */
  named: boolean;
  reads: Readonly<SettingsReads>;
  transfer: PageProps;
}) {
  const { t } = useTranslation();
  // The top bar names the section, so the crumb above it reads Settings and the title the section.
  usePageName(
    !named
      ? null
      : shown.kind === 'readable' || shown.kind === 'phone'
        ? t(shown.title)
        : t('connectPage.settings.notOnBrowser')
  );
  if (shown.kind === 'readable' && screen === THIS_BROWSER_SCREEN) {
    return (
      <>
        <h2 id="settings-title" tabIndex={-1} className="panel-title">
          {t(shown.title)}
        </h2>
        <ThisBrowserPane />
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
  if (shown.kind === 'readable' && screen === EQUIPMENT_SCREEN) {
    return (
      <>
        <h2 id="settings-title" className="panel-title">
          {t(shown.title)}
        </h2>
        <EquipmentPane route={transfer.route} />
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
        {shown.note ? <p className="note">{t(shown.note)}</p> : null}
        <SectionCard title={t(shown.title)}>
          {readsScreen(screen) ? (
            <ScreenReadout
              screen={screen}
              reads={reads}
              connected={transfer.snapshot.state.name === 'connected'}
              onUnlink={transfer.session.unlink}
            />
          ) : null}
        </SectionCard>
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
  return (
    <>
      <h2 id="settings-title" className="panel-title">
        {t('connectPage.settings.notOnBrowser')}
      </h2>
      <p>{t('connectPage.settings.notOnBrowserBody')}</p>
    </>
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
      <SettingsPane
        id={route.id}
        focusRow={route.query.find(([name]) => name === 'row')?.[1] ?? null}
        reads={reads}
        transfer={props}
      />
    </>
  );
}
