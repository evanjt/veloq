import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { routeFromData } from '@/shared/app/entryRoutes';
import {
  Card,
  Dot,
  EmptyState,
  ProgressBar,
  Row,
  RowGroup,
  SectionTitle,
  Stack,
} from '@/shared/ui';
import { useNetwork } from '@/shared/app/NetworkContext';
import { usePausedSync } from '@/shared/ui/StatusPills';
import { Icon } from '@/shared/ui/Icon';
import { formatClockOrDate, formatDayHeading } from '@/shared/format/format';
import type { ParseKeys, TFunction } from 'i18next';
import {
  FfiJobGroup,
  FfiJobState,
  FfiJobWait_Tags,
  type FfiDailyLimit,
  type FfiJobRow,
  type FfiJobRunEntry,
  type FfiSourceKind,
} from 'veloqrs';
import { useJobsList } from '@/features/settings/hooks/useBackgroundJobs';
import type { BackgroundJobToken } from '@/shared/native/backgroundJobTokens.generated';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';

type JobIcon = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

/** What a job's row and its page show for that job. */
export interface JobPresentation {
  /** The glyph the job is drawn with. */
  icon: JobIcon;
  /** The key of the plain title. */
  title: ParseKeys;
  /** The key of the sentence its page says the job is for. */
  purpose: ParseKeys;
}

/**
 * Each job the engine runs, keyed on its token. One entry holds all three, so a job
 * shows the same title, glyph and purpose on its row, its history line and its page.
 */
export const JOB_PRESENTATION: Record<BackgroundJobToken, JobPresentation> = {
  detection: {
    icon: 'map-marker-path',
    title: 'backgroundJobs.jobTitle.detection',
    purpose: 'backgroundJobs.page.purpose.detection',
  },
  elevationBackfill: {
    icon: 'terrain',
    title: 'backgroundJobs.jobTitle.elevationBackfill',
    purpose: 'backgroundJobs.page.purpose.elevationBackfill',
  },
  streamBackfill: {
    icon: 'chart-line',
    title: 'backgroundJobs.jobTitle.streamBackfill',
    purpose: 'backgroundJobs.page.purpose.streamBackfill',
  },
  cutover: {
    icon: 'autorenew',
    title: 'backgroundJobs.jobTitle.cutover',
    purpose: 'backgroundJobs.page.purpose.cutover',
  },
  passRecount: {
    icon: 'counter',
    title: 'backgroundJobs.jobTitle.passRecount',
    purpose: 'backgroundJobs.page.purpose.passRecount',
  },
  libraryCheck: {
    icon: 'database-check-outline',
    title: 'backgroundJobs.jobTitle.libraryCheck',
    purpose: 'backgroundJobs.page.purpose.libraryCheck',
  },
  partRepair: {
    icon: 'wrench-outline',
    title: 'backgroundJobs.jobTitle.partRepair',
    purpose: 'backgroundJobs.page.purpose.partRepair',
  },
  temperatureBackfill: {
    icon: 'thermometer',
    title: 'backgroundJobs.jobTitle.temperatureBackfill',
    purpose: 'backgroundJobs.page.purpose.temperatureBackfill',
  },
  rederive: {
    icon: 'database-refresh-outline',
    title: 'backgroundJobs.jobTitle.partRederive',
    purpose: 'backgroundJobs.page.purpose.partRederive',
  },
  sync: {
    icon: 'sync',
    title: 'backgroundJobs.jobTitle.sync',
    purpose: 'backgroundJobs.page.purpose.sync',
  },
  originalFiles: {
    icon: 'folder-download-outline',
    title: 'backgroundJobs.jobTitle.originalFiles',
    purpose: 'backgroundJobs.page.purpose.originalFiles',
  },
  garminPull: {
    icon: 'watch',
    title: 'backgroundJobs.jobTitle.garminPull',
    purpose: 'backgroundJobs.page.purpose.garminPull',
  },
  collectionImport: {
    icon: 'folder-plus-outline',
    title: 'backgroundJobs.jobTitle.collectionImport',
    purpose: 'backgroundJobs.page.purpose.collectionImport',
  },
  backup: {
    icon: 'backup-restore',
    title: 'backgroundJobs.jobTitle.backup',
    purpose: 'backgroundJobs.page.purpose.backup',
  },

  trackDownload: {
    icon: 'cloud-download-outline',
    title: 'backgroundJobs.jobTitle.trackDownload',
    purpose: 'backgroundJobs.page.purpose.trackDownload',
  },
  activityRefetch: {
    icon: 'refresh',
    title: 'backgroundJobs.jobTitle.activityRefetch',
    purpose: 'backgroundJobs.page.purpose.activityRefetch',
  },
  recordingUpload: {
    icon: 'cloud-upload-outline',
    title: 'backgroundJobs.jobTitle.recordingUpload',
    purpose: 'backgroundJobs.page.purpose.recordingUpload',
  },
  heatmapTiles: {
    icon: 'fire',
    title: 'backgroundJobs.jobTitle.heatmapTiles',
    purpose: 'backgroundJobs.page.purpose.heatmapTiles',
  },
  newGround: {
    icon: 'map-marker-plus-outline',
    title: 'backgroundJobs.jobTitle.newGround',
    purpose: 'backgroundJobs.page.purpose.newGround',
  },
  offlineMap: {
    icon: 'map-outline',
    title: 'backgroundJobs.jobTitle.offlineMap',
    purpose: 'backgroundJobs.page.purpose.offlineMap',
  },
  routeGrouping: {
    icon: 'sitemap-outline',
    title: 'backgroundJobs.jobTitle.routeGrouping',
    purpose: 'backgroundJobs.page.purpose.routeGrouping',
  },
  gpxExport: {
    icon: 'file-export-outline',
    title: 'backgroundJobs.jobTitle.gpxExport',
    purpose: 'backgroundJobs.page.purpose.gpxExport',
  },
};

