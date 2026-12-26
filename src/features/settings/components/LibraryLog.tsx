import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native-paper';
import type { ParseKeys, TFunction } from 'i18next';
import {
  FfiLogFilter,
  FfiLogSource,
  settings,
  type FfiLogCursor,
  type FfiLogEntry,
  type FfiLogQuery,
} from 'veloqrs';

import { useTheme } from '@/shared/app';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { navigateTo } from '@/shared/app/navigation';
import { routeFromData } from '@/shared/app/entryRoutes';
import { useSetOwnParams } from '@/shared/app/useSetOwnParams';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import {
  EmptyState,
  Row,
  RowGroup,
  ScreenSafeAreaView,
  ScreenScrollView,
  SectionTitle,
  SwitchRow,
  ToggleButtonRow,
} from '@/shared/ui';
import { formatClockAt, formatFullDate, formatFullDateWithWeekday } from '@/shared/format/format';
import { getIntlLocale } from '@/shared/format/locale';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { FitText } from '@/shared/ui/FitText';
import { jobPath, jobTitle, runLine } from './BackgroundJobsActivityBar';
import { SettingsCard } from './SettingsCard';

/** The filters in the order the chips list them, each with the token the route carries. */
const FILTERS = [
  ['all', FfiLogFilter.All],
  ['sections', FfiLogFilter.Sections],
  ['routes', FfiLogFilter.Routes],
  ['activities', FfiLogFilter.Activities],
  ['downloads', FfiLogFilter.Downloads],
  ['backups', FfiLogFilter.Backups],
  ['problems', FfiLogFilter.Problems],
] as const;

type FilterToken = (typeof FILTERS)[number][0];

function isFilterToken(token: string | undefined): token is FilterToken {
  return FILTERS.some(([listed]) => listed === token);
}

/** What happened to a section, route or activity, in one word. */
function changeWord(t: TFunction, kind: string): string {
  switch (kind) {
    case 'formed':
    case 'baseline':
      return t('backgroundJobs.log.change.new');
    case 'named':
      return t('backgroundJobs.log.change.renamed');
    case 'merged':
    case 'dissolved':
    case 'superseded':
    case 'disabled':
    case 'deleted':
      return t('backgroundJobs.log.change.retired');
    case 'removed':
      return t('backgroundJobs.log.change.removed');
    case 'returned':
    case 'restored':
      return t('backgroundJobs.log.change.returned');
    default:
      return t('backgroundJobs.log.change.changed');
  }
}

const CAUSE_KEYS: Partial<Record<string, ParseKeys>> = {
  launch: 'backgroundJobs.log.cause.launch',
  foreground: 'backgroundJobs.log.cause.foreground',
  pull: 'backgroundJobs.log.cause.pull',
  navigation: 'backgroundJobs.log.cause.navigation',
  schedule: 'backgroundJobs.log.cause.schedule',
};

const LIBRARY_KEYS: Partial<Record<string, ParseKeys>> = {
  upgrade: 'backgroundJobs.log.event.upgrade',
  restore: 'backgroundJobs.log.event.restore',
  clear: 'backgroundJobs.log.event.clear',
};

const INSIGHT_REASON_KEYS: Partial<Record<string, ParseKeys>> = {
  hidden_category: 'backgroundJobs.log.insightReason.hidden_category',
  too_old: 'backgroundJobs.log.insightReason.too_old',
  category_cap: 'backgroundJobs.log.insightReason.category_cap',
  surface_cap: 'backgroundJobs.log.insightReason.surface_cap',
  story_cap: 'backgroundJobs.log.insightReason.story_cap',
  covered_by_record: 'backgroundJobs.log.insightReason.covered_by_record',
  covered_by_story: 'backgroundJobs.log.insightReason.covered_by_story',
  shown: 'backgroundJobs.log.insightReason.shown',
};

/** What an entry is: the job that ran, the section, route or activity it is about, or the event. */
function entryTitle(t: TFunction, entry: FfiLogEntry): string {
  switch (entry.source) {
    case FfiLogSource.Run:
      return jobTitle(t, entry.run?.job ?? '');
    case FfiLogSource.Section:
      return entry.name ?? t('backgroundJobs.log.source.section');
    case FfiLogSource.Route:
      return entry.name ?? t('backgroundJobs.log.source.route');
    case FfiLogSource.Activity:
      return entry.name ?? t('backgroundJobs.log.source.activity');
    case FfiLogSource.RemoteWrite:
      return t('backgroundJobs.log.source.remoteWrite');
    case FfiLogSource.Push:
      return t('backgroundJobs.log.source.push');
    case FfiLogSource.GarminCheck:
      return t('backgroundJobs.log.source.garminCheck');
    case FfiLogSource.Rebuild:
      return t('backgroundJobs.log.source.rebuild');
    case FfiLogSource.Library:
      return t(LIBRARY_KEYS[entry.kind] ?? 'backgroundJobs.log.event.unknown');
    default:
      return t('backgroundJobs.log.source.insight');
  }
}

