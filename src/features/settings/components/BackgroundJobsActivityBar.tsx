import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { elevation, FfiHoldCause } from 'veloqrs';
import { Button, Card, CollapsibleSection, Dot, EmptyState, RowGroup, Spinner } from '@/shared/ui';
import { summariseBackgroundJobs } from '../lib/backgroundJobsSummary';
import { Icon } from '@/shared/ui/Icon';
import { getPhaseDisplayKey } from '@/features/routes';
import { formatClockOrDate } from '@/shared/format/format';
import { formatPercent } from '@/shared/format';
import {
  useBackgroundJobs,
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

/** What a run's items are called, per job. */
const HANDLED_KEYS = {
  detection: 'backgroundJobs.lastRunActivities',
  elevationBackfill: 'backgroundJobs.lastRunActivities',
  cutover: 'backgroundJobs.lastRunSections',
  streamBackfill: 'backgroundJobs.lastRunActivities',
  passRecount: 'backgroundJobs.lastRunSections',
} as const satisfies Record<BackgroundJobId, string>;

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
 * The job's last run: when it finished, how many it handled and what changed,
 * naming only the counts that are not zero. A complete run that changed
 * nothing says so; a run that did not finish says how it ended.
 */
function useLastRunLine(job: BackgroundJob): string | null {
  const { t } = useTranslation();
  const run: BackgroundJobRun | null = job.lastRun;
  if (!run) return null;

  const parts = [formatClockOrDate(run.finishedAt)];
  const outcome = OUTCOME_KEYS[run.outcome];
  if (outcome) parts.push(t(outcome));
  if (run.handled > 0) {
    parts.push(t(HANDLED_KEYS[job.id], { count: run.handled }));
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
        <View style={styles.status} testID={`background-job-${job.id}-status`}>
          <Dot color={toneInk} />
          <Text style={[styles.detail, { color: toneInk }]}>{t(TONE_LABEL_KEYS[tone])}</Text>
        </View>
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

/** The copy for a hold, naming whoever asked for the wait. The install's own share is what remains. */
function holdKey(
  cause: FfiHoldCause
): 'backgroundJobs.heldByUpstream' | 'backgroundJobs.heldForPool' | 'backgroundJobs.heldByBudget' {
  switch (cause) {
    case FfiHoldCause.Upstream:
      return 'backgroundJobs.heldByUpstream';
    case FfiHoldCause.Pool:
      return 'backgroundJobs.heldForPool';
    default:
      return 'backgroundJobs.heldByBudget';
  }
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

/**
 * The jobs screen's body: jobs working or owing work are listed open, and
 * the jobs that only have a past run sit folded underneath.
 */
export function BackgroundJobsActivityBar() {
  const { t } = useTranslation();
  const jobs = useBackgroundJobs();
  const [pastOpen, setPastOpen] = useState(false);
  const active = jobs.filter(owes);
  const past = jobs.filter((job) => !owes(job) && job.lastRun !== null);

  return (
    <View testID="background-jobs-activity" style={styles.frame}>
      {active.length > 0 ? (
        <View style={styles.card}>
          <Card variant="flat" padding="none">
            <RowGroup inset="edge">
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
      {past.length > 0 ? (
        <Card variant="flat" padding="none">
          <CollapsibleSection
            testID="background-jobs-activity-toggle"
            title={t('backgroundJobs.pastRuns')}
            value={String(past.length)}
            expanded={pastOpen}
            onToggle={setPastOpen}
          >
            <RowGroup inset="edge">
              {past.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </RowGroup>
          </CollapsibleSection>
        </Card>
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
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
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
