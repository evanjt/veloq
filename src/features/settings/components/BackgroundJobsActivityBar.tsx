import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { routeFromData } from '@/shared/app/entryRoutes';
import {
  Card,
  CardHeader,
  CollapsibleSection,
  Dot,
  EmptyState,
  FitText,
  ProgressBar,
  Row,
  RowGroup,
  SectionTitle,
  Stack,
} from '@/shared/ui';
import { useNetwork } from '@/shared/app/NetworkContext';
import { usePausedSync } from '@/shared/ui/StatusPills';
import { Icon } from '@/shared/ui/Icon';
import { formatClockOrDate } from '@/shared/format/format';
import { destinationNames } from '@/features/settings/lib/backup/destinationNames';
import type { ParseKeys, TFunction } from 'i18next';
import {
  FfiJobGroup,
  FfiJobPlace,
  FfiJobState,
  FfiJobWait_Tags,
  FfiRunEnd_Tags,
  FfiRunUnit,
  type FfiDailyLimit,
  type FfiJobUnits,
  type FfiJobRow,
  type FfiJobRunEntry,
  type FfiJobsHeadline,
  type FfiSourceKind,
} from 'veloqrs';
import { useJobsList } from '@/features/settings/hooks/useBackgroundJobs';
import type { BackgroundJobToken } from '@/shared/native/backgroundJobTokens.generated';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';

type JobIcon = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

/** What a job's row and its page show for that job. */
interface JobPresentation {
  /** The glyph the job is drawn with. */
  icon: JobIcon;
  /** The key of the plain title. */
  title: ParseKeys;
  /** The key of the sentence its page says the job is for. */
  purpose: ParseKeys;
  /**
   * Its run measures new activities against the whole library, so the count
   * it took on is what it compared with, not what it worked through.
   */
  comparesPool?: true;
}

/**
 * Each job the engine runs, keyed on its token. One entry holds all three, so a job
 * shows the same title, glyph and purpose on its row and on its page.
 */
