import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Stack as RouterStack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native-paper';
import type { TFunction } from 'i18next';
import {
  FfiJobCommandOutcome_Tags,
  FfiJobControl,
  FfiJobNeeds,
  FfiJobSource,
  FfiJobState,
  FfiJobWait_Tags,
  FfiLibraryCheckVerdict,
  settings,
  type FfiControlReason,
  type FfiJobDetail,
  type FfiJobDetailRun,
  type FfiJobUnits,
  type FfiLibraryCheckReport,
  type FfiLibraryRebuild,
} from 'veloqrs';

import { useTheme } from '@/shared/app';
import { openExplainer } from '@/shared/app/explainer';
import { navigateTo } from '@/shared/app/navigation';
import { routeFromData } from '@/shared/app/entryRoutes';
import {
  Button,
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
  formatEpochDayUtcWithYear,
  formatFullDate,
} from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { garminAutoSwapStoppedNotice } from '@/features/activity/light';
import { formatPullMonth } from '@/shared/net/garminPullKey';
import { getSetting } from '@/shared/storage';
import { GARMIN_SETTING_KEYS } from '../lib/garmin/garminConnector';
import { holdKey } from '@/shared/format/downloadHold';
import { confirmAction } from '@/shared/ui/dialog';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { useJobDetail } from '../hooks/useBackgroundJobs';
import { useGarminAccountShown } from '../lib/experimental';
import { JOB_ERROR_REASONS, jobErrorToken } from '../lib/jobErrorReasons';
import { sportName } from '@/features/fitness';
import { quarantineLossText } from '../lib/backup/quarantineNotice';
import { sendOwedAgain } from '../lib/autobackup/autoBackup';
import { runEndLine, runLeftLine } from '../lib/runEnd';
import { runPartLine } from '../lib/runPart';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { destinationNames } from '../lib/backup/destinationNames';
import { JobControls } from './JobControls';
import { openGarminConnector } from '../lib/openGarminConnector';
import { SettingsCard } from './SettingsCard';
import {
  STATE_WORD_KEYS,
  jobIcon,
  jobPath,
  jobPurposeKey,
  jobTitle,
  logPath,
  runGlyph,
  runLine,
  waitLine,
} from './BackgroundJobsActivityBar';

/** Cancelling these throws a run's work away, so it asks first; the message says what is lost. */
const DISCARDING_CANCEL = {
  detection: 'backgroundJobs.controls.confirm.detection',
  backup: 'backgroundJobs.controls.confirm.backup',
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
    <View testID="background-job-progress">
      <SectionTitle level="group">{t('backgroundJobs.page.progress')}</SectionTitle>
      <SettingsCard padding="md">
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
      </SettingsCard>
    </View>
  );
}

function Limits({ detail, waitShown }: { detail: FfiJobDetail; waitShown: boolean }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const { dailyShare, holdCause, holdUntilMs, waitsBehind } = detail.limits;

  return (
    <View testID="background-job-limits">
      <SectionTitle level="group">{t('backgroundJobs.page.limits')}</SectionTitle>
      <SettingsCard padding="md">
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
        {!waitShown && holdCause !== undefined && holdUntilMs !== undefined ? (
          <Text style={[styles.detail, secondary]} testID="background-job-hold">
            {t(holdKey(holdCause), { time: formatClockOrDate(holdUntilMs) })}
          </Text>
        ) : null}
      </SettingsCard>
      {waitsBehind ? (
        <SettingsCard>
          <RowGroup>
            <Row
              testID="background-job-behind"
              icon={jobIcon(waitsBehind)}
              behaviour="navigate"
              accessibilityLabel={t('backgroundJobs.page.waitsBehind', {
                job: jobTitle(t, waitsBehind),
              })}
              onPress={() => navigateTo(jobPath(waitsBehind))}
            >
              <Text style={styles.value}>{jobTitle(t, waitsBehind)}</Text>
            </Row>
          </RowGroup>
        </SettingsCard>
      ) : null}
    </View>
  );
}

/**
 * The errors still standing, a row a reason with its count, each opening the
 * activities it affects, and at the foot the activities left alone, which open
 * their own list.
 */