const UNKNOWN_ICON: JobIcon = 'cog-outline';

/** The table entry for a token, or undefined for one this app does not know. */
function presentationOf(token: string): JobPresentation | undefined {
  return Object.hasOwn(JOB_PRESENTATION, token)
    ? JOB_PRESENTATION[token as BackgroundJobToken]
    : undefined;
}

/** The glyph of a job by its token. A token this app does not know gets the generic glyph. */
export function jobIcon(token: string): JobIcon {
  return presentationOf(token)?.icon ?? UNKNOWN_ICON;
}

/** The key of the sentence saying what a job is for, or null for a token this app does not know. */
export function jobPurposeKey(token: string): ParseKeys | null {
  return presentationOf(token)?.purpose ?? null;
}

/**
 * The title of a job by its token. A token this app does not know reads as a
 * generic job, never as the token itself.
 */
export function jobTitle(t: TFunction, token: string): string {
  const title = presentationOf(token)?.title;
  return title === undefined ? t('backgroundJobs.jobTitle.unknown') : t(title);
}

/** The route of a job's own page. */
export function jobPath(token: string) {
  return routeFromData({ pathname: '/background-jobs/[job]', params: { job: token } });
}

/** What a run's items are called, per job. A job not listed counts activities. */
const HANDLED_KEYS: Record<string, 'backgroundJobs.lastRunSections' | undefined> = {
  cutover: 'backgroundJobs.lastRunSections',
  passRecount: 'backgroundJobs.lastRunSections',
};

/** How a run that did not complete ended. A complete run says nothing more. */
const OUTCOME_KEYS: Record<
  string,
  | 'backgroundJobs.statePartial'
  | 'backgroundJobs.stateFailed'
  | 'backgroundJobs.statePaused'
  | 'backgroundJobs.stateWaiting'
  | 'backgroundJobs.lastRunStopped'
  | undefined
> = {
  partial: 'backgroundJobs.statePartial',
  // Held by the request budget or a refusal, with the rest owed and resumed by
  // the engine, so it is not a run that ended with some to retry.
  deferred: 'backgroundJobs.stateWaiting',
  failed: 'backgroundJobs.stateFailed',
  paused: 'backgroundJobs.statePaused',
  stopped: 'backgroundJobs.lastRunStopped',
};

/** The fields of a finished run the line reads. */
interface RunSummary {
  finishedAt: number;
  outcome: string;
  handled: number;
  added: number;
  changed: number;
  retired: number;
  failed: number;
}

/**
 * A run's line: when it finished, how many it handled and what changed,
 * naming only the counts that are not zero. A complete run that changed
 * nothing says so; a run that did not finish says how it ended.
 */
