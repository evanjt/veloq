import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { elevation } from 'veloqrs';
import { holdKey } from '@/shared/format/downloadHold';
import { Button, Card, Dot, EmptyState, RowGroup, SectionTitle, Spinner, Stack } from '@/shared/ui';
import { useNetwork } from '@/shared/app/NetworkContext';
import { usePausedSync } from '@/shared/ui/StatusPills';
import { summariseBackgroundJobs } from '../lib/backgroundJobsSummary';
import { Icon } from '@/shared/ui/Icon';
import { getPhaseDisplayKey } from '@/features/routes';
import { formatClockOrDate, formatDayHeading } from '@/shared/format/format';
import { formatPercent } from '@/shared/format';
import type { TFunction } from 'i18next';
import type { FfiJobRunEntry, FfiRunningJob, FfiSourceKind } from 'veloqrs';
import {
  useBackgroundJobs,
  useBackgroundJobsActivity,
  type BackgroundJob,
  type BackgroundJobRun,
  type BackgroundJobId,
} from '@/features/settings/hooks/useBackgroundJobs';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';

const ICONS: Record<BackgroundJobId, React.ComponentProps<typeof MaterialCommunityIcons>['name']> =
  {
    detection: 'map-marker-path',
    elevationBackfill: 'terrain',
    cutover: 'autorenew',
    streamBackfill: 'chart-line',
    passRecount: 'counter',
  };

const TITLE_KEYS = {
  detection: 'backgroundJobs.detection',
  elevationBackfill: 'backgroundJobs.elevationBackfill',
  cutover: 'backgroundJobs.cutover',
  streamBackfill: 'settings.streamBackfill',
  passRecount: 'backgroundJobs.passRecount',
} as const satisfies Record<BackgroundJobId, string>;

/** Every job the engine records a run for, so a run of any of them is named in the history. */
const RUN_TITLE_KEYS = {
  ...TITLE_KEYS,
  sync: 'backgroundJobs.sync',
  libraryCheck: 'backgroundJobs.libraryCheck',
  partRepair: 'backgroundJobs.partRepair',
  temperatureBackfill: 'backgroundJobs.temperatureBackfill',
  partRederive: 'backgroundJobs.partRederive',
} as const;

function runTitle(t: TFunction, job: string): string {
  return job in RUN_TITLE_KEYS ? t(RUN_TITLE_KEYS[job as keyof typeof RUN_TITLE_KEYS]) : job;
}

/**
 * What a resting row rests on, per job.
 *
 * The count is not the same thing for each of them. The download counts tracks
 * it has yet to fetch, the stream pass counts activities owed a series,
 * detection counts activities it has never looked at, and
 * the rebuild is one unit of work that fetches nothing at all. One shared line
 * said "still to fetch" for all three, so a resting rebuild read "1 still to
 * fetch".
 */
const WAITING_KEYS = {
  detection: 'backgroundJobs.detectionWaiting',
  elevationBackfill: 'backgroundJobs.remaining',
  cutover: 'backgroundJobs.cutoverWaiting',
  streamBackfill: 'settings.streamBackfillOwed',
} as const satisfies Record<Exclude<BackgroundJobId, 'passRecount'>, string>;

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

/**
 * The detail line under a job's title: what it is doing, or what waits. Returns
 * null where the state alone is the whole line, since the tone label above it
 * already names that state.
 */
