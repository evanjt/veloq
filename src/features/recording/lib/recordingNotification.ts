/**
 * The recording's half of the Android foreground-service notification.
 *
 * While the app is backgrounded the notification is the only surface the ride
 * has, and expo-location posts a fixed two-line one with no controls
 * (`backgroundLocation.ts`, `LocationTaskService.kt`). The native module
 * `VeloqRecordingNotification` re-posts onto that same notification id and
 * channel, so the service's lifecycle stays expo-location's and only the
 * content is ours. An indoor ride has no location service, so the module runs
 * one of its own for it, and the ride's notification goes over that one the
 * same way. Everything here no-ops without the module, which is every platform
 * but Android.
 */
import { requireOptionalNativeModule } from 'expo';

import { i18n } from '@/i18n';
import { colors, recording } from '@/theme';
import { getIsMetric } from '@/shared/app/UnitPreferenceStore';
import { isPositioned } from '@/shared/geo/routePreview';
import { debug } from '@/shared/debug/debug';
import { formatDistance, formatDuration } from '@/shared/format/format';
import { liveFigures, workoutAt } from '@/features/recording/lib/recordingClock';
import { FfiFocusPhase, type FfiFocusState } from 'veloqrs';
import { sessionGuidanceCue } from '@/features/recording/lib/guidanceCue';
import { endRecordingSession } from '@/features/recording/lib/endRecordingSession';
import { endStrengthSession } from '@/features/recording/lib/endStrengthSession';
import { workoutStepLine, type StepLineTranslate } from '@/features/recording/lib/workoutStepLine';
import { formatRecordingSpeed } from '@/features/recording/lib/formatRecordingSpeed';
import { movingMsAt, useRecordingStore } from '@/features/recording/stores/RecordingStore';
import {
  focusSetText,
  type FocusNames,
  type FocusTranslate,
} from '@/features/recording/lib/strengthFocus';
import { pauseRecordingManually, resumeRecordingManually } from './manualPause';
import type { RecordingStatus } from '../types';

const log = debug.create('RecordingNotification');

/**
 * A notification is a thumbnail, and every point past a couple of hundred lands
 * inside a pixel already drawn. The cap keeps the payload that crosses the
 * bridge on every batch small enough not to matter.
 */
export const TRACE_POINT_CAP = 160;

/** `finishLift` ends the live lift, which only a lift's notification carries. */
export type RecordingNotificationAction = 'pause' | 'resume' | 'lap' | 'stop' | 'finishLift';

export interface RecordingNotificationPayload {
  status: 'recording' | 'paused';
  title: string;
  body: string;
  /**
   * The ride this notification belongs to, which is the store's `sessionId`.
   * It rides on every button's intent so a press queued against a session that
   * has ended is not replayed into the next one.
   */
  session: number;
  /**
   * Epoch ms the chronometer counts up from. Android ticks it itself, so a
   * suspended process still shows a moving clock. Paused time is taken off the
   * base or it would count time the ride did not spend moving.
   */
  chronometerBase: number;
  /** Frozen elapsed text, for the paused state where the chronometer is off. */
  elapsedText: string;
  running: boolean;
  /**
   * True when `chronometerBase` is the moment a rest ends and the chronometer counts down to it.
   * Absent on a ride, which counts up.
   */
  countdown?: boolean;
  /**
   * The name of the channel this posts on when no foreground service holds a notification to
   * replace, so a service Android refused to start still leaves the clock and its buttons in the
   * shade. A service's notification, once there, is replaced in place.
   */
  ownChannel?: string;
  /**
   * True when the notification speaks for a service kept up after the workout stopped or paused.
   * It posts onto that service's notification only, and leaves nothing behind when there is none.
   */
  held?: boolean;
  actions: { id: RecordingNotificationAction; label: string }[];
  /** The followed route's off-route line, or null when the ride has none. */
  guidance: string | null;
  /** The followed workout's current step, or null with no plan or a finished one. */
  step: string | null;
  /** True on the one payload that follows a departure from the route: the module vibrates once. */
  vibrate: boolean;
  /** The card is colourised with this. */
  accentColor: string;
  /**
   * The trace is rasterised natively, which has no access to the token file. It is
   * drawn on the colourised card, so it must contrast with `accentColor`.
   */
  traceColor: string;
  /** Flat lat,lng pairs, decimated to at most `TRACE_POINT_CAP` points. */
  trace: number[];
  /**
   * What the rider is told if Android kills the process mid-ride. The location
   * service cannot come back from the background and no JavaScript runs at that
   * restart, so the native side keeps these words and posts them itself.
   */
  interrupted: { channel: string; title: string; body: string };
}

