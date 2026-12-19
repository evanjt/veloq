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
import type { TFunction } from 'i18next';
import {
  FfiJobState,
  FfiJobWait_Tags,
  type FfiDailyLimit,
  type FfiJobRow,
  type FfiJobRunEntry,
  type FfiSourceKind,
} from 'veloqrs';
import { useJobsList } from '@/features/settings/hooks/useBackgroundJobs';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';

type JobIcon = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

/** The glyph each job the engine runs is drawn with. */
export const JOB_ICONS: Record<string, JobIcon> = {
  detection: 'map-marker-path',
  elevationBackfill: 'terrain',
  streamBackfill: 'chart-line',
  cutover: 'autorenew',
  passRecount: 'counter',
  libraryCheck: 'database-check-outline',
  partRepair: 'wrench-outline',
  temperatureBackfill: 'thermometer',
  partRederive: 'database-refresh-outline',
  sync: 'sync',
  originalFiles: 'folder-download-outline',
  garminPull: 'watch',
  collectionImport: 'folder-plus-outline',
  backup: 'backup-restore',
};

const UNKNOWN_ICON: JobIcon = 'cog-outline';

/** The plain title of each job the engine runs. */
const JOB_TITLE_KEYS = {
  detection: 'backgroundJobs.jobTitle.detection',
  elevationBackfill: 'backgroundJobs.jobTitle.elevationBackfill',
  streamBackfill: 'backgroundJobs.jobTitle.streamBackfill',
  cutover: 'backgroundJobs.jobTitle.cutover',
  passRecount: 'backgroundJobs.jobTitle.passRecount',
  libraryCheck: 'backgroundJobs.jobTitle.libraryCheck',
  partRepair: 'backgroundJobs.jobTitle.partRepair',
  temperatureBackfill: 'backgroundJobs.jobTitle.temperatureBackfill',
  partRederive: 'backgroundJobs.jobTitle.partRederive',
  rederive: 'backgroundJobs.jobTitle.partRederive',
  sync: 'backgroundJobs.jobTitle.sync',
  originalFiles: 'backgroundJobs.jobTitle.originalFiles',
  garminPull: 'backgroundJobs.jobTitle.garminPull',
  collectionImport: 'backgroundJobs.jobTitle.collectionImport',
  backup: 'backgroundJobs.jobTitle.backup',
} as const;

/**
 * The title of a job by its token. A token this app does not know reads as a
 * generic job, never as the token itself.
 */
export function jobTitle(t: TFunction, token: string): string {
  return Object.hasOwn(JOB_TITLE_KEYS, token)
    ? t(JOB_TITLE_KEYS[token as keyof typeof JOB_TITLE_KEYS])
    : t('backgroundJobs.jobTitle.unknown');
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

/** Whether a job is working now, which lifts it under the Now heading. */
function isActive(row: FfiJobRow): boolean {
  return row.state === FfiJobState.Running;
}

/**
 * One job as a row: its icon and plain title, its state as a dot and a word,
 * a bar and its count when it counts, what it waits on, and a chevron. The
 * row opens the job's own page.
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
    [FfiJobState.Waiting]: palette.warningText,
    [FfiJobState.Paused]: palette.textSecondary,
    [FfiJobState.Done]: palette.successText,
    [FfiJobState.Failed]: palette.errorText,
    [FfiJobState.Held]: palette.warningText,
    [FfiJobState.Idle]: palette.textSecondary,
  }[row.state];
  const wait = row.state === FfiJobState.Running ? null : waitLine(t, row, dailyLimit);
  const id = `background-job-${row.job}`;

  return (
    <Row
      testID={id}
      icon={JOB_ICONS[row.job] ?? UNKNOWN_ICON}
      behaviour="navigate"
      accessibilityLabel={`${title}, ${stateWord}`}
      onPress={() => navigateTo(jobPath(row.job))}
    >
      <View style={styles.rowText}>
        <Text style={[styles.title, { color: isDark ? colors.textOnFill : colors.textPrimary }]}>
          {title}
        </Text>
        <Stack row gap="xs" testID={`${id}-status`}>
          <Dot color={ink} />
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
  return (
    <Row
      testID={`background-history-${entry.id}`}
      icon={stopped ? 'alert-circle-outline' : 'check-circle-outline'}
      iconTone={stopped ? 'warning' : undefined}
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
function JobsGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      <SectionTitle level="group" inset={false}>
        {title}
      </SectionTitle>
      <Card variant="flat" padding="none">
        <RowGroup inset="edge">{children}</RowGroup>
      </Card>
    </View>
  );
}

/**
 * The jobs screen's body: every job the engine runs, those working now first,
 * then the dated history of past runs, newest first.
 */
export function BackgroundJobsActivityBar() {
  const { offlineIndicator } = useNetwork();
  const paused = usePausedSync();
  const { rows, dailyLimit, history } = useJobsList();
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
  const active = rows.filter(isActive);
  const rest = rows.filter((row) => !isActive(row));
  const hasNow = offline || paused !== null || active.length > 0;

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
          {active.map((row) => (
            <JobRowView key={row.job} row={row} dailyLimit={dailyLimit} />
          ))}
        </JobsGroup>
      ) : null}
      {rest.length > 0 ? (
        <JobsGroup title={t(hasNow ? 'backgroundJobs.otherJobs' : 'backgroundJobs.jobs')}>
          {rest.map((row) => (
            <JobRowView key={row.job} row={row} dailyLimit={dailyLimit} />
          ))}
        </JobsGroup>
      ) : null}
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
