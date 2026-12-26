import type { ActivityType } from '@/types';
import { i18n } from '@/i18n';
import { formatDistance } from '@/shared/format/format';
import { getIsMetric } from '@/shared/app/UnitPreferenceStore';
import { liveFigures, workoutAt } from '@/features/recording/lib/recordingClock';
import { workoutStepLine } from '@/features/recording/lib/workoutStepLine';
import { movingMsAt, useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { getSportCategory } from '@/features/recording/lib/sportCategoryDetector';
import { getRecordingMode } from '@/features/recording/lib/recordingModes';
import { formatRecordingSpeed } from '@/features/recording/lib/formatRecordingSpeed';
import {
  pauseRecordingManually,
  resumeRecordingManually,
} from '@/features/recording/lib/manualPause';

import { sessionGuidanceCue } from '@/features/recording/lib/guidanceCue';
import { buildContentState, type LiveActivityContentState } from './contentState';
import type { StrengthLiveActivityState } from './strengthContentState';
import {
  endAllNativeLiveActivities,
  endNativeLiveActivity,
  isLiveActivitySupported,
  onLiveActivityControl,
  startNativeLiveActivity,
  updateNativeLiveActivity,
} from './bridge';

/** Static for the life of the card: what the extension needs before the first state. */
interface LiveActivityAttributes {
  activityType: string;
  /** The name the card shows, translated here because the extension holds no catalogue. */
  activityLabel: string;
  sportCategory: string;
  /**
   * The line a stale card shows once the process has stopped pushing, translated here too. Null
   * on a card that must not claim anything about the recording, which is a lift: the engine
   * holds it while the app is suspended.
   */
  stoppedLabel: string | null;
}

/** The session holding the one card on screen. A second would take its updates. */
let cardOwner: 'recording' | 'strength' | null = null;
/** A stopped ride's card, ended on its final figures and still on screen. */
let cardEndedOnScreen = false;

function composeState(now: number, endedLabel?: string): LiveActivityContentState | null {
  const state = useRecordingStore.getState();
  const { status, startTime, activityType, streams } = state;
  const live = status === 'recording' || status === 'paused';
  if (!startTime || (endedLabel === undefined ? !live : status !== 'stopped')) return null;

  const isMetric = getIsMetric();
  const { distance, avgSpeed } = liveFigures(state, now);
  const movingMs = movingMsAt(state, now);

  return buildContentState({
    status,
    now,
    movingMs,
    distanceLabel: formatDistance(distance, isMetric),
    speedLabel: formatRecordingSpeed(activityType, avgSpeed, isMetric),
    gps: streams.latlng,
    guidance: sessionGuidanceCue.line,
    step: workoutStepLine(workoutAt(state, now), stepTranslate, isMetric),
    endedLabel,
  });
}

function stepTranslate(
  key: string,
  fallback: string,
  values?: Record<string, string | number>
): string {
  const t = i18n.t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const label = t(key, values);
  return label && label !== key
    ? label
    : fallback.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(values?.[k] ?? ''));
}

function translated(key: string, fallback: string): string {
  const t = i18n.t as unknown as (key: string) => string;
  const label = t(key);
  return label && label !== key ? label : fallback;
}

function activityLabel(type: string): string {
  return translated(`activityTypes.${type}`, type);
}

/**
 * What a stale recording card says. A GPS activity keeps the app awake through its location
 * updates, so a stale card means the process died. An indoor activity has no such guarantee:
 * the app is suspended on a locked phone with no sensor connected, so a stale card proves only
 * that its updates paused, and the recording may be running.
 */
function recordingStoppedLabel(type: ActivityType): string {
  return getRecordingMode(type) === 'gps'
    ? translated('recording.interruptedNotice.card', 'Recording stopped. Open Veloq to resume.')
    : translated(
        'recording.interruptedNotice.cardPaused',
        'Card updates paused. Open Veloq for the recording.'
      );
}