interface VeloqRecordingNotificationModule {
  update(json: string): void;
  clear(): void;
  addListener(
    event: string,
    listener: (payload: { action: string; session?: number }) => void
  ): { remove(): void };
  /**
   * Actions that arrived while no JS runtime was listening, oldest first. The
   * receiver persists them because a notification button can outlive the
   * runtime that drew the notification.
   */
  drainPendingActions(): string[];
  /** Whether expo-location's foreground service is in Android's running list. */
  serviceRunning(): boolean;
  /** Take down the notice that a ride stopped when its process died. */
  clearInterrupted(): void;
  /** Whether the app is exempt from Android's battery optimisation. */
  batteryOptimisationExempt(): boolean;
  /** Create or rename the channel expo-location's foreground service posts on. */
  nameChannel(name: string, description: string): void;
  /**
   * Start the foreground service that keeps an indoor ride's process alive.
   * False when Android refused it or its prerequisites are missing.
   */
  startIndoorService(json: string): boolean;
  stopIndoorService(): void;
}

const VeloqRecordingNotification = requireOptionalNativeModule<VeloqRecordingNotificationModule>(
  'VeloqRecordingNotification'
);

/**
 * Whether expo-location's foreground service is running, read from Android's own
 * list of this app's services. Null where the module is absent and there is
 * nothing to ask: null is not false, so the caller falls back rather than
 * treating "cannot tell" as "did not start".
 */
export async function locationServiceRunning(): Promise<boolean | null> {
  if (!VeloqRecordingNotification?.serviceRunning) return null;
  return VeloqRecordingNotification.serviceRunning();
}

/**
 * Whether the athlete has exempted the app from battery optimisation. Null where
 * the module is absent: there is nothing to ask, and "cannot tell" is not
 * "exempt".
 */
export function batteryOptimisationExempt(): boolean | null {
  if (!VeloqRecordingNotification?.batteryOptimisationExempt) return null;
  return VeloqRecordingNotification.batteryOptimisationExempt();
}

/**
 * Start the foreground service an indoor ride holds while the app is out of the
 * foreground. An indoor ride has no location service to keep its process alive,
 * so without this one Android freezes it and every sensor sample is lost until
 * the rider returns. The ride's own notification is posted over the service's,
 * the same as for the location service. False where the module is absent.
 */
export function startIndoorRecordingService(session?: number): boolean {
  if (!VeloqRecordingNotification?.startIndoorService) return false;
  try {
    const title = i18n.t('recording.backgroundNotificationTitle', 'Recording activity');
    // The service's own notification opens the ride and ends it, so a ride whose own post is
    // missed can still be reached and finished from the shade.
    const actions =
      session == null
        ? []
        : [{ id: 'stop', label: i18n.t('recording.controls.finish', 'Finish') as string }];
    return VeloqRecordingNotification.startIndoorService(
      JSON.stringify({ title, session: session ?? 0, actions })
    );
  } catch (e) {
    log.warn('startIndoorRecordingService failed:', e);
    return false;
  }
}

export function stopIndoorRecordingService(): void {
  if (!VeloqRecordingNotification?.stopIndoorService) return;
  try {
    VeloqRecordingNotification.stopIndoorService();
  } catch (e) {
    log.warn('stopIndoorRecordingService failed:', e);
  }
}

/**
 * Flatten `[lat, lng]` pairs, keeping the first and last point of a long trace.
 * Samples recorded without a position are `[0, 0]` and are not drawn.
 */