export function runLine(t: TFunction, job: string, run: RunSummary): string {
  const parts = [formatClockOrDate(run.finishedAt)];
  const outcome = OUTCOME_KEYS[run.outcome];
  if (outcome) parts.push(t(outcome));
  if (run.handled > 0) {
    parts.push(t(HANDLED_KEYS[job] ?? 'backgroundJobs.lastRunActivities', { count: run.handled }));
  }
  const changes = [
    run.added > 0 ? t('backgroundJobs.lastRunAdded', { count: run.added }) : null,
    run.changed > 0 ? t('backgroundJobs.lastRunChanged', { count: run.changed }) : null,
    run.retired > 0 ? t('backgroundJobs.lastRunRetired', { count: run.retired }) : null,
    run.failed > 0 ? t('backgroundJobs.lastRunFailed', { count: run.failed }) : null,
  ].filter((change): change is string => change !== null);
  if (changes.length > 0) {
    parts.push(changes.join(', '));
  } else if (run.outcome === 'complete') {
    parts.push(t('backgroundJobs.lastRunNoChange'));
  }
  return parts.join(' · ');
}

export const STATE_WORD_KEYS = {
  [FfiJobState.Running]: 'backgroundJobs.row.running',
  [FfiJobState.Waiting]: 'backgroundJobs.row.waiting',
  [FfiJobState.Paused]: 'backgroundJobs.row.paused',
  [FfiJobState.Done]: 'backgroundJobs.row.done',
  [FfiJobState.Failed]: 'backgroundJobs.row.failed',
  [FfiJobState.Held]: 'backgroundJobs.row.held',
  [FfiJobState.Idle]: 'backgroundJobs.row.idle',
} as const satisfies Record<FfiJobState, string>;

/** The line saying what a resting job waits on, or null when it waits on nothing. */
export function waitLine(t: TFunction, row: FfiJobRow, dailyLimit: FfiDailyLimit | undefined) {
  const wait = row.waitsOn;
  const time = (epochMs: number | undefined) =>
    epochMs === undefined ? null : formatClockOrDate(epochMs);
  switch (wait.tag) {
    case FfiJobWait_Tags.Network:
      return t('backgroundJobs.row.waitNetwork');
    case FfiJobWait_Tags.DailyShare: {
      const until = time(row.untilMs ?? dailyLimit?.resetsAtMs);
      return until === null
        ? t('backgroundJobs.row.waitDailyShareNoTime')
        : t('backgroundJobs.row.waitDailyShare', { time: until });
    }
    case FfiJobWait_Tags.Upstream: {
      const until = time(row.untilMs);
      return until === null
        ? t('backgroundJobs.row.waitUpstreamNoTime')
        : t('backgroundJobs.heldByUpstream', { time: until });
    }
    case FfiJobWait_Tags.SharedPool: {
      const until = time(row.untilMs);
      return until === null
        ? t('backgroundJobs.row.waitPoolNoTime')
        : t('backgroundJobs.heldForPool', { time: until });
    }
    case FfiJobWait_Tags.AnotherJob:
      return t('backgroundJobs.row.waitJob', { job: jobTitle(t, wait.inner.job) });
    case FfiJobWait_Tags.Athlete:
      return t('backgroundJobs.row.waitAthlete');
    default:
      return null;
  }
}

const GROUP_TITLES = {
  [FfiJobGroup.SyncAndDownloads]: 'backgroundJobs.group.syncAndDownloads',
  [FfiJobGroup.SectionsAndRoutes]: 'backgroundJobs.group.sectionsAndRoutes',
  [FfiJobGroup.LibraryUpkeep]: 'backgroundJobs.group.libraryUpkeep',
  [FfiJobGroup.Maps]: 'backgroundJobs.group.maps',
  [FfiJobGroup.BackupsAndExports]: 'backgroundJobs.group.backupsAndExports',
} as const satisfies Record<FfiJobGroup, ParseKeys>;

const GROUP_IDS = {
  [FfiJobGroup.SyncAndDownloads]: 'syncAndDownloads',
  [FfiJobGroup.SectionsAndRoutes]: 'sectionsAndRoutes',
  [FfiJobGroup.LibraryUpkeep]: 'libraryUpkeep',
  [FfiJobGroup.Maps]: 'maps',
  [FfiJobGroup.BackupsAndExports]: 'backupsAndExports',
} as const satisfies Record<FfiJobGroup, string>;

/** The rows in the order the engine gave them, split into runs of one group. */
function groupRows(rows: readonly FfiJobRow[]): { group: FfiJobGroup; rows: FfiJobRow[] }[] {
  const groups: { group: FfiJobGroup; rows: FfiJobRow[] }[] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last?.group === row.group) last.rows.push(row);
    else groups.push({ group: row.group, rows: [row] });
  }
  return groups;
}

/**
 * One job as a row: its icon and plain title, its state as a word, with a dot
 * unless it is a wait the engine resumes by itself, a bar and its count when it
 * counts, what it waits on, and a chevron. The row opens the job's own page.
 */