/**
 * Start the card for the session in flight. A second call is a no-op, not a second card.
 * A strength card on screen is replaced: the native start ends it before it requests this one.
 */
export function beginLiveActivity(): void {
  if (cardOwner === 'recording' || !isLiveActivitySupported()) return;
  const state = composeState(Date.now());
  if (!state) return;

  const { activityType } = useRecordingStore.getState();
  const attributes: LiveActivityAttributes = {
    activityType: activityType ?? 'Ride',
    activityLabel: activityLabel(activityType ?? 'Ride'),
    sportCategory: getSportCategory(activityType ?? 'Ride'),
    stoppedLabel: recordingStoppedLabel(activityType ?? 'Ride'),
  };
  startNativeLiveActivity(JSON.stringify(attributes), JSON.stringify(state));
  cardOwner = 'recording';
}

export function refreshLiveActivity(): void {
  if (cardOwner !== 'recording') return;
  const state = composeState(Date.now());
  if (!state) return;
  updateNativeLiveActivity(JSON.stringify(state));
}

/**
 * End the card with the session. A ride that stopped leaves it on its final
 * figures for a while, so a rider who pockets the phone at the stop sees the
 * ride ended and was kept. A ride dropped without a stop has nothing to show.
 */
export function finishLiveActivity(): void {
  if (cardOwner !== 'recording') return;
  cardOwner = null;
  const final = composeState(
    Date.now(),
    translated('recording.endedCard', 'Stopped. Open Veloq to save.')
  );
  cardEndedOnScreen = final !== null;
  endNativeLiveActivity(final ? JSON.stringify(final) : null);
}

/**
 * Clear a stopped ride's card once the ride is saved or discarded, since its
 * line asks for exactly that. The rider is in the app by then.
 */
export function dismissEndedLiveActivity(): void {
  if (!cardEndedOnScreen) return;
  cardEndedOnScreen = false;
  endAllNativeLiveActivities();
}

/**
 * Route the card's controls back through the store, so a pause from the lock
 * screen and a pause from the record screen are the same pause. "toggle" reads
 * the store rather than the button, because the card can be a tick stale.
 */
export function installLiveActivityControls(): () => void {
  return onLiveActivityControl(({ action }) => {
    const { status } = useRecordingStore.getState();
    if (status !== 'recording' && status !== 'paused') return;
    const wantsPause = action === 'pause' || (action === 'toggle' && status === 'recording');
    if (wantsPause) pauseRecordingManually();
    else resumeRecordingManually();
  });
}

/**
 * A card outlives the process that started it, so a terminated app leaves one on
 * the lock screen. Its stale date stops the clock and says the recording stopped,
 * but nothing removes it: the next launch does, before any session can start a
 * new one.
 */
export function reapOrphanedLiveActivities(): void {
  cardOwner = null;
  cardEndedOnScreen = false;
  if (!isLiveActivitySupported()) return;
  endAllNativeLiveActivities();
}

/**
 * The strength session's card. It is separate from the recording's: a strength
 * session has no store of its own to compose from, so the screen that follows the
 * plan pushes each state. A second push updates it rather than starting another.
 */
export function pushStrengthLiveActivity(
  state: StrengthLiveActivityState,
  activityType: ActivityType
): void {
  if (!isLiveActivitySupported()) return;
  // A recording's card takes the screen, and a strength push must not update it.
  if (cardOwner === 'recording') return;
  if (cardOwner === 'strength') {
    updateNativeLiveActivity(JSON.stringify(state));
    return;
  }
  const attributes: LiveActivityAttributes = {
    activityType,
    activityLabel: activityLabel(activityType),
    sportCategory: getSportCategory(activityType),
    stoppedLabel: null,
  };
  startNativeLiveActivity(JSON.stringify(attributes), JSON.stringify(state));
  cardOwner = 'strength';
}

export function endStrengthLiveActivity(): void {
  if (cardOwner !== 'strength') return;
  cardOwner = null;
  endNativeLiveActivity(null);
}