function useDetail(job: BackgroundJob): string | null {
  const { t } = useTranslation();

  // What a row owes: its count, then for the stream download the days the
  // engine paces it to. A day figure is never shown without the count it
  // belongs to.
  const owedParts = (): string[] => {
    // The recount is one-off and owes no count to rest on.
    if (job.id === 'passRecount' || job.remaining === null || job.remaining <= 0) return [];
    return [
      t(WAITING_KEYS[job.id], { count: job.remaining }),
      ...(job.pacedDays !== null
        ? [t('backgroundJobs.pacedOnCaps', { count: job.pacedDays })]
        : []),
    ];
  };

  if (job.stagedHistory && job.state !== 'running') {
    return t('backgroundJobs.cutoverJoining', job.stagedHistory);
  }

  if (job.state === 'running') {
    if (job.id === 'detection' && job.phase) {
      const phaseKey = getPhaseDisplayKey(job.phase);
      const phaseName = phaseKey ? t(phaseKey) : job.phase;
      return job.percent === null
        ? phaseName
        : `${phaseName} · ${t('backgroundJobs.progressPercent', {
            percent: formatPercent(job.percent, 0),
          })}`;
    }
    if (job.id === 'cutover' && job.phase) {
      const phaseKey = getPhaseDisplayKey(job.phase);
      return phaseKey ? t(phaseKey) : job.phase;
    }
    if (job.total > 0) {
      return t('backgroundJobs.progressCount', { completed: job.completed, total: job.total });
    }
    return null;
  }

  // A hold names who asked and until when, ahead of the engine's own
  // resume time: that time is a guess, this one is the wait in force.
  if (job.held && (job.state === 'waiting' || job.state === 'partial')) {
    return [
      ...owedParts(),
      t(holdKey(job.held.cause), {
        time: formatClockOrDate(job.held.until),
      }),
    ].join(' · ');
  }

  if (job.state === 'idle' && job.remaining !== null && job.remaining > 0) {
    return owedParts().join(' · ');
  }

  // A held download says what it owes and when it resumes. The copy names no
  // cause: the install's own request budget holds it far more often than
  // intervals.icu refuses it, and in that case nothing refused anything.
  if (job.state === 'waiting') {
    const parts = [
      ...owedParts(),
      job.resumesAt !== null
        ? t('backgroundJobs.resumesAt', { time: formatClockOrDate(job.resumesAt) })
        : null,
    ].filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(' · ') : null;
  }

  switch (job.state) {
    // Finished, stopped and paused rows are named by their tone label. A paused
    // download still shows what it owes, since the label does not say that.
    case 'complete':
    case 'failed':
      return null;
    case 'partial':
      return t('backgroundJobs.statePartial');
    case 'paused': {
      const owed = owedParts();
      return owed.length > 0 ? owed.join(' · ') : null;
    }
    default:
      return t('backgroundJobs.stateIdle');
  }
}

/**
 * A run's line: when it finished, how many it handled and what changed,
 * naming only the counts that are not zero. A complete run that changed
 * nothing says so; a run that did not finish says how it ended.
 */