export const JOB_PRESENTATION: Record<BackgroundJobToken, JobPresentation> = {
  detection: {
    icon: 'map-marker-path',
    title: 'backgroundJobs.jobTitle.detection',
    purpose: 'backgroundJobs.page.purpose.detection',
    comparesPool: true,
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
  restoreFromFiles: {
    icon: 'backup-restore',
    title: 'backgroundJobs.jobTitle.restoreFromFiles',
    purpose: 'backgroundJobs.page.purpose.restoreFromFiles',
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
  activityFigures: {
    icon: 'calculator-variant-outline',
    title: 'backgroundJobs.jobTitle.activityFigures',
    purpose: 'backgroundJobs.page.purpose.activityFigures',
  },
  libraryCopy: {
    icon: 'database-import-outline',
    title: 'backgroundJobs.jobTitle.libraryCopy',
    purpose: 'backgroundJobs.page.purpose.libraryCopy',
  },
  healthRead: {
    icon: 'heart-pulse',
    title: 'backgroundJobs.jobTitle.healthRead',
    purpose: 'backgroundJobs.page.purpose.healthRead',
  },
  garminSwap: {
    icon: 'swap-horizontal',
    title: 'backgroundJobs.jobTitle.garminSwap',
    purpose: 'backgroundJobs.page.purpose.garminSwap',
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

/** Whether a job's handled count is the library its run compared with. */
export function comparesPool(token: string): boolean {
  return presentationOf(token)?.comparesPool === true;
}

/** The route of a job's own page. */
export function jobPath(token: string) {
  return routeFromData({ pathname: '/background-jobs/[job]', params: { job: token } });
}

/** The route of the full log, already on one filter or one job's runs. */
export function logPath(params: { filter?: string; job?: string } = {}) {
  return routeFromData({ pathname: '/background-jobs/log', params });
}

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
  /** False for a run written before its job kept counts: its zeros say nothing. */
  countsRecorded?: boolean;
  /** True while a rebuild's counts wait on elevation: its zeros are not measured. */
  countsOwed: boolean;
}

const UNIT_KEYS = {
  [FfiRunUnit.Activities]: 'backgroundJobs.unit.activities',
  [FfiRunUnit.Sections]: 'backgroundJobs.unit.sections',
  [FfiRunUnit.Routes]: 'backgroundJobs.unit.routes',
  [FfiRunUnit.Tiles]: 'backgroundJobs.unit.tiles',
  [FfiRunUnit.Days]: 'backgroundJobs.unit.days',
  [FfiRunUnit.Files]: 'backgroundJobs.unit.files',
  [FfiRunUnit.Parts]: 'backgroundJobs.unit.parts',
  [FfiRunUnit.Recordings]: 'backgroundJobs.unit.recordings',
} as const satisfies Record<FfiRunUnit, ParseKeys>;

/** A count with its unit, such as "2 sections". */
export function unitCount(t: TFunction, unit: FfiRunUnit, count: number): string {
  return t(UNIT_KEYS[unit], { count });
}

/**
 * A run's line: when it finished, what it took on and what changed, each in
 * the unit the engine names for the job. A count the job does not measure is
 * not drawn, and "No change" needs at least one measured change.
 */
export function runLine(t: TFunction, units: FfiJobUnits, run: RunSummary, job?: string): string {
  const parts = [formatClockOrDate(run.finishedAt)];
  const outcome = OUTCOME_KEYS[run.outcome];
  if (outcome) parts.push(t(outcome));
  if (units.handled !== undefined && run.handled > 0) {
    const amount = unitCount(t, units.handled, run.handled);
    parts.push(
      job !== undefined && comparesPool(job)
        ? t('backgroundJobs.lastRunCompared', { amount })
        : amount
    );
  }
  const measured: [FfiRunUnit | undefined, number, ParseKeys][] = [
    [units.added, run.added, 'backgroundJobs.lastRunAdded'],
    [units.changed, run.changed, 'backgroundJobs.lastRunChanged'],
    [units.retired, run.retired, 'backgroundJobs.lastRunRetired'],
    [units.failed, run.failed, 'backgroundJobs.lastRunFailed'],
  ];
  const changes = measured
    .filter(([unit, count]) => unit !== undefined && count > 0)
    .map(([unit, count, key]) => t(key, { amount: unitCount(t, unit as FfiRunUnit, count) }));
  if (changes.length > 0) {
    parts.push(changes.join(', '));
  } else if (run.outcome === 'complete' && measured.some(([unit]) => unit !== undefined)) {
    // Zero counts that wait on elevation are not a measured zero, and zeros a
    // run did not record say nothing at all.
    if (run.countsOwed) {
      parts.push(t('backgroundJobs.run.countsOwed'));
    } else if (run.countsRecorded !== false) {
      parts.push(t('backgroundJobs.lastRunNoChange'));
    }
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
    case FfiJobWait_Tags.NextLaunch:
      return t('backgroundJobs.row.waitNextLaunch');
    case FfiJobWait_Tags.NextTrigger:
      return t('backgroundJobs.row.waitNextTrigger');
    case FfiJobWait_Tags.None:
      break;
  }
  return null;
}

/** What a job's owed count counts, for the jobs that count whole activities or recordings. */
const OWED_UNITS: Record<string, 'activities' | 'recordings' | 'copies' | undefined> = {
  detection: 'activities',
  elevationBackfill: 'activities',
  streamBackfill: 'activities',
  temperatureBackfill: 'activities',
  originalFiles: 'activities',
  partRepair: 'activities',
  partRederive: 'activities',
  restoreFromFiles: 'activities',
  trackDownload: 'activities',
  activityRefetch: 'activities',
  recordingUpload: 'recordings',
  activityFigures: 'activities',
  backup: 'copies',
};

/** What a resting job still has to do, or null when its owed count is not a count of things. */
function owedLine(t: TFunction, row: FfiJobRow): string | null {
  const unit = OWED_UNITS[row.job];
  if (unit === undefined || row.owed <= 0 || row.state === FfiJobState.Running) return null;
  if (unit === 'copies') return t('backgroundJobs.row.owedCopies', { count: row.owed });
  return unit === 'recordings'
    ? t('backgroundJobs.row.owedRecordings', { count: row.owed })
    : t('backgroundJobs.row.owedActivities', { count: row.owed });
}

/** The destinations a failed backup did not reach, by name, or null when none is told. */
function failedDestinationsLine(t: TFunction, row: FfiJobRow): string | null {
  if (row.failedDestinations.length === 0) return null;
  return t('backgroundJobs.row.failedDestinations', {
    names: destinationNames(t, row.failedDestinations),
  });
}

/** Who stopped the last run, when the athlete did, or null. */
function stoppedByLine(t: TFunction, row: FfiJobRow): string | null {
  const run = row.lastRun;
  if (run === undefined || run.outcome !== 'stopped') return null;
  if (run.endedBecause?.tag !== FfiRunEnd_Tags.Stopped) return null;
  return t('backgroundJobs.row.stoppedBy', { time: formatClockOrDate(run.finishedAt) });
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
  showLastRun = false,
}: {
  row: FfiJobRow;
  dailyLimit: FfiDailyLimit | undefined;
  showLastRun?: boolean;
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
  const owed = owedLine(t, row);
  const failedAt = failedDestinationsLine(t, row);
  const stoppedBy = row.state === FfiJobState.Running ? null : stoppedByLine(t, row);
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
        {row.failedActivities > 0 ? (
          <Text style={[styles.detail, { color: palette.errorText }]} testID={`${id}-errors`}>
            {t('backgroundJobs.withErrors', { count: row.failedActivities })}
          </Text>
        ) : null}
        {wait !== null ? (
          <Text style={[styles.detail, { color: palette.textSecondary }]} testID={`${id}-wait`}>
            {wait}
          </Text>
        ) : null}
        {failedAt !== null ? (
          <Text style={[styles.detail, { color: palette.errorText }]} testID={`${id}-destinations`}>
            {failedAt}
          </Text>
        ) : null}
        {owed !== null ? (
          <Text style={[styles.detail, { color: palette.textSecondary }]} testID={`${id}-owed`}>
            {owed}
          </Text>
        ) : null}
        {stoppedBy !== null ? (
          <Text style={[styles.detail, { color: palette.textSecondary }]} testID={`${id}-stopped`}>
            {stoppedBy}
          </Text>
        ) : null}
        {showLastRun ? (
          <FitText style={[styles.detail, { color: palette.textSecondary }]} testID={`${id}-last`}>
            {row.lastRun === undefined
              ? t('backgroundJobs.notNeededYet')
              : t('backgroundJobs.lastRan', { time: formatClockOrDate(row.lastRun.finishedAt) })}
          </FitText>
        ) : null}
      </View>
    </Row>
  );
}

/** A recent run as one line that opens the run's own page. */
function RecentRunRow({ entry, units }: { entry: FfiJobRunEntry; units: FfiJobUnits }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const job = entry.job;
  const changes = runLine(t, units, entry, job).split(' · ').slice(1).join(', ');
  const line = `${formatClockOrDate(entry.finishedAt)} ${jobTitle(t, job)}${
    changes === '' ? '' : `, ${changes}`
  }`;
  return (
    <Row
      testID={`background-jobs-recent-${entry.id}`}
      icon={jobIcon(job)}
      behaviour="navigate"
      accessibilityLabel={line}
      onPress={() =>
        navigateTo(
          routeFromData({
            pathname: '/background-jobs/[job]/runs/[id]',
            params: { job, id: String(entry.id) },
          })
        )
      }
    >
      <FitText style={[styles.detail, { color: palette.textSecondary }]}>{line}</FitText>
    </Row>
  );
}

/** The sentence the page opens with: whether anything needs the athlete, then what runs and waits. */
function headlineText(
  t: TFunction,
  headline: FfiJobsHeadline
): { title: string; detail: string | null } {
  const title =
    headline.needsYou > 0
      ? t('backgroundJobs.headlineNeedsYou', { count: headline.needsYou })
      : t('backgroundJobs.headlineNothing');
  const parts = [
    headline.running > 0 ? t('backgroundJobs.headlineRunning', { count: headline.running }) : null,
    headline.waiting > 0 ? t('backgroundJobs.headlineWaiting', { count: headline.waiting }) : null,
  ].filter((part): part is string => part !== null);
  return { title, detail: parts.length > 0 ? parts.join(', ') : null };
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
 * in the order the engine gives them.
 */
export function BackgroundJobsActivityBar() {
  const { offlineIndicator } = useNetwork();
  const paused = usePausedSync();
  const { rows, dailyLimit, unreadable, headline, recent } = useJobsList({ live: true });
  return (
    <BackgroundJobsList
      rows={rows}
      headline={headline}
      recent={recent}
      unreadable={unreadable === true}
      dailyLimit={dailyLimit}
      offline={offlineIndicator !== 'none'}
      paused={paused}
    />
  );
}

/** The list a set of job rows is drawn in, apart from the engine that reports them. */
export function BackgroundJobsList({
  rows,
  headline,
  recent,
  dailyLimit,
  offline = false,
  paused = null,
  unreadable = false,
}: {
  unreadable?: boolean;
  rows: readonly FfiJobRow[];
  headline: FfiJobsHeadline;
  recent: readonly FfiJobRunEntry[];
  dailyLimit?: FfiDailyLimit | undefined;
  offline?: boolean;
  paused?: { until: number; source: FfiSourceKind | null } | null;
}) {
  const { t } = useTranslation();
  const hasNow = offline || paused !== null;
  const [allOpen, setAllOpen] = useState(false);
  const inBlock = (place: FfiJobPlace) => rows.filter((row) => row.place === place);
  const blocks = [
    { place: FfiJobPlace.NeedsYou, id: 'needs-you', title: t('backgroundJobs.needsYou') },
    { place: FfiJobPlace.Running, id: 'running', title: t('backgroundJobs.runningNow') },
    { place: FfiJobPlace.Waiting, id: 'waiting', title: t('backgroundJobs.waitingBlock') },
  ];
  const resting = rows.filter((row) => row.place === FfiJobPlace.Resting);
  const unitsOf = (job: string) => rows.find((row) => row.job === job)?.units ?? {};
  const said = headlineText(t, headline);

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
      {rows.length > 0 ? (
        <View style={styles.card}>
          <CardHeader
            testID="background-jobs-headline"
            title={said.title}
            subtitle={said.detail ?? ' '}
            singleLine
          />
        </View>
      ) : null}
      {blocks.map(({ place, id, title }) =>
        inBlock(place).length > 0 ? (
          <JobsGroup key={id} testID={`background-jobs-block-${id}`} title={title}>
            {inBlock(place).map((row) => (
              <JobRowView key={row.job} row={row} dailyLimit={dailyLimit} />
            ))}
          </JobsGroup>
        ) : null
      )}
      {recent.length > 0 ? (
        <JobsGroup testID="background-jobs-block-recent" title={t('backgroundJobs.recent')}>
          {recent.map((entry) => (
            <RecentRunRow key={entry.id} entry={entry} units={unitsOf(entry.job) as FfiJobUnits} />
          ))}
        </JobsGroup>
      ) : null}
      {rows.length > 0 ? (
        <CollapsibleSection
          testID="background-jobs-all"
          title={t('backgroundJobs.allJobs')}
          expanded={allOpen}
          onToggle={setAllOpen}
          estimatedHeight={resting.length * 72}
        >
          {groupRows(resting).map(({ group, rows: members }) => (
            <JobsGroup
              key={group}
              testID={`background-jobs-group-${GROUP_IDS[group]}`}
              title={t(GROUP_TITLES[group])}
            >
              {members.map((row) => (
                <JobRowView key={row.job} row={row} dailyLimit={dailyLimit} showLastRun />
              ))}
            </JobsGroup>
          ))}
        </CollapsibleSection>
      ) : null}
      {rows.length > 0 ? (
        <View style={styles.card}>
          <Card variant="flat" padding="none">
            <RowGroup inset="edge">
              <Row
                testID="background-jobs-log"
                behaviour="navigate"
                accessibilityLabel={t('backgroundJobs.log.open')}
                onPress={() => navigateTo(logPath())}
              >
                <Text style={styles.title}>{t('backgroundJobs.log.open')}</Text>
              </Row>
            </RowGroup>
          </Card>
        </View>
      ) : null}
      {unreadable && rows.length === 0 ? (
        <EmptyState
          variant="inline"
          testID="background-jobs-unreadable"
          title={t('backgroundJobs.unreadable')}
        />
      ) : null}
      {rows.length === 0 && !hasNow && !unreadable ? (
        <EmptyState
          variant="inline"
          testID="background-jobs-empty"
          title={t('backgroundJobs.headerIdle')}
        />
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