export function decimateTrace(
  latlng: readonly (readonly [number, number])[],
  cap = TRACE_POINT_CAP
): number[] {
  const positioned = (point: readonly [number, number] | undefined) =>
    point !== undefined && isPositioned(point[0], point[1]);
  let lastIndex = latlng.length - 1;
  while (lastIndex >= 0 && !positioned(latlng[lastIndex])) lastIndex--;
  const last = latlng[lastIndex];
  if (!last) return [];
  const flat: number[] = [];
  // The terminal point is where the rider is now, so it is always drawn and the
  // stride spends the cap's other places on the points before it.
  const stride = Math.max(1, Math.ceil(lastIndex / Math.max(1, cap - 1)));
  for (let i = 0; i < lastIndex; i += stride) {
    const point = latlng[i];
    if (point && positioned(point)) flat.push(point[0], point[1]);
  }
  flat.push(last[0], last[1]);
  return flat;
}

interface PayloadOptions {
  translate: StepLineTranslate;
  isMetric: boolean;
  now: number;
  guidance?: { line: string | null; vibrate: boolean };
}

type PayloadState = Pick<
  ReturnType<typeof useRecordingStore.getState>,
  'status' | 'activityType' | 'startTime' | 'pausedDuration' | 'streams' | 'workout' | 'mode'
> & { _pauseStart: number | null; sessionId?: number | null };

function isLive(status: RecordingStatus): status is 'recording' | 'paused' {
  return status === 'recording' || status === 'paused';
}

export function buildRecordingNotificationPayload(
  state: PayloadState,
  { translate, isMetric, now, guidance }: PayloadOptions
): RecordingNotificationPayload | null {
  const { status, startTime, streams } = state;
  if (!isLive(status) || startTime == null) return null;

  const movingMs = movingMsAt(state, now);
  const { distance, movingSeconds, avgSpeed } = liveFigures(state, now);

  // The screen's own control bar labels, so the notification says what the app
  // says and nothing new needs translating into seventeen locales.
  const actions: RecordingNotificationPayload['actions'] = [
    status === 'recording'
      ? { id: 'pause' as const, label: translate('recording.controls.pause', 'Pause') }
      : { id: 'resume' as const, label: translate('recording.controls.resume', 'Resume') },
    { id: 'lap', label: translate('recording.controls.lap', 'Lap') },
    { id: 'stop', label: translate('recording.controls.finish', 'Finish') },
  ];

  const elapsedText = formatDuration(movingSeconds);
  return {
    status,
    session: state.sessionId ?? startTime,
    title: translate('recording.backgroundNotificationTitle', 'Recording activity'),
    body: `${formatDistance(distance, isMetric)} · ${formatRecordingSpeed(state.activityType, avgSpeed, isMetric)}`,
    chronometerBase: now - movingMs,
    // Shown only while paused, where a running chronometer would count time the
    // ride did not spend moving.
    elapsedText: `${translate('recording.status.paused', 'Paused')} · ${elapsedText}`,
    running: status === 'recording',
    ownChannel: translate('recording.backgroundNotificationTitle', 'Recording activity'),
    actions,
    guidance: guidance?.line ?? null,
    step: workoutStepLine(workoutAt(state, now), translate, isMetric),
    vibrate: guidance?.vibrate ?? false,
    accentColor: recording.light,
    traceColor: colors.textOnFill,
    trace: decimateTrace(streams.latlng),
    interrupted: {
      channel: translate('recording.interruptedNotice.channel', 'Interrupted recordings'),
      title: translate('recording.interruptedNotice.title', 'Recording stopped'),
      body: translate(
        'recording.interruptedNotice.body',
        'Veloq was closed during your activity, so it stopped recording. Tap to resume.'
      ),
    },
  };
}

export type StrengthNotificationNames = FocusNames;

/**
 * The notification for a live strength session, drawn from the engine's focus
 * state and nothing else. A rest counts down to `restEndsAt` and names the next
 * set, a set names itself with no clock, and a finished session has no
 * notification. Finish stops the lift for review, as Finish on the lift screen does. Times in
 * the state are epoch seconds and the payload's are ms.
 */