/** The line under an entry's title: what it changed, in the units the engine names. */
function entryDetail(t: TFunction, entry: FfiLogEntry): string {
  switch (entry.source) {
    case FfiLogSource.Run: {
      const run = entry.run;
      if (run === undefined || entry.units === undefined) return '';
      const touched = entry.sections + entry.routes;
      const first =
        entry.name === undefined
          ? null
          : touched > 1
            ? t('backgroundJobs.log.nameAndMore', { name: entry.name, count: touched - 1 })
            : `${entry.name}, ${changeWord(t, entry.kind)}`;
      const counts = runLine(t, entry.units, run, run.job).split(' · ').slice(1).join(', ');
      const cause = run.cause !== undefined ? CAUSE_KEYS[run.cause] : undefined;
      return [first, counts, cause !== undefined ? t(cause) : null]
        .filter((part): part is string => part !== null && part !== '')
        .join(', ');
    }
    case FfiLogSource.Section:
    case FfiLogSource.Route:
    case FfiLogSource.Activity:
      return changeWord(t, entry.kind);
    case FfiLogSource.RemoteWrite:
      return entry.detail ?? '';
    case FfiLogSource.Push: {
      const said = entry.problem
        ? t('backgroundJobs.log.failed')
        : entry.kind === 'posted'
          ? t('backgroundJobs.log.pushPosted')
          : t('backgroundJobs.log.pushQuiet');
      return entry.name !== undefined ? `${entry.name}, ${said}` : said;
    }
    case FfiLogSource.GarminCheck:
      if (entry.problem) return t('backgroundJobs.log.failed');
      return entry.activities > 0
        ? t('backgroundJobs.log.garminNew', { count: entry.activities })
        : t('backgroundJobs.log.nothingNew');
    case FfiLogSource.Rebuild:
      return '';
    case FfiLogSource.Library:
      return entry.fromVersion !== undefined && entry.toVersion !== undefined
        ? t('backgroundJobs.log.upgradeDetail', { from: entry.fromVersion, to: entry.toVersion })
        : '';
    default: {
      const reason = INSIGHT_REASON_KEYS[entry.kind];
      return reason === undefined ? '' : t(reason);
    }
  }
}

/** Where pressing an entry goes, or undefined for an entry that opens nothing. */
function entryPress(
  entry: FfiLogEntry,
  openDetail: ReturnType<typeof useOpenDetail>
): (() => void) | undefined {
  const opens = entry.opens;
  switch (entry.source) {
    case FfiLogSource.Run: {
      const run = entry.run;
      if (run === undefined) return undefined;
      return () =>
        navigateTo(
          routeFromData({
            pathname: '/background-jobs/[job]/runs/[id]',
            params: { job: run.job, id: String(run.id) },
          })
        );
    }
    case FfiLogSource.Section:
      return opens === undefined
        ? undefined
        : () => openDetail({ kind: 'section', id: opens, params: {} });
    case FfiLogSource.Route:
      return opens === undefined
        ? undefined
        : () => openDetail({ kind: 'route', id: opens, params: {} });
    case FfiLogSource.Activity:
    case FfiLogSource.Push:
      return opens === undefined
        ? undefined
        : () => openDetail({ kind: 'activity', id: opens, params: {} });
    case FfiLogSource.GarminCheck:
      return () => navigateTo(jobPath('garminPull'));
    case FfiLogSource.Rebuild:
      return () => navigateTo(jobPath('libraryCheck'));
    default:
      return undefined;
  }
}

/** The heading a day's entries sit under: today, yesterday, or the date. */
function dayHeading(t: TFunction, at: number, now: Date): string {
  const day = new Date(at);
  if (day.toDateString() === now.toDateString()) return t('time.today');
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day.toDateString() === yesterday.toDateString()) return t('time.yesterday');
  return formatFullDateWithWeekday(day);
}

