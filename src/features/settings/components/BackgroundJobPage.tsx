import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Stack as RouterStack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native-paper';
import type { TFunction } from 'i18next';
import {
  FfiJobCommandOutcome_Tags,
  FfiJobControl,
  FfiJobState,
  FfiJobWait_Tags,
  settings,
  type FfiControlReason,
  type FfiJobDetail,
  type FfiJobDetailRun,
} from 'veloqrs';

import { useTheme } from '@/shared/app';
import { openExplainer } from '@/shared/app/explainer';
import { navigateTo } from '@/shared/app/navigation';
import { routeFromData } from '@/shared/app/entryRoutes';
import {
  Button,
  Card,
  EmptyState,
  ProgressBar,
  Row,
  RowGroup,
  ScreenSafeAreaView,
  ScreenScrollView,
  SectionTitle,
} from '@/shared/ui';
import {
  formatClockOrDate,
  formatDuration,
  formatFileSize,
  formatFullDate,
} from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { formatPullMonth } from '@/shared/net/garminPullKey';
import { holdKey } from '@/shared/format/downloadHold';
import { confirmAction } from '@/shared/ui/dialog';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { useJobDetail } from '../hooks/useBackgroundJobs';
import { useGarminAccountShown } from '../lib/experimental';
import { JOB_ERROR_REASONS, jobErrorToken } from '../lib/jobErrorReasons';
import { JobControls } from './JobControls';
import {
  JOB_ICONS,
  STATE_WORD_KEYS,
  jobPath,
  jobTitle,
  runLine,
  waitLine,
} from './BackgroundJobsActivityBar';

/** Cancelling these throws a run's work away, so it asks first; the message says what is lost. */
const DISCARDING_CANCEL = {
  detection: 'backgroundJobs.controls.confirm.detection',
  backup: 'backgroundJobs.controls.confirm.backup',
} as const;

/** The sentence saying what each job the app knows is for. */
const PURPOSE_KEYS = {
  detection: 'backgroundJobs.page.purpose.detection',
  elevationBackfill: 'backgroundJobs.page.purpose.elevationBackfill',
  streamBackfill: 'backgroundJobs.page.purpose.streamBackfill',
  cutover: 'backgroundJobs.page.purpose.cutover',
  passRecount: 'backgroundJobs.page.purpose.passRecount',
  libraryCheck: 'backgroundJobs.page.purpose.libraryCheck',
  partRepair: 'backgroundJobs.page.purpose.partRepair',
  temperatureBackfill: 'backgroundJobs.page.purpose.temperatureBackfill',
  partRederive: 'backgroundJobs.page.purpose.partRederive',
  rederive: 'backgroundJobs.page.purpose.partRederive',
  sync: 'backgroundJobs.page.purpose.sync',
  originalFiles: 'backgroundJobs.page.purpose.originalFiles',
  garminPull: 'backgroundJobs.page.purpose.garminPull',
  collectionImport: 'backgroundJobs.page.purpose.collectionImport',
  backup: 'backgroundJobs.page.purpose.backup',
} as const;

/** The time left as the nearest whole unit, from the engine's seconds. */
function timeLeftLabel(t: TFunction, seconds: number): string {
  if (seconds >= 86400) {
    return t('backgroundJobs.page.timeLeftDays', { count: Math.round(seconds / 86400) });
  }
  if (seconds >= 3600) {
    return t('backgroundJobs.page.timeLeftHours', { count: Math.round(seconds / 3600) });
  }
  return t('backgroundJobs.page.timeLeftMinutes', { count: Math.max(1, Math.round(seconds / 60)) });
}