export function buildStrengthNotificationPayload(
  focus: FfiFocusState | null | undefined,
  names: StrengthNotificationNames,
  options: { translate: FocusTranslate; session: number; nowMs: number }
): RecordingNotificationPayload | null {
  const { translate, session, nowMs } = options;
  const set = focus?.current;
  if (!focus || !set || focus.phase === FfiFocusPhase.Finished) return null;

  const setText = focusSetText(set, translate);
  const resting = focus.phase === FfiFocusPhase.Rest;
  const endsAtMs = resting && focus.restEndsAt != null ? focus.restEndsAt * 1000 : null;
  const startedAtMs = focus.restStartedAt != null ? focus.restStartedAt * 1000 : nowMs;
  return {
    status: 'recording',
    title: resting ? translate('strength.focus.rest', 'Rest') : names.current,
    body: resting
      ? translate('strength.focus.nextSet', 'Next: {{set}}', {
          set: `${names.current} · ${setText}`,
        })
      : setText,
    session,
    chronometerBase: endsAtMs ?? (resting ? startedAtMs : 0),
    elapsedText: '',
    running: resting,
    countdown: endsAtMs != null,
    ownChannel: translate('activityTypes.WeightTraining', 'Weight Training'),
    actions: [{ id: 'finishLift', label: translate('recording.controls.finish', 'Finish') }],
    guidance: null,
    step: null,
    vibrate: false,
    accentColor: recording.light,
    traceColor: colors.textOnFill,
    trace: [],
    interrupted: { channel: '', title: '', body: '' },
  };
}

export type HeldStrengthKind = 'paused' | 'review';

/**
 * What a foreground service kept up after the lift stopped says in its own words. The lift is
 * paused on the watch or waiting in review, so the notification never reads as still recording,
 * and a press opens the lift screen, which shows the pause or the review.
 */
export function buildHeldStrengthPayload(
  kind: HeldStrengthKind,
  options: { translate: FocusTranslate; session: number }
): RecordingNotificationPayload {
  const { translate, session } = options;
  return {
    status: 'paused',
    title: translate('activityTypes.WeightTraining', 'Weight Training'),
    body:
      kind === 'paused'
        ? translate('strength.recorder.pausedOnWatch', 'Paused on your watch')
        : translate('recording.reviewActivity', 'Review activity'),
    session,
    chronometerBase: 0,
    elapsedText: '',
    running: false,
    held: true,
    actions: [],
    guidance: null,
    step: null,
    vibrate: false,
    accentColor: recording.light,
    traceColor: colors.textOnFill,
    trace: [],
    interrupted: { channel: '', title: '', body: '' },
  };
}

/**
 * Drive the same transitions the recording screen's buttons drive. Stop is the
 * one that is more than a store call: it also writes the backup and goes to
 * review, so it goes through `endRecordingSession` rather than repeating them.
 *
 * `session` is the recording the press was posted for, which is the store's
 * `sessionId`, since `startTime` moves when the phone clock is set. The
 * notification outlives the process that drew it, so a press can be queued
 * against a ride that is over and drained into whichever ride is live at the
 * next launch. An action that names a different session is dropped.
 * An action that names none is from a build before the stamp and is applied, so
 * an upgrade does not swallow a press already sitting in the queue.
 */
export async function applyRecordingNotificationAction(
  action: RecordingNotificationAction,
  session?: number,
  pressedAt?: number
): Promise<void> {
  if (action === 'finishLift') {
    endStrengthSession(session, pressedAt);
    return;
  }
  const store = useRecordingStore.getState();
  if (session !== undefined && store.sessionId !== session) return;
  switch (action) {
    case 'pause':
      pauseRecordingManually();
      break;
    case 'resume':
      resumeRecordingManually();
      break;
    case 'lap':
      store.addLap();
      break;
    case 'stop':
      await endRecordingSession(pressedAt);
      break;
  }
}

/**
 * A queued line is `<session>\t<action>\t<pressed at, epoch ms>`. The press time is there because
 * a line can be drained minutes after the press. A line with no time or no tab is from an earlier
 * build: it carries what it has and is applied rather than dropped, so an upgrade does not
 * swallow a press already in the queue.
 */