/** The entries split into days, newest first, in the order the engine gives them. */
function byDay(entries: readonly FfiLogEntry[]): { day: string; entries: FfiLogEntry[] }[] {
  const days: { day: string; entries: FfiLogEntry[] }[] = [];
  for (const entry of entries) {
    const day = new Date(entry.at).toDateString();
    const last = days.at(-1);
    if (last !== undefined && last.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

function LogRow({ entry }: { entry: FfiLogEntry }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const openDetail = useOpenDetail();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const testID = `library-log-${entry.source}-${entry.id}`;
  const time = formatClockAt(new Date(entry.at), getIntlLocale());
  const title = entryTitle(t, entry);
  const detail = entryDetail(t, entry);
  const onPress = entryPress(entry, openDetail);
  const text = (
    <View style={styles.rowText}>
      <FitText style={styles.value}>{`${time} ${title}`}</FitText>
      {detail !== '' ? (
        <Text style={[styles.detail, secondary]} testID={`${testID}-detail`}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
  const glyph = entry.problem
    ? { icon: 'alert-circle-outline' as const, iconTone: 'warning' as const }
    : {};
  // An entry whose subject the library no longer holds is plain text, with nothing to open.
  if (onPress === undefined) {
    return (
      <Row testID={testID} {...glyph}>
        {text}
      </Row>
    );
  }
  return (
    <Row
      testID={testID}
      {...glyph}
      behaviour="navigate"
      accessibilityLabel={[time, title, detail].filter(Boolean).join(', ')}
      onPress={onPress}
    >
      {text}
    </Row>
  );
}

/**
 * The full log: everything the engine did, newest first, by day. The filter travels in the
 * route, so a job's page opens it on that job's runs. Entries that changed nothing are behind
 * a switch, off at first, and older entries come a page at a time.
 */
export function LibraryLog({ filter, job }: { filter?: string; job?: string }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const setParams = useSetOwnParams();
  const token: FilterToken = isFilterToken(filter) ? filter : 'all';
  const [showQuiet, setShowQuiet] = useState(false);
  const query = useMemo<FfiLogQuery>(
    () => ({
      filter: FILTERS.find(([listed]) => listed === token)?.[1] ?? FfiLogFilter.All,
      showQuiet,
      ...(job !== undefined && job !== '' ? { job } : {}),
    }),
    [token, job, showQuiet]
  );
  const key = `${token}:${job ?? ''}:${String(showQuiet)}`;
  const readEngine = useEngineRead(['activities', 'sections', 'groups'], [key]);
  const first = useMemo(
    () => readEngine(() => settings.getLibraryLog(query, undefined)),
    [readEngine, query]
  );
  const [older, setOlder] = useState<{
    key: string;
    entries: FfiLogEntry[];
    next: FfiLogCursor | undefined;
  } | null>(null);
  const held = older?.key === key ? older : null;
  const entries = [...(first?.entries ?? []), ...(held?.entries ?? [])];
  const next = held !== null ? held.next : first?.next;
  const showOlder = () => {
    if (next === undefined) return;
    const page = settings.getLibraryLog(query, next);
    if (page === undefined) return;
    setOlder({ key, entries: [...(held?.entries ?? []), ...page.entries], next: page.next });
  };
  const now = new Date();
  const beginsAt = first?.beginsAt;

  return (
    <ScreenSafeAreaView testID="library-log-screen">
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <View style={styles.section}>
          <ToggleButtonRow
            testID="library-log-filters"
            layout="hug"
            value={token}
            onValueChange={(chosen) => setParams({ filter: chosen === 'all' ? undefined : chosen })}
            options={FILTERS.map(([listed]) => ({
              value: listed,
              label: t(`backgroundJobs.log.filter.${listed}`),
              testID: `library-log-filter-${listed}`,
            }))}
          />
        </View>
        {job !== undefined && job !== '' ? (
          <SettingsCard>
            <RowGroup inset="edge">
              <Row
                testID="library-log-job"
                behaviour="act"
                accessibilityLabel={t('backgroundJobs.log.everyJob')}
                value={jobTitle(t, job)}
                onPress={() => setParams({ job: undefined })}
              >
                <Text style={styles.value}>{t('backgroundJobs.log.everyJob')}</Text>
              </Row>
            </RowGroup>
          </SettingsCard>
        ) : null}
        <SettingsCard>
          <SwitchRow
            testID="library-log-quiet"
            title={t('backgroundJobs.log.showQuiet')}
            value={showQuiet}
            onValueChange={setShowQuiet}
          />
        </SettingsCard>
        {entries.length === 0 ? (
          <EmptyState
            variant="inline"
            testID="library-log-empty"
            title={t('backgroundJobs.log.empty')}
          />
        ) : (
          byDay(entries).map(({ day, entries: onDay }) => (
            <View key={day} testID={`library-log-day-${day}`}>
              <SectionTitle level="group">{dayHeading(t, onDay[0]?.at ?? 0, now)}</SectionTitle>
              <SettingsCard>
                <RowGroup inset="edge">
                  {onDay.map((entry) => (
                    <LogRow key={`${entry.source}-${entry.id}`} entry={entry} />
                  ))}
                </RowGroup>
              </SettingsCard>
            </View>
          ))
        )}
        {next !== undefined ? (
          <SettingsCard>
            <RowGroup inset="edge">
              <Row
                testID="library-log-older"
                behaviour="act"
                accessibilityLabel={t('backgroundJobs.log.showOlder')}
                onPress={showOlder}
              >
                <Text style={styles.value}>{t('backgroundJobs.log.showOlder')}</Text>
              </Row>
            </RowGroup>
          </SettingsCard>
        ) : null}
        <Text style={[styles.note, secondary]} testID="library-log-begins">
          {[
            beginsAt !== undefined
              ? t('backgroundJobs.log.begins', { date: formatFullDate(new Date(beginsAt)) })
              : null,
            t('backgroundJobs.log.restoreStartsAgain'),
          ]
            .filter(Boolean)
            .join(' ')}
        </Text>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: layout.screenPadding, marginBottom: spacing.md },
  value: { ...typography.body },
  detail: { ...typography.caption },
  rowText: { flex: 1 },
  note: { ...typography.caption, marginHorizontal: layout.screenPadding, marginTop: spacing.md },
});
