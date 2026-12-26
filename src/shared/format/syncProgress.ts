/**
 * The one line that says what a running sync is doing.
 *
 * `completed` and `total` count the engine's steps, the endpoints
 * `perform_sync` walks, and the line over them used to read "{{completed}} of
 * {{total}} activities". So a fresh install waiting on the athlete profile
 * said "0 of 7 activities", a quantity of activities that existed nowhere:
 * none had arrived and none was implied.
 *
 * The step is the engine's to report, for the same reason the failure reason
 * is. Deriving it here from the completed count would lag by one for every
 * step that failed, and go wrong outright the first time the order moved.
 */

import type { TFunction } from 'i18next';
import { FfiSyncStep, FfiTrackStep } from 'veloqrs';
import type { FfiTrackStage, SyncStatus } from 'veloqrs';
import { formatPercent } from './number';

export interface SyncDisplayInfo {
  icon: string;
  /** The whole line, punctuation and figure included: a banner prints it as it is. */
  text: string;
  percent: number;
  countText: string | null;
  indeterminate: boolean;
}

/** The line each step names. Written out so the key type checks. */
const STEP_KEY = {
  [FfiSyncStep.Athlete]: 'settings.syncStep.athlete',
  [FfiSyncStep.SportSettings]: 'settings.syncStep.sportSettings',
  [FfiSyncStep.Wellness]: 'settings.syncStep.wellness',
  [FfiSyncStep.Census]: 'settings.syncStep.census',
  [FfiSyncStep.Activities]: 'settings.syncStep.activities',
  [FfiSyncStep.FirstActivities]: 'settings.syncStep.firstActivities',
  [FfiSyncStep.Curves]: 'settings.syncStep.curves',
  [FfiSyncStep.IntervalBodies]: 'settings.syncStep.intervalBodies',
  [FfiSyncStep.RemainingActivities]: 'settings.syncStep.remainingActivities',
  [FfiSyncStep.RecordActivities]: 'settings.syncStep.recordActivities',
  [FfiSyncStep.Calendar]: 'settings.syncStep.calendar',
  [FfiSyncStep.CalendarHistory]: 'settings.syncStep.calendarHistory',
} as const satisfies Record<FfiSyncStep, string>;

export function formatSyncProgress(status: SyncStatus | null, t: TFunction): string {
  const step = status?.step;
  const key = step === undefined ? undefined : STEP_KEY[step];
  // An engine newer than the bundle reports a step this build has no string
  // for, the case the error banner carries too. It still says a sync is on.
  if (!key) return t('settings.syncActivities') as string;

  const label = t(key) as string;
  const total = status?.total ?? 0;
  // A window sync declares one step, and "1 of 1" is noise rather than progress.
  if (total <= 1) return label;

  // A step that walks the library for minutes says how far along it is.
  const itemsTotal = status?.stepItemsTotal ?? 0;
  if (itemsTotal > 0) {
    return t('settings.syncStepItemsProgress', {
      label,
      completed: status?.completed ?? 0,
      total,
      itemsDone: status?.stepItemsDone ?? 0,
      itemsTotal,
    }) as string;
  }

  return t('settings.syncStepProgress', {
    label,
    completed: status?.completed ?? 0,
    total,
  }) as string;
}

/**
 * The same line split for a row too narrow to hold it whole: the label may
 * shrink with an ellipsis while the counts, which are digits and a slash in
 * every locale, keep their width beside it.
 */
export function formatSyncProgressParts(
  status: SyncStatus | null,
  t: TFunction
): { label: string; counts: string | null } {
  const step = status?.step;
  const key = step === undefined ? undefined : STEP_KEY[step];
  if (!key) return { label: t('settings.syncActivities') as string, counts: null };

  const label = t(key) as string;
  const total = status?.total ?? 0;
  if (total <= 1) return { label, counts: null };

  const steps = `${status?.completed ?? 0}/${total}`;
  const itemsTotal = status?.stepItemsTotal ?? 0;
  if (itemsTotal > 0) {
    return { label, counts: `${steps} · ${status?.stepItemsDone ?? 0}/${itemsTotal}` };
  }
  return { label, counts: steps };
}

/**
 * A stage's line with its figure. The stage string carries its own
 * punctuation and never a number, so the line holds one percentage, and none
 * before there is progress to show.
 */
export function progressLine(stage: string, percent: number, t: TFunction): string {
  return percent > 0
    ? (t('cache.stageProgress', { stage, percent: formatPercent(percent, 0) }) as string)
    : stage;
}

/** How each step of the track work is drawn: its icon and the key naming it. */
const TRACK_STEPS = {
  [FfiTrackStep.Downloading]: { icon: 'download-outline', stageKey: 'routesScreen.downloadingGps' },
  [FfiTrackStep.Analysing]: { icon: 'map-marker-path', stageKey: 'cache.analyzingRoutes' },
  [FfiTrackStep.DrawingHeatmap]: { icon: 'map-marker-path', stageKey: 'cache.finalizingHeatmap' },
} as const satisfies Record<
  Exclude<FfiTrackStep, FfiTrackStep.Held>,
  { icon: string; stageKey: string }
>;

/**
 * The line for the track work the engine reports: the GPS download, section
 * detection or the heatmap pass. The percent is the stage's own, and only the
 * download carries a count, since its items are the tracks the athlete is
 * waiting for. Detection weights its phases, so it has a figure before its
 * items are counted and is indeterminate only before its first. A download
 * the request budget or intervals.icu holds back has no line: the wait is
 * routine, so nothing stands on screen until downloading resumes.
 */
export function formatTrackStage(stage: FfiTrackStage, t: TFunction): SyncDisplayInfo | null {
  if (stage.step === FfiTrackStep.Held) return null;
  const { icon, stageKey } = TRACK_STEPS[stage.step];
  const downloading = stage.step === FfiTrackStep.Downloading;
  return {
    icon,
    text: progressLine(t(stageKey) as string, stage.percent, t),
    percent: stage.percent,
    countText: downloading && stage.total > 0 ? `${stage.completed}/${stage.total}` : null,
    indeterminate: stage.step === FfiTrackStep.Analysing ? stage.percent === 0 : stage.total === 0,
  };
}

/**
 * The download's line split for the sync pill: its label and the count of
 * tracks stored. The label comes from `TRACK_STEPS`, the same key the banner
 * and the range panel print through `formatTrackStage`. Only the download
 * carries a count, and a held download or one that has not counted its tracks
 * has no line.
 */
export function formatTrackProgressParts(
  stage: FfiTrackStage | null,
  t: TFunction
): { label: string; counts: string } | null {
  if (!stage || stage.step !== FfiTrackStep.Downloading || stage.total === 0) return null;
  return {
    label: t(TRACK_STEPS[FfiTrackStep.Downloading].stageKey) as string,
    counts: `${stage.completed}/${stage.total}`,
  };
}