export function parsePendingAction(line: string): {
  action: string;
  session?: number | undefined;
  pressedAt?: number | undefined;
} {
  const parts = line.split('\t');
  if (parts.length === 1) return { action: line };
  const session = Number(parts[0]);
  const pressedAt = parts.length > 2 ? Number(parts[2]) : NaN;
  return {
    action: parts[1] ?? '',
    session: Number.isFinite(session) ? session : undefined,
    ...(Number.isFinite(pressedAt) ? { pressedAt } : {}),
  };
}

function isAction(value: string): value is RecordingNotificationAction {
  return (
    value === 'pause' ||
    value === 'resume' ||
    value === 'lap' ||
    value === 'stop' ||
    value === 'finishLift'
  );
}

export function updateRecordingNotification(now = Date.now()): void {
  if (!VeloqRecordingNotification) return;
  try {
    // i18n.t is typed to a finite key union; these are plain keys at runtime.
    const t = i18n.t as unknown as (
      key: string,
      fallback: string,
      values?: Record<string, string | number>
    ) => string;
    const payload = buildRecordingNotificationPayload(
      useRecordingStore.getState() as PayloadState,
      {
        translate: (key, fallback, values) => t(key, fallback, values),
        isMetric: getIsMetric(),
        now,
        guidance: { line: sessionGuidanceCue.line, vibrate: sessionGuidanceCue.vibrationPending },
      }
    );
    if (!payload) {
      VeloqRecordingNotification.clear();
      return;
    }
    VeloqRecordingNotification.update(JSON.stringify(payload));
    if (payload.vibrate) sessionGuidanceCue.acknowledgeVibration();
  } catch (e) {
    log.warn('updateRecordingNotification failed:', e);
  }
}

// The strength notification last posted, so a service that starts later can be given it.
let lastStrengthPayload: string | null = null;

// A live lift's Finish button is answered by a listener held for as long as its notification is up.
let releaseLiftActions: (() => void) | null = null;

function holdLiftActions(): void {
  releaseLiftActions ??= installRecordingNotificationActions();
}

/**
 * Answer the Finish button of a lift that is live when the app opens. The press can have been
 * queued while no process ran, and nothing else drains the queue until the lift screen posts its
 * notification, so the lift would keep timing. Holding the listener drains it once.
 */
export function holdLiveLiftActions(): void {
  holdLiftActions();
}

function letGoOfLiftActions(): void {
  releaseLiftActions?.();
  releaseLiftActions = null;
}

/** Post the strength session's notification, or take it down when the session has none. */
export function updateStrengthNotification(
  focus: FfiFocusState | null | undefined,
  names: StrengthNotificationNames,
  session: number,
  nowMs = Date.now()
): void {
  if (!VeloqRecordingNotification) return;
  try {
    const t = i18n.t as unknown as FocusTranslate;
    const payload = buildStrengthNotificationPayload(focus, names, {
      translate: (key, fallback, values) => t(key, fallback, values),
      session,
      nowMs,
    });
    if (!payload) {
      lastStrengthPayload = null;
      letGoOfLiftActions();
      VeloqRecordingNotification.clear();
      return;
    }
    holdLiftActions();
    lastStrengthPayload = JSON.stringify(payload);
    VeloqRecordingNotification.update(lastStrengthPayload);
  } catch (e) {
    log.warn('updateStrengthNotification failed:', e);
  }
}

/**
 * Say what a service kept up after the lift paused or stopped is for, in place of the countdown.
 * With no such service nothing is left standing.
 */
export function holdStrengthNotification(kind: HeldStrengthKind, session: number): void {
  if (!VeloqRecordingNotification) return;
  try {
    const t = i18n.t as unknown as FocusTranslate;
    const payload = buildHeldStrengthPayload(kind, {
      translate: (key, fallback, values) => t(key, fallback, values),
      session,
    });
    lastStrengthPayload = JSON.stringify(payload);
    letGoOfLiftActions();
    VeloqRecordingNotification.update(lastStrengthPayload);
  } catch (e) {
    log.warn('holdStrengthNotification failed:', e);
  }
}