function Progress({ detail, title }: { detail: FfiJobDetail; title: string }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const { row, progress } = detail;
  const { current } = progress;
  const date = current?.startDate ? formatFullDate(current.startDate) : null;
  const inHand =
    current === undefined
      ? null
      : current.name && date
        ? t('backgroundJobs.page.inHand', { name: current.name, date })
        : (current.name ?? date);
  const secondary = { color: palette.textSecondary };
  const counts = progress.total > 0;
  const running = row.state === FfiJobState.Running;

  return (
    <View testID="background-job-progress" style={styles.section}>
      <SectionTitle level="section">{t('backgroundJobs.page.progress')}</SectionTitle>
      <Card variant="flat" padding="md">
        <Text style={styles.value} testID="background-job-state">
          {t(STATE_WORD_KEYS[row.state])}
        </Text>
        {counts ? (
          <>
            <ProgressBar done={progress.done} total={progress.total} label={title} />
            <Text style={[styles.detail, secondary]} testID="background-job-count">
              {t('backgroundJobs.progressCount', {
                completed: progress.done,
                total: progress.total,
              })}
            </Text>
          </>
        ) : null}
        {progress.percent !== undefined ? (
          <Text style={styles.value} testID="background-job-percent">
            {formatPercent(progress.percent)}
          </Text>
        ) : null}
        {running && inHand ? (
          <Text style={[styles.detail, secondary]} testID="background-job-current">
            {inHand}
          </Text>
        ) : null}
        {running && progress.ratePerMinute !== undefined ? (
          <Text style={[styles.detail, secondary]} testID="background-job-rate">
            {t('backgroundJobs.page.rate', { count: Math.round(progress.ratePerMinute) })}
          </Text>
        ) : null}
        {running && progress.secondsLeft !== undefined ? (
          <Text style={[styles.detail, secondary]} testID="background-job-time-left">
            {timeLeftLabel(t, progress.secondsLeft)}
          </Text>
        ) : null}
      </Card>
    </View>
  );
}

function Limits({ detail }: { detail: FfiJobDetail }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const { dailyShare, holdCause, holdUntilMs, waitsBehind } = detail.limits;

  return (
    <View testID="background-job-limits" style={styles.section}>
      <SectionTitle level="section">{t('backgroundJobs.page.limits')}</SectionTitle>
      <Card variant="flat" padding="md">
        {dailyShare ? (
          <View testID="background-job-share">
            <ProgressBar
              done={dailyShare.used}
              total={dailyShare.perDay}
              label={t('backgroundJobs.page.limits')}
            />
            <Text style={[styles.detail, secondary]}>
              {t('backgroundJobs.page.share', {
                used: dailyShare.used,
                perDay: dailyShare.perDay,
              })}
            </Text>
            <Text style={[styles.detail, secondary]}>
              {t('backgroundJobs.page.shareResets', {
                time: formatClockOrDate(dailyShare.resetsAtMs),
              })}
            </Text>
          </View>
        ) : null}
        {holdCause !== undefined && holdUntilMs !== undefined ? (
          <Text style={[styles.detail, secondary]} testID="background-job-hold">
            {t(holdKey(holdCause), { time: formatClockOrDate(holdUntilMs) })}
          </Text>
        ) : null}
      </Card>
      {waitsBehind ? (
        <RowGroup inset="edge">
          <Row
            testID="background-job-behind"
            icon={JOB_ICONS[waitsBehind] ?? 'cog-outline'}
            behaviour="navigate"
            accessibilityLabel={t('backgroundJobs.page.waitsBehind', {
              job: jobTitle(t, waitsBehind),
            })}
            onPress={() => navigateTo(jobPath(waitsBehind))}
          >
            <Text style={styles.value}>{jobTitle(t, waitsBehind)}</Text>
          </Row>
        </RowGroup>
      ) : null}
    </View>
  );
}