function runLine(t: TFunction, job: string, run: BackgroundJobRun): string {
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

function useLastRunLine(job: BackgroundJob): string | null {
  const { t } = useTranslation();
  return job.lastRun ? runLine(t, job.id, job.lastRun) : null;
}

/** Whether a download has something to ask again: held back, or finished with some to retry. */
function canRetry(job: BackgroundJob): boolean {
  return (
    (job.id === 'elevationBackfill' || job.id === 'streamBackfill') &&
    (job.state === 'waiting' || job.state === 'partial')
  );
}

type JobTone = 'running' | 'finished' | 'paused' | 'waiting' | 'failed';

/**
 * The tone a job's state is drawn in: running, finished, paused, waiting, or
 * stopped early.
 */
function toneOf(job: BackgroundJob): JobTone {
  if (job.state === 'running') return 'running';
  if (summariseBackgroundJobs([job]).kind === 'failed') return 'failed';
  if (job.state === 'waiting' || job.held !== null) return 'waiting';
  if (job.state === 'paused') return 'paused';
  return 'finished';
}

const TONE_LABEL_KEYS = {
  running: 'backgroundJobs.stateRunning',
  finished: 'backgroundJobs.stateComplete',
  paused: 'backgroundJobs.statePaused',
  waiting: 'backgroundJobs.stateWaiting',
  failed: 'backgroundJobs.stateFailed',
} as const satisfies Record<JobTone, string>;

function JobRow({ job }: { job: BackgroundJob }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const detail = useDetail(job);
  const lastRun = useLastRunLine(job);

  const textPrimary = isDark ? colors.textOnFill : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const palette = isDark ? darkColors : colors;
  const danger = palette.errorText;
  const tone = toneOf(job);
  const toneInk = {
    running: palette.actionLink,
    finished: palette.successText,
    paused: textSecondary,
    waiting: palette.warningText,
    failed: palette.errorText,
  }[tone];

  return (
    <View style={styles.row} testID={`background-job-${job.id}`}>
      <Icon name={ICONS[job.id]} size={iconSize.md} color={textSecondary} />
      <View style={styles.rowText}>
        <Text style={[styles.title, { color: textPrimary }]}>{t(TITLE_KEYS[job.id])}</Text>
        <Stack row gap="xs" testID={`background-job-${job.id}-status`}>
          <Dot color={toneInk} />
          <Text style={[styles.detail, { color: toneInk }]}>{t(TONE_LABEL_KEYS[tone])}</Text>
        </Stack>
        {detail !== null ? (
          <Text
            style={[styles.detail, { color: job.state === 'failed' ? danger : textSecondary }]}
            testID={`background-job-${job.id}-detail`}
          >
            {detail}
          </Text>
        ) : null}
        {lastRun ? (
          <Text
            style={[styles.detail, { color: textSecondary }]}
            testID={`background-job-${job.id}-last-run`}
          >
            {lastRun}
          </Text>
        ) : null}
      </View>
      {job.state === 'running' ? (
        <Spinner label={t(TITLE_KEYS[job.id])} testID={`background-job-${job.id}-spinner`} />
      ) : null}
      {canRetry(job) ? (
        <Button
          testID={`background-job-${job.id}-retry`}
          label={t('backgroundJobs.retryNow')}
          onPress={() => {
            // The row reports the next pass itself, so a refused retry needs only a log line.
            try {
              elevation.retryDownloadsNow();
            } catch (e) {
              console.error('[Engine] retryDownloadsNow threw:', e);
            }
          }}
          disabled={job.held !== null}
          variant="ghost"
          size="sm"
        />
      ) : null}
    </View>
  );
}

/** Whether a job is working or owes work, which keeps it open on the jobs screen. */
function owes(job: BackgroundJob): boolean {
  // A held download is owed work even when its count cannot be read.
  return (
    job.state === 'running' ||
    job.state === 'waiting' ||
    job.stagedHistory !== null ||
    (job.remaining ?? 0) > 0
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

/** A run in flight that is not one of the five jobs above it: a sync or a library pass. */
function RunningRow({ running }: { running: FfiRunningJob }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const title = runTitle(t, running.job);
  return (
    <View style={styles.row} testID={`background-run-${running.job}`}>
      <Icon name="sync" size={iconSize.md} color={palette.textSecondary} />
      <View style={styles.rowText}>
        <Text style={[styles.title, { color: isDark ? colors.textOnFill : colors.textPrimary }]}>
          {title}
        </Text>
        <Stack row gap="xs">
          <Dot color={palette.actionLink} />
          <Text style={[styles.detail, { color: palette.actionLink }]}>
            {t('backgroundJobs.stateRunning')}
          </Text>
        </Stack>
        {running.total > 0 ? (
          <Text
            style={[styles.detail, { color: palette.textSecondary }]}
            testID={`background-run-${running.job}-detail`}
          >
            {t('backgroundJobs.progressCount', { completed: running.done, total: running.total })}
          </Text>
        ) : null}
      </View>
      <Spinner label={title} testID={`background-run-${running.job}-spinner`} />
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
    <View style={styles.row} testID={`background-history-${entry.id}`}>
      <Icon
        name={stopped ? 'alert-circle-outline' : 'check-circle-outline'}
        size={iconSize.md}
        color={ink}
      />
      <View style={styles.rowText}>
        <Text style={[styles.title, { color: isDark ? colors.textOnFill : colors.textPrimary }]}>
          {runTitle(t, entry.job)}
        </Text>
        <Text
          style={[styles.detail, { color: ink }]}
          testID={`background-history-${entry.id}-line`}
        >
          {runLine(t, entry.job, entry)}
        </Text>
      </View>
    </View>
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

/**
 * The jobs screen's body: what runs or is held now, then the dated history of
 * past runs, newest first.
 */
export function BackgroundJobsActivityBar() {
  const { offlineIndicator } = useNetwork();
  const paused = usePausedSync();
  const { running, history } = useBackgroundJobsActivity();
  return (
    <BackgroundJobsList
      jobs={useBackgroundJobs()}
      running={running}
      history={history}
      offline={offlineIndicator !== 'none'}
      paused={paused}
    />
  );
}

/** The list a set of jobs is drawn in, apart from the engine that reports them. */
export function BackgroundJobsList({
  jobs,
  running = [],
  history = [],
  offline = false,
  paused = null,
}: {
  jobs: readonly BackgroundJob[];
  running?: readonly FfiRunningJob[];
  history?: readonly FfiJobRunEntry[];
  offline?: boolean;
  paused?: { until: number; source: FfiSourceKind | null } | null;
}) {
  const { t } = useTranslation();
  const active = jobs.filter(owes);
  // The five jobs above draw their own progress, so only the runs they do not cover are added.
  const jobIds = new Set<string>(jobs.map((job) => job.id));
  const otherRuns = running.filter((entry) => !jobIds.has(entry.job));
  const hasNow = offline || paused !== null || active.length > 0 || otherRuns.length > 0;

  return (
    <View testID="background-jobs-activity" style={styles.frame}>
      {hasNow ? (
        <View style={styles.card}>
          <SectionTitle level="group" inset={false}>
            {t('backgroundJobs.now')}
          </SectionTitle>
          <Card variant="flat" padding="none">
            <RowGroup inset="edge">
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
              {otherRuns.map((entry) => (
                <RunningRow key={entry.job} running={entry} />
              ))}
              {active.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </RowGroup>
          </Card>
        </View>
      ) : (
        <EmptyState
          variant="inline"
          testID="background-jobs-empty"
          title={t('backgroundJobs.headerIdle')}
        />
      )}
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