function JobRowView({
  row,
  dailyLimit,
}: {
  row: FfiJobRow;
  dailyLimit: FfiDailyLimit | undefined;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const title = jobTitle(t, row.job);
  const stateWord = t(STATE_WORD_KEYS[row.state]);
  const ink = {
    [FfiJobState.Running]: palette.actionLink,
    [FfiJobState.Waiting]: palette.textSecondary,
    [FfiJobState.Paused]: palette.textSecondary,
    [FfiJobState.Done]: palette.successText,
    [FfiJobState.Failed]: palette.errorText,
    [FfiJobState.Held]: palette.warningText,
    [FfiJobState.Idle]: palette.textSecondary,
  }[row.state];
  const wait = row.state === FfiJobState.Running ? null : waitLine(t, row, dailyLimit);
  const id = `background-job-${row.job}`;
  // A wait the athlete cannot act on is neutral text with its until line, and no dot.
  const dot = row.state === FfiJobState.Waiting ? null : <Dot color={ink} testID={`${id}-dot`} />;

  return (
    <Row
      testID={id}
      icon={jobIcon(row.job)}
      behaviour="navigate"
      accessibilityLabel={`${title}, ${stateWord}`}
      onPress={() => navigateTo(jobPath(row.job))}
    >
      <View style={styles.rowText}>
        <Text style={[styles.title, { color: isDark ? colors.textOnFill : colors.textPrimary }]}>
          {title}
        </Text>
        <Stack row gap="xs" testID={`${id}-status`}>
          {dot}
          <Text style={[styles.detail, { color: ink }]}>{stateWord}</Text>
        </Stack>
        {row.total > 0 ? (
          <>
            <ProgressBar
              done={row.done}
              total={row.total}
              testID={`${id}-bar`}
              fillTestID={`${id}-bar-fill`}
              label={title}
            />
            <Text style={[styles.detail, { color: palette.textSecondary }]} testID={`${id}-detail`}>
              {t('backgroundJobs.progressCount', { completed: row.done, total: row.total })}
            </Text>
          </>
        ) : null}
        {row.state === FfiJobState.Failed && row.failedActivities > 0 ? (
          <Text style={[styles.detail, { color: palette.errorText }]} testID={`${id}-errors`}>
            {t('backgroundJobs.withErrors', { count: row.failedActivities })}
          </Text>
        ) : null}
        {wait !== null ? (
          <Text style={[styles.detail, { color: palette.textSecondary }]} testID={`${id}-wait`}>
            {wait}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

/** Whether a run ended without finishing what it set out to do. */
function endedEarly(outcome: string): boolean {
  return outcome === 'failed' || outcome === 'stopped';
}

/** The glyph a finished run is drawn with: a check, or a warning when it ended early. */
export function runGlyph(outcome: string): {
  icon: 'alert-circle-outline' | 'check-circle-outline';
  iconTone: 'warning' | undefined;
} {
  return endedEarly(outcome)
    ? { icon: 'alert-circle-outline', iconTone: 'warning' }
    : { icon: 'check-circle-outline', iconTone: undefined };
}

/** A row for a state that is not a job: offline, or a paused sync. */
function NoticeRow({
  testID,
  icon,
  title,
  detail,
}: {
  testID: string;
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  title: string;
  detail: string;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  return (
    <View style={styles.row} testID={testID}>
      <Icon name={icon} size={iconSize.md} color={palette.warningText} />
      <View style={styles.rowText}>
        <Text style={[styles.title, { color: isDark ? colors.textOnFill : colors.textPrimary }]}>
          {title}
        </Text>
        <Text style={[styles.detail, { color: palette.textSecondary }]}>{detail}</Text>
      </View>
    </View>
  );
}

function HistoryRow({ entry }: { entry: FfiJobRunEntry }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const stopped = endedEarly(entry.outcome);
  const ink = stopped ? palette.errorText : palette.textSecondary;
  const glyph = runGlyph(entry.outcome);
  return (
    <Row
      testID={`background-history-${entry.id}`}
      icon={glyph.icon}
      iconTone={glyph.iconTone}
      behaviour="navigate"
      accessibilityLabel={`${jobTitle(t, entry.job)}, ${runLine(t, entry.job, entry)}`}
      onPress={() => navigateTo(jobPath(entry.job))}
    >
      <View style={styles.rowText}>
        <Text style={[styles.title, { color: isDark ? colors.textOnFill : colors.textPrimary }]}>
          {jobTitle(t, entry.job)}
        </Text>
        <Text
          style={[styles.detail, { color: ink }]}
          testID={`background-history-${entry.id}-line`}
        >
          {runLine(t, entry.job, entry)}
        </Text>
      </View>
    </Row>
  );
}

/** One day's rows, led by the first, which names the day. */
interface JobDay {
  first: FfiJobRunEntry;
  entries: FfiJobRunEntry[];
}

/** The rows of one day under its heading, in the order given. */
function groupByDay(history: readonly FfiJobRunEntry[]): JobDay[] {
  const days: JobDay[] = [];
  let heading: string | null = null;
  for (const entry of history) {
    const day = formatDayHeading(entry.finishedAt);
    const last = days[days.length - 1];
    if (day !== heading || last === undefined) {
      days.push({ first: entry, entries: [entry] });
      heading = day;
    } else {
      last.entries.push(entry);
    }
  }
  return days;
}

/** A titled card of rows. */
function JobsGroup({
  title,
  testID,
  children,
}: {
  title: string;
  testID?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.card}>
      <SectionTitle level="group" inset={false} {...(testID ? { testID } : {})}>
        {title}
      </SectionTitle>
      <Card variant="flat" padding="none">
        <RowGroup inset="edge">{children}</RowGroup>
      </Card>
    </View>
  );
}

/**
 * The jobs screen's body: every job the engine runs under its group heading,
 * in the order the engine gives them, then the dated history of past runs, newest first.
 */
export function BackgroundJobsActivityBar() {
  const { offlineIndicator } = useNetwork();
  const paused = usePausedSync();
  const { rows, dailyLimit, history } = useJobsList({ live: true });
  return (
    <BackgroundJobsList
      rows={rows}
      dailyLimit={dailyLimit}
      history={history}
      offline={offlineIndicator !== 'none'}
      paused={paused}
    />
  );
}

/** The list a set of job rows is drawn in, apart from the engine that reports them. */
export function BackgroundJobsList({
  rows,
  dailyLimit,
  history = [],
  offline = false,
  paused = null,
}: {
  rows: readonly FfiJobRow[];
  dailyLimit?: FfiDailyLimit | undefined;
  history?: readonly FfiJobRunEntry[];
  offline?: boolean;
  paused?: { until: number; source: FfiSourceKind | null } | null;
}) {
  const { t } = useTranslation();
  const hasNow = offline || paused !== null;

  return (
    <View testID="background-jobs-activity" style={styles.frame}>
      {hasNow ? (
        <JobsGroup title={t('backgroundJobs.now')}>
          {offline ? (
            <NoticeRow
              key="offline"
              testID="background-jobs-offline"
              icon="cloud-off-outline"
              title={t('backgroundJobs.headerOffline')}
              detail={t('backgroundJobs.offlineDetail')}
            />
          ) : null}
          {paused !== null && !offline ? (
            <NoticeRow
              key="paused"
              testID="background-jobs-paused"
              icon="timer-sand"
              title={t('backgroundJobs.headerPaused', {
                time: formatClockOrDate(paused.until),
              })}
              detail={t('emptyState.syncError.pausedDetail')}
            />
          ) : null}
        </JobsGroup>
      ) : null}
      {groupRows(rows).map(({ group, rows: members }) => (
        <JobsGroup
          key={group}
          testID={`background-jobs-group-${GROUP_IDS[group]}`}
          title={t(GROUP_TITLES[group])}
        >
          {members.map((row) => (
            <JobRowView key={row.job} row={row} dailyLimit={dailyLimit} />
          ))}
        </JobsGroup>
      ))}
      {rows.length === 0 && !hasNow ? (
        <EmptyState
          variant="inline"
          testID="background-jobs-empty"
          title={t('backgroundJobs.headerIdle')}
        />
      ) : null}
      {history.length > 0 ? (
        <View testID="background-jobs-history">
          <SectionTitle level="section">{t('backgroundJobs.history')}</SectionTitle>
          {groupByDay(history).map((day) => (
            <View key={day.first.id} style={styles.card}>
              <SectionTitle
                level="group"
                inset={false}
                testID={`background-history-day-${day.first.id}`}
              >
                {formatDayHeading(day.first.finishedAt)}
              </SectionTitle>
              <Card variant="flat" padding="none">
                <RowGroup inset="edge">
                  {day.entries.map((entry) => (
                    <HistoryRow key={entry.id} entry={entry} />
                  ))}
                </RowGroup>
              </Card>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: layout.minTapTarget,
  },
  card: {
    marginBottom: spacing.sm,
  },
  rowText: {
    flex: 1,
    gap: spacing.xxs,
  },
  title: {
    ...typography.body,
  },
  detail: {
    ...typography.bodySmall,
  },
});