/** The errors still standing, a row a reason with its count, each opening the activities it affects. */
export function BackgroundJobErrors({
  job,
  failures,
}: {
  job: string;
  failures: FfiJobDetail['failures'];
}) {
  const { t } = useTranslation();
  return (
    <View testID="background-job-errors" style={styles.section}>
      <SectionTitle level="section">{t('backgroundJobs.errors.title')}</SectionTitle>
      <RowGroup inset="edge">
        {[...failures]
          .sort((a, b) => b.activities - a.activities)
          .map(({ reason, activities }) => {
            const token = jobErrorToken(reason);
            const sentence = t(JOB_ERROR_REASONS[token].key);
            return (
              <Row
                key={token}
                testID={`background-job-error-${token}`}
                behaviour="navigate"
                accessibilityLabel={sentence}
                value={String(activities)}
                onPress={() =>
                  navigateTo(
                    routeFromData({
                      pathname: '/background-jobs/[job]/errors/[reason]',
                      params: { job, reason: token },
                    })
                  )
                }
              >
                <Text style={styles.value}>{sentence}</Text>
              </Row>
            );
          })}
      </RowGroup>
    </View>
  );
}

function RunRow({ job, entry }: { job: string; entry: FfiJobDetailRun }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const id = `background-job-run-${entry.run.id}`;

  return (
    <Row testID={id}>
      <View style={styles.rowText}>
        <Text style={[styles.detail, secondary]}>{runLine(t, job, entry.run)}</Text>
        {entry.durationMs !== undefined ? (
          <Text style={[styles.detail, secondary]} testID={`${id}-duration`}>
            {t('backgroundJobs.page.runDuration', {
              time: formatDuration(entry.durationMs / 1000),
            })}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

/**
 * What the job's read says beyond its row: the line naming what it waits on,
 * the bytes a stream download owes, the Garmin pull's state and whether route
 * matching holds the elevation download.
 */
function Facts({ job, detail }: { job: string; detail: FfiJobDetail }) {
  const { t, i18n } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const { row, owedBytes, garminPull, routeMatchingOff, limits } = detail;
  const garminShown = useGarminAccountShown();

  const wait =
    row.waitsOn.tag === FfiJobWait_Tags.AnotherJob ? null : waitLine(t, row, limits.dailyShare);
  const owed =
    job === 'streamBackfill' && row.owed > 0
      ? owedBytes !== undefined && owedBytes > 0
        ? t('settings.streamBackfillOwedSized', {
            count: row.owed,
            size: formatFileSize(owedBytes),
          })
        : t('settings.streamBackfillOwed', { count: row.owed })
      : null;
  const pull =
    job === 'garminPull' && garminShown && garminPull !== undefined
      ? [
          t('garmin.pullStored', { count: garminPull.stored }),
          garminPull.reachedMonth
            ? t('garmin.pullReached', {
                month: formatPullMonth(garminPull.reachedMonth, i18n.language),
              })
            : null,
          garminPull.givenUp > 0 ? t('garmin.pullGivenUp', { count: garminPull.givenUp }) : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : null;
  const elevation = job === 'elevationBackfill';
  const routeOff = elevation && routeMatchingOff;
  const explainer = elevation && !routeMatchingOff && row.state !== FfiJobState.Done;

  const lines: [testID: string, text: string | null][] = [
    ['background-job-wait', wait],
    ['background-job-owed', owed],
    ['background-job-garmin-pull', pull],
    ['background-job-route-off', routeOff ? t('settings.elevationBackfillSwitchedOff') : null],
    ['background-job-explainer', explainer ? t('settings.elevationBackfillExplainer') : null],
  ];
  const drawn = lines.filter(([, text]) => text !== null && text !== '');
  if (drawn.length === 0) return null;
  return (
    <View style={styles.section}>
      {drawn.map(([testID, text]) => (
        <Text key={testID} style={[styles.detail, secondary]} testID={testID}>
          {text}
        </Text>
      ))}
    </View>
  );
}

/** One job's page, named by its token. */
export function BackgroundJobPage({ job }: { job: string }) {
  const { t } = useTranslation();
  const title = jobTitle(t, job);
  const { detail, reread } = useJobDetail(job);
  const [refused, setRefused] = useState<FfiControlReason | null>(null);

  const send = (control: FfiJobControl) => {
    const outcome = settings.jobCommand(job, control);
    setRefused(outcome?.tag === FfiJobCommandOutcome_Tags.Refused ? outcome.inner.reason : null);
    reread();
  };
  const onControl = (control: FfiJobControl) => {
    const question =
      control === FfiJobControl.CancelRun && Object.hasOwn(DISCARDING_CANCEL, job)
        ? DISCARDING_CANCEL[job as keyof typeof DISCARDING_CANCEL]
        : undefined;
    if (question === undefined) {
      send(control);
      return;
    }
    confirmAction({
      title: t('backgroundJobs.controls.confirm.title'),
      message: t(question),
      confirmLabel: t('backgroundJobs.controls.confirm.cancelRun'),
      cancelLabel: t('backgroundJobs.controls.confirm.keep'),
      destructive: true,
      onConfirm: () => send(control),
    });
  };
  const purposeKey = Object.hasOwn(PURPOSE_KEYS, job)
    ? PURPOSE_KEYS[job as keyof typeof PURPOSE_KEYS]
    : null;
  const progress = detail?.progress;
  const showProgress =
    detail !== undefined &&
    progress !== undefined &&
    (progress.total > 0 ||
      progress.percent !== undefined ||
      progress.current !== undefined ||
      detail.row.state === FfiJobState.Running);
  const limits = detail?.limits;
  const showLimits =
    limits !== undefined &&
    (limits.dailyShare !== undefined ||
      limits.holdCause !== undefined ||
      limits.waitsBehind !== undefined);

  return (
    <ScreenSafeAreaView testID="background-job-screen">
      <RouterStack.Screen options={{ title }} />
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <Text
          style={{ ...typography.screenTitle, marginHorizontal: layout.screenPadding }}
          testID="background-job-screen-title"
        >
          {title}
        </Text>
        {purposeKey !== null ? (
          <View style={styles.section}>
            <Text style={styles.value} testID="background-job-purpose">
              {t(purposeKey)}
            </Text>
            {job === 'elevationBackfill' ? (
              <Button
                testID="background-job-more"
                label={t('backgroundJobs.page.more')}
                variant="ghost"
                size="sm"
                icon="information-outline"
                onPress={() =>
                  openExplainer({
                    title: t('settings.elevationBackfillWhyTitle'),
                    body: t('settings.elevationBackfillWhyBody'),
                  })
                }
              />
            ) : null}
          </View>
        ) : (
          <EmptyState
            variant="inline"
            testID="background-job-empty"
            title={t('backgroundJobs.page.unknown')}
          />
        )}
        {detail ? <Facts job={job} detail={detail} /> : null}
        {detail ? (
          <JobControls
            row={detail.row}
            perDay={detail.limits.dailyShare?.perDay}
            refused={refused}
            onControl={onControl}
            onDismissRefusal={() => setRefused(null)}
          />
        ) : null}
        {showProgress && detail ? <Progress detail={detail} title={title} /> : null}
        {showLimits && detail ? <Limits detail={detail} /> : null}
        {detail && detail.failures.length > 0 ? (
          <BackgroundJobErrors job={job} failures={detail.failures} />
        ) : null}
        {detail && detail.runs.length > 0 ? (
          <View testID="background-job-runs" style={styles.section}>
            <SectionTitle level="section">{t('backgroundJobs.page.runs')}</SectionTitle>
            <RowGroup inset="edge">
              {detail.runs.map((entry) => (
                <RunRow key={entry.run.id} job={job} entry={entry} />
              ))}
            </RowGroup>
          </View>
        ) : null}
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: layout.screenPadding, marginTop: spacing.md },
  value: { ...typography.body },
  detail: { ...typography.caption },
  rowText: { flex: 1 },
});