export function BackgroundJobErrors({
  job,
  failures,
  leftAlone = 0,
}: {
  job: string;
  failures: FfiJobDetail['failures'];
  leftAlone?: number;
}) {
  const { t } = useTranslation();
  const leftAloneLine = t('backgroundJobs.errors.leftAlone', { count: leftAlone });
  return (
    <View testID="background-job-errors">
      <SectionTitle level="group">{t('backgroundJobs.errors.title')}</SectionTitle>
      <SettingsCard>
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
          {leftAlone > 0 ? (
            <Row
              testID="background-job-left-alone"
              behaviour="navigate"
              accessibilityLabel={leftAloneLine}
              onPress={() =>
                navigateTo(
                  routeFromData({
                    pathname: '/background-jobs/[job]/left-alone',
                    params: { job },
                  })
                )
              }
            >
              <Text style={styles.value}>{leftAloneLine}</Text>
            </Row>
          ) : null}
        </RowGroup>
      </SettingsCard>
    </View>
  );
}

/**
 * The backup's destinations as the engine lists them: each sent with its time,
 * or owed with its date and a Send again that retries the owed destinations
 * only, so one that took its copy is not sent another.
 */
function BackupDestinations({
  destinations,
  onSendAgain,
}: {
  destinations: FfiJobDetail['backupDestinations'];
  onSendAgain: () => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  return (
    <View testID="background-job-destinations">
      <SectionTitle level="group">{t('backgroundJobs.page.destinations')}</SectionTitle>
      <SettingsCard>
        <RowGroup inset="edge">
          {destinations.map((destination) => {
            const id = `background-job-destination-${destination.id}`;
            const line = destination.owed
              ? destination.owedSinceMs === undefined
                ? t('backgroundJobs.page.destinationOwed')
                : t('backgroundJobs.page.destinationOwedSince', {
                    time: formatClockOrDate(destination.owedSinceMs),
                  })
              : destination.sentAtMs === undefined
                ? t('backgroundJobs.page.destinationNone')
                : t('backgroundJobs.page.destinationSent', {
                    time: formatClockOrDate(destination.sentAtMs),
                  });
            return (
              <Row key={destination.id} testID={id}>
                <View style={styles.rowText}>
                  <Text style={styles.value}>{destinationNames(t, [destination.id], true)}</Text>
                  <Text style={[styles.detail, secondary]}>{line}</Text>
                </View>
                {destination.owed ? (
                  <Button
                    testID={`${id}-send-again`}
                    label={t('backgroundJobs.page.sendAgain')}
                    variant="ghost"
                    size="sm"
                    onPress={onSendAgain}
                  />
                ) : null}
              </Row>
            );
          })}
        </RowGroup>
      </SettingsCard>
      <SettingsCard>
        <RowGroup>
          <Row
            testID="background-job-backup-settings"
            behaviour="navigate"
            accessibilityLabel={t('backgroundJobs.page.backupSettings')}
            onPress={() => navigateTo(routeFromData({ pathname: '/backup-settings' }))}
          >
            <Text style={styles.value}>{t('backgroundJobs.page.backupSettings')}</Text>
          </Row>
        </RowGroup>
      </SettingsCard>
    </View>
  );
}

/** A kept rebuild of the library, read from its record whatever the notification permission. */
function RebuildRow({ rebuild }: { rebuild: FfiLibraryRebuild }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const [open, setOpen] = useState(false);
  const lost = quarantineLossText(rebuild.salvaged);
  const line = [
    formatClockOrDate(rebuild.at),
    lost === null
      ? t('backgroundJobs.page.rebuildKept')
      : t('backgroundJobs.page.rebuildLost', { lost }),
  ].join(' · ');
  const testID = `background-job-rebuild-${rebuild.at}`;
  const text = (
    <View style={styles.rowText}>
      <Text style={[styles.detail, secondary]}>{line}</Text>
    </View>
  );
  if (rebuild.lost.length === 0) return <Row testID={testID}>{text}</Row>;
  return (
    <>
      <Row
        testID={testID}
        behaviour="act"
        accessibilityLabel={line}
        accessibilityValue={open ? t('backgroundJobs.page.rebuildHideLost') : undefined}
        onPress={() => setOpen(!open)}
      >
        {text}
      </Row>
      {open
        ? rebuild.lost.map((ride, index) => (
            <Row key={`${index}-${ride.startLocal ?? 'none'}`} testID={`${testID}-lost-${index}`}>
              <View style={styles.rowText}>
                <Text style={[styles.detail, secondary]}>
                  {[
                    ride.startLocal == null
                      ? t('backgroundJobs.page.rebuildLostNoDay')
                      : formatEpochDayUtcWithYear(ride.startLocal),
                    ride.sport == null ? null : sportName(ride.sport, t),
                    ride.sourceLabelKey === '' ? null : t(ride.sourceLabelKey as never),
                  ]
                    .filter((part) => part !== null)
                    .join(' · ')}
                </Text>
              </View>
            </Row>
          ))
        : null}
    </>
  );
}

const CHECK_SENTENCE = {
  [FfiLibraryCheckVerdict.Sound]: 'backgroundJobs.page.checkSound',
  [FfiLibraryCheckVerdict.IndexRebuilt]: 'backgroundJobs.page.checkIndexRebuilt',
  [FfiLibraryCheckVerdict.RulesBroken]: 'backgroundJobs.page.checkRulesBroken',
  [FfiLibraryCheckVerdict.Damaged]: 'backgroundJobs.page.checkDamaged',
  [FfiLibraryCheckVerdict.CouldNotRun]: 'backgroundJobs.page.checkCouldNotRun',
} as const;

/** What the last library check found, with SQLite's report behind a toggle. */
function LibraryCheckSummary({ check }: { check: FfiLibraryCheckReport }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const technical = [...check.repaired, ...check.report.split('\n')].filter(
    (line) => line.trim() !== ''
  );
  return (
    <View style={styles.section} testID="background-job-check">
      <Text style={[styles.detail, secondary]} testID="background-job-check-sentence">
        {t(CHECK_SENTENCE[check.verdict], { time: formatClockOrDate(check.checkedAt) })}
      </Text>
      {technical.length > 0 ? (
        <>
          <Button
            testID="background-job-check-toggle"
            label={
              open
                ? t('backgroundJobs.page.checkHideTechnical')
                : t('backgroundJobs.page.checkShowTechnical')
            }
            variant="ghost"
            size="sm"
            expanded={open}
            onPress={() => setOpen(!open)}
          />
          {open
            ? technical.map((line, index) => (
                <Text
                  key={`${index}-${line}`}
                  style={[styles.detail, secondary]}
                  testID="background-job-check-line"
                  selectable
                >
                  {line}
                </Text>
              ))
            : null}
        </>
      ) : null}
    </View>
  );
}

type RunListEntry =
  | { kind: 'run'; at: number; entry: FfiJobDetailRun }
  | { kind: 'rebuild'; at: number; rebuild: FfiLibraryRebuild };

/** The runs a page of the job's history holds, as the engine pages them. */
const RUNS_PAGE = 20;

/** The runs and the kept rebuilds as one list, newest first. */
function runList(detail: FfiJobDetail, older: FfiJobDetailRun[]): RunListEntry[] {
  // The first page is read again on each tick, so a run it still lists is not repeated.
  const listed = new Set(detail.runs.map((entry) => entry.run.id));
  const later = older.filter((entry) => !listed.has(entry.run.id));
  const runs: RunListEntry[] = [...detail.runs, ...later].map((entry) => ({
    kind: 'run',
    at: entry.run.finishedAt,
    entry,
  }));
  const rebuilds: RunListEntry[] = detail.rebuilds.map((rebuild) => ({
    kind: 'rebuild',
    at: rebuild.at,
    rebuild,
  }));
  return [...runs, ...rebuilds].sort((a, b) => b.at - a.at);
}

function RunRow({
  job,
  entry,
  units,
}: {
  job: string;
  entry: FfiJobDetailRun;
  units: FfiJobUnits;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const id = `background-job-run-${entry.run.id}`;
  const glyph = runGlyph(entry.run.outcome);

  const left = runLeftLine(t, entry.run.left);
  const ended = [runEndLine(t, entry.run.endedBecause), left].filter(Boolean).join(' · ');
  const partLine = runPartLine(t, entry.run);

  return (
    <Row
      testID={id}
      icon={glyph.icon}
      iconTone={glyph.iconTone}
      behaviour="navigate"
      accessibilityLabel={runLine(t, units, entry.run, job)}
      onPress={() =>
        navigateTo(
          routeFromData({
            pathname: '/background-jobs/[job]/runs/[id]',
            params: { job, id: String(entry.run.id) },
          })
        )
      }
    >
      <View style={styles.rowText}>
        <Text style={[styles.detail, secondary]}>{runLine(t, units, entry.run, job)}</Text>
        {partLine !== null ? (
          <Text style={[styles.detail, secondary]} testID={`${id}-part`}>
            {partLine}
          </Text>
        ) : null}
        <Text style={[styles.detail, secondary]} testID={`${id}-end`}>
          {ended}
        </Text>
        {entry.durationMs !== undefined ? (
          <Text style={[styles.detail, secondary]} testID={`${id}-duration`}>
            {entry.durationMs < 1000
              ? t('backgroundJobs.page.runUnderSecond')
              : t('backgroundJobs.page.runDuration', {
                  time: formatDuration(entry.durationMs / 1000),
                })}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

/**
 * The one wait the page says, under the title. The original files draw on their own share, so a
 * wait with some of it left means other activity data used the day's requests.
 */
function pageWaitLine(t: TFunction, detail: FfiJobDetail): string | null {
  const { row, limits } = detail;
  if (row.waitsOn.tag === FfiJobWait_Tags.AnotherJob) return null;
  const share = limits.dailyShare;
  const othersUsedIt =
    row.job === 'originalFiles' &&
    row.waitsOn.tag === FfiJobWait_Tags.DailyShare &&
    share !== undefined &&
    share.used < share.perDay;
  const until = row.untilMs ?? share?.resetsAtMs;
  if (othersUsedIt && until !== undefined) {
    return t('backgroundJobs.row.waitDailyShareOthers', { time: formatClockOrDate(until) });
  }
  return waitLine(t, row, share);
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
  const { row, owedBytes, garminPull, routeMatchingOff } = detail;
  const garminShown = useGarminAccountShown();
  const swapStopped = job === 'garminSwap' && row.needs === FfiJobNeeds.SwapStopped;
  const [stopToken, setStopToken] = useState('');
  useEffect(() => {
    if (!swapStopped) return undefined;
    let live = true;
    void getSetting(GARMIN_SETTING_KEYS.autoSwapStopped).then((token) => {
      if (live) setStopToken(token ?? '');
    });
    return () => {
      live = false;
    };
  }, [swapStopped]);

  const wait = pageWaitLine(t, detail);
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
    [
      'background-job-swap-stopped',
      swapStopped && stopToken !== '' ? t(garminAutoSwapStoppedNotice(stopToken).key) : null,
    ],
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

const SOURCE_KEY = {
  [FfiJobSource.IntervalsIcu]: 'backgroundJobs.page.source.intervalsIcu',
  [FfiJobSource.Garmin]: 'backgroundJobs.page.source.garmin',
  [FfiJobSource.MapTiles]: 'backgroundJobs.page.source.mapTiles',
  [FfiJobSource.BackupPlaces]: 'backgroundJobs.page.source.backupPlaces',
  [FfiJobSource.ThisDevice]: 'backgroundJobs.page.source.thisDevice',
} as const satisfies Record<FfiJobSource, string>;

/** Which service the job gets its data from, as the engine names it, and whether the weather comes with it. */
function Source({ detail }: { detail: FfiJobDetail }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  // The backup's description already names the places it sends to, so its source line would repeat it.
  const sourceShown = detail.source !== FfiJobSource.BackupPlaces;
  if (!sourceShown && !detail.bringsWeather) return null;
  return (
    <View style={styles.section}>
      {sourceShown ? (
        <Text style={[styles.detail, secondary]} testID="background-job-source">
          {t(SOURCE_KEY[detail.source])}
        </Text>
      ) : null}
      {detail.bringsWeather ? (
        <Text style={[styles.detail, secondary]} testID="background-job-weather">
          {t('backgroundJobs.page.source.weather')}
        </Text>
      ) : null}
    </View>
  );
}

/** One job's page, named by its token. */
export function BackgroundJobPage({ job }: { job: string }) {
  const { t } = useTranslation();
  const title = jobTitle(t, job);
  const { detail, reread } = useJobDetail(job);
  const [refused, setRefused] = useState<FfiControlReason | null>(null);
  const [older, setOlder] = useState<{ runs: FfiJobDetailRun[]; more: boolean }>({
    runs: [],
    more: true,
  });
  const shown = detail ? [...detail.runs, ...older.runs] : [];
  const oldest = shown.at(-1);
  const mayHoldOlder = older.runs.length > 0 ? older.more : (detail?.runs.length ?? 0) >= RUNS_PAGE;
  const showOlder = () => {
    if (oldest === undefined) return;
    const page = settings.getJobRunsBefore(job, {
      finishedAt: oldest.run.finishedAt,
      id: oldest.run.id,
    });
    setOlder((held) => ({ runs: [...held.runs, ...page], more: page.length >= RUNS_PAGE }));
  };

  const send = (control: FfiJobControl) => {
    let outcome: ReturnType<typeof settings.jobCommand> | undefined;
    if (!runSettingCommand(() => (outcome = settings.jobCommand(job, control)))) return;
    setRefused(outcome?.tag === FfiJobCommandOutcome_Tags.Refused ? outcome.inner.reason : null);
    reread();
  };
  const onControl = (control: FfiJobControl) => {
    if (control === FfiJobControl.OpenSource) {
      if (job === 'healthRead') navigateTo('/sources');
      else openGarminConnector();
      return;
    }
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
  const purposeKey = jobPurposeKey(job);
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
        {detail ? <Source detail={detail} /> : null}
        {detail ? <Facts job={job} detail={detail} /> : null}
        {detail?.libraryCheck ? <LibraryCheckSummary check={detail.libraryCheck} /> : null}
        {detail ? (
          <JobControls
            row={detail.row}
            perDay={detail.limits.dailyShare?.perDay}
            refused={refused}
            onControl={onControl}
            onDismissRefusal={() => setRefused(null)}
          />
        ) : null}
        {detail && detail.backupDestinations.length > 0 ? (
          <BackupDestinations
            destinations={detail.backupDestinations}
            onSendAgain={() => {
              void sendOwedAgain().finally(reread);
            }}
          />
        ) : null}
        {showProgress && detail ? <Progress detail={detail} title={title} /> : null}
        {showLimits && detail ? (
          <Limits detail={detail} waitShown={pageWaitLine(t, detail) !== null} />
        ) : null}
        {detail && (detail.failures.length > 0 || detail.leftAlone > 0) ? (
          <BackgroundJobErrors job={job} failures={detail.failures} leftAlone={detail.leftAlone} />
        ) : null}
        {detail && (detail.runs.length > 0 || detail.rebuilds.length > 0) ? (
          <View testID="background-job-runs">
            <SectionTitle level="group">{t('backgroundJobs.page.runs')}</SectionTitle>
            <SettingsCard>
              <RowGroup inset="edge">
                {runList(detail, older.runs).map((item) =>
                  item.kind === 'run' ? (
                    <RunRow
                      key={`run-${item.entry.run.id}`}
                      job={job}
                      entry={item.entry}
                      units={detail.row.units}
                    />
                  ) : (
                    <RebuildRow key={`rebuild-${item.at}`} rebuild={item.rebuild} />
                  )
                )}
                {mayHoldOlder ? (
                  <Row
                    testID="background-job-older-runs"
                    behaviour="act"
                    accessibilityLabel={t('backgroundJobs.page.olderRuns')}
                    onPress={showOlder}
                  >
                    <Text style={styles.value}>{t('backgroundJobs.page.olderRuns')}</Text>
                  </Row>
                ) : null}
              </RowGroup>
            </SettingsCard>
          </View>
        ) : null}
        {detail && job === 'recordingUpload' ? (
          <SettingsCard>
            <RowGroup inset="edge">
              <Row
                testID="background-job-recordings"
                behaviour="navigate"
                accessibilityLabel={t('backgroundJobs.page.openRecordings')}
                onPress={() => navigateTo(routeFromData({ pathname: '/recordings' }))}
              >
                <Text style={styles.value}>{t('backgroundJobs.page.openRecordings')}</Text>
              </Row>
            </RowGroup>
          </SettingsCard>
        ) : null}
        {detail ? (
          <SettingsCard>
            <RowGroup inset="edge">
              <Row
                testID="background-job-log"
                behaviour="navigate"
                accessibilityLabel={t('backgroundJobs.log.openJob')}
                onPress={() => navigateTo(logPath({ job }))}
              >
                <Text style={styles.value}>{t('backgroundJobs.log.openJob')}</Text>
              </Row>
            </RowGroup>
          </SettingsCard>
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