/** Post the strength notification again, onto a foreground service's that has started since. */
export function repostStrengthNotification(): void {
  if (!VeloqRecordingNotification || !lastStrengthPayload) return;
  try {
    VeloqRecordingNotification.update(lastStrengthPayload);
  } catch (e) {
    log.warn('repostStrengthNotification failed:', e);
  }
}

export function clearRecordingNotification(): void {
  lastStrengthPayload = null;
  letGoOfLiftActions();
  if (!VeloqRecordingNotification) return;
  try {
    VeloqRecordingNotification.clear();
  } catch (e) {
    log.warn('clearRecordingNotification failed:', e);
  }
}

const CHANNEL_NAME_KEY = 'recording.serviceChannel.name';
const CHANNEL_DESCRIPTION_KEY = 'recording.serviceChannel.description';

/**
 * Name the channel the recording's foreground service posts on, in the app's
 * language. expo-location creates that channel only when it is absent, named
 * after the app and described in English, so this runs before the service
 * starts. Creating it again renames it without touching what the rider set, so
 * it runs again when the language changes, for as long as this runtime lives.
 *
 * A name that resolves as its key means the bundles are not loaded yet, and
 * then nothing is created: the language change that follows the load names it.
 */
export function nameRecordingChannel(): void {
  if (!VeloqRecordingNotification?.nameChannel) return;
  i18n.off('languageChanged', createRecordingChannel);
  i18n.on('languageChanged', createRecordingChannel);
  createRecordingChannel();
}

function createRecordingChannel(): void {
  // i18n.t is typed to a finite key union; these are plain keys at runtime.
  const t = i18n.t as unknown as (key: string) => string;
  const name = t(CHANNEL_NAME_KEY);
  if (!name || name === CHANNEL_NAME_KEY) return;
  try {
    VeloqRecordingNotification?.nameChannel(name, t(CHANNEL_DESCRIPTION_KEY));
  } catch (e) {
    log.warn('nameRecordingChannel failed:', e);
  }
}

/**
 * Take down the notice Android posted when a ride's process died. A ride that
 * records again takes it down natively; this is for one the rider has settled
 * another way.
 */
export function clearInterruptedRecordingNotice(): void {
  if (!VeloqRecordingNotification?.clearInterrupted) return;
  try {
    VeloqRecordingNotification.clearInterrupted();
  } catch (e) {
    log.warn('clearInterruptedRecordingNotice failed:', e);
  }
}

// One subscription for the runtime, however many holders want it. Two would
// apply every press twice, and a lap would count twice.
let actionSubscription: { remove(): void } | null = null;
let actionHolders = 0;

/**
 * Listen for the notification's buttons. A button can be pressed after the
 * runtime that drew the notification is gone, so the queue the receiver kept
 * is drained first and in order.
 *
 * Anything that can make the store live holds the listener: the receiver
 * hands a press to any runtime with the module loaded and queues it only when
 * there is none, so a live runtime with no listener drops it. The first holder
 * subscribes and drains, later ones share that subscription, and it is removed
 * when the last one lets go.
 */
export function installRecordingNotificationActions(): () => void {
  if (!VeloqRecordingNotification) return () => {};
  const module = VeloqRecordingNotification;
  if (!actionSubscription) {
    try {
      for (const pending of module.drainPendingActions()) {
        const { action, session, pressedAt } = parsePendingAction(pending);
        if (isAction(action)) applyRecordingNotificationAction(action, session, pressedAt);
      }
    } catch (e) {
      log.warn('drainPendingActions failed:', e);
    }
    actionSubscription = module.addListener('onAction', ({ action, session }) => {
      if (isAction(action)) applyRecordingNotificationAction(action, session);
      // A lift's press redraws its own surfaces, and a ride redraw would clear them.
      if (action !== 'finishLift') updateRecordingNotification();
    });
  }
  actionHolders++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    actionHolders--;
    if (actionHolders > 0 || !actionSubscription) return;
    actionSubscription.remove();
    actionSubscription = null;
  };
}
