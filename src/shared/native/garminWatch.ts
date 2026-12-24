/**
 * The link to a Garmin watch, through Garmin Connect on the phone.
 *
 * The native side carries messages and nothing more: what a message means is the engine's. While
 * the link is started it is held by a foreground service, so messages keep arriving with the phone
 * locked. Where the module is not built, which is every platform but Android, and where Garmin
 * Connect is missing or its library fails to start, every call answers unavailable and nothing
 * else changes.
 */

import { i18n } from '@/i18n';
import { debug } from '@/shared/debug/debug';

import { veloqWatch } from './modules';

const log = debug.create('GarminWatch');

/**
 * `unavailable`: no module, no Garmin Connect, or its library failed or shut down.
 * `stopped`: the link was never started or was stopped.
 * `starting`: Garmin Connect is answering the start.
 * `noWatch`: the link is up and no watch is connected.
 * `connected`: a watch is connected and messages go to it.
 */
export type WatchState = 'unavailable' | 'stopped' | 'starting' | 'noWatch' | 'connected';

const STATES: readonly WatchState[] = [
  'unavailable',
  'stopped',
  'starting',
  'noWatch',
  'connected',
];

/**
 * Why the link is unavailable: Garmin Connect is not on the phone, it is too old to answer, or its
 * service failed.
 */
export type WatchUnavailableReason = 'notInstalled' | 'needsUpdate' | 'failed';

const REASONS: readonly WatchUnavailableReason[] = ['notInstalled', 'needsUpdate', 'failed'];

/** What the link reports beside its state. */
export interface WatchStateDetail {
  /** Set only while the state is `unavailable`. */
  reason: WatchUnavailableReason | null;
  /** The watches Garmin Connect knows, in reach or not, named while the link is up. */
  knownWatches: string[];
}

const NO_DETAIL: WatchStateDetail = { reason: null, knownWatches: [] };

function asDetail(value: { reason?: unknown; knownWatches?: unknown } | null | undefined) {
  const reason = REASONS.find((r) => r === value?.reason) ?? null;
  const names = value?.knownWatches;
  const knownWatches = Array.isArray(names)
    ? names.filter((name): name is string => typeof name === 'string')
    : [];
  const detail: WatchStateDetail = { reason, knownWatches };
  return detail;
}

/**
 * A message as it crosses the link. Numbers reach the watch as whole numbers when they are
 * whole, and as decimals otherwise.
 */
export type WatchMessage = Record<string, unknown>;

/** `noWatch` and `unavailable` mean nothing was sent, `failed` that the watch did not take it. */
export type WatchSendResult = 'sent' | 'failed' | 'noWatch' | 'unavailable';

const SEND_RESULTS: readonly WatchSendResult[] = ['sent', 'failed', 'noWatch', 'unavailable'];

/**
 * What a start answers. `heldLocked` is false when Android would not start the service that keeps
 * the link alive out of the foreground: the link still works while the app is on screen.
 */
interface WatchLinkStart {
  state: WatchState;
  heldLocked: boolean;
}

const UNAVAILABLE: WatchLinkStart = { state: 'unavailable', heldLocked: false };

function asState(value: unknown): WatchState {
  return STATES.includes(value as WatchState) ? (value as WatchState) : 'unavailable';
}

export function watchState(): WatchState {
  const module = veloqWatch();
  if (!module) return 'unavailable';
  try {
    return asState(module.state());
  } catch (e) {
    log.warn('watch state failed:', e);
    return 'unavailable';
  }
}

/**
 * Start the link to the watch running the data field `appId`, Garmin's id for it. Every message also
 * goes to `companionAppId` when one is given, which the link never listens to. Starts from the
 * foreground only, the one state Android lets a foreground service start from. `lift` names the
 * lift the link serves, for the notification the service holds.
 */
export function startWatchLink(
  appId: string,
  companionAppId?: string,
  lift?: { session: number }
): WatchLinkStart {
  const module = veloqWatch();
  if (!module) return UNAVAILABLE;
  try {
    const title = i18n.t('recording.backgroundNotificationTitle', 'Recording activity');
    // The service's first notification opens the lift and can finish it, so a miss of the full
    // one leaves nothing that cannot be ended from the shade.
    const started = lift
      ? module.start(
          appId,
          title,
          companionAppId ?? null,
          lift.session,
          i18n.t('recording.controls.finish', 'Finish')
        )
      : companionAppId
        ? module.start(appId, title, companionAppId)
        : module.start(appId, title);
    return { state: asState(started?.state), heldLocked: started?.heldLocked === true };
  } catch (e) {
    log.warn('watch link start failed:', e);
    return UNAVAILABLE;
  }
}

export function stopWatchLink(): void {
  const module = veloqWatch();
  if (!module) return;
  try {
    module.stop();
  } catch (e) {
    log.warn('watch link stop failed:', e);
  }
}

/** Send one message. Sends go out one at a time in the order they were asked for. */
export async function sendToWatch(message: WatchMessage): Promise<WatchSendResult> {
  const module = veloqWatch();
  if (!module) return 'unavailable';
  try {
    const result = await module.send(message);
    return SEND_RESULTS.includes(result as WatchSendResult)
      ? (result as WatchSendResult)
      : 'failed';
  } catch (e) {
    log.warn('watch send failed:', e);
    return 'failed';
  }
}

/** Hear each message the watch sends. Returns the call that stops listening. */
export function addWatchMessageListener(listener: (message: WatchMessage) => void): () => void {
  const module = veloqWatch();
  if (!module) return () => {};
  const subscription = module.addListener('onMessage', (event) => {
    if (event.message) listener(event.message);
  });
  return () => subscription.remove();
}

/**
 * Ask the link for one retry event after `delayMs`. The wait runs on the native side, so it is due
 * with the phone locked, which a JavaScript timer is not. Asking again replaces the wait.
 */
export function askWatchRetry(delayMs: number): void {
  const module = veloqWatch();
  if (!module) return;
  try {
    module.askRetry(delayMs);
  } catch (e) {
    log.warn('watch retry ask failed:', e);
  }
}

/** Drop the wait asked for, if it has not fired. */
export function cancelWatchRetry(): void {
  const module = veloqWatch();
  if (!module) return;
  try {
    module.cancelRetry();
  } catch (e) {
    log.warn('watch retry cancel failed:', e);
  }
}

/** Hear each retry the link was asked for. Returns the call that stops listening. */
export function addWatchRetryListener(listener: () => void): () => void {
  const module = veloqWatch();
  if (!module) return () => {};
  const subscription = module.addListener('onRetry', () => listener());
  return () => subscription.remove();
}

/** Hear each change of the link's state. Returns the call that stops listening. */
export function addWatchStateListener(
  listener: (state: WatchState, detail: WatchStateDetail) => void
): () => void {
  const module = veloqWatch();
  if (!module) return () => {};
  const subscription = module.addListener('onState', (event) =>
    listener(asState(event.state), asDetail(event))
  );
  return () => subscription.remove();
}

/** Why the link is unavailable and the watches Garmin Connect knows. Empty with no module. */
export function watchStateDetail(): WatchStateDetail {
  const module = veloqWatch();
  if (!module) return NO_DETAIL;
  try {
    return asDetail(module.status());
  } catch (e) {
    log.warn('watch status failed:', e);
    return NO_DETAIL;
  }
}

/** What Settings shows of the watch: the link, the watch by name and which fields it holds. */
interface WatchSetup {
  /** False where the module is not built, which is every platform but Android. */
  built: boolean;
  /** False when Garmin Connect is missing. True while it is there but not answering. */
  garminConnect: boolean;
  /** Why the link is unavailable, null while it is not. */
  unavailableReason: WatchUnavailableReason | null;
  /** The watches Garmin Connect knows, in reach or not. */
  knownWatches: string[];
  /** `connected` when a watch answers, `noWatch` when Garmin Connect knows none that is in reach. */
  state: WatchState;
  watchName: string | null;
  /** By field id. False for every field while no watch is connected, as nothing can be read. */
  installed: Record<string, boolean>;
  /** By field id: the version the watch holds. Null when not installed or not reported. */
  versions: Record<string, number | null>;
}

const SETTLE_MS = 6_000;

function settled(state: WatchState): boolean {
  return state === 'connected' || state === 'noWatch' || state === 'unavailable';
}

/**
 * Open the link with no foreground service and wait for it to answer, so the watch can be read from
 * Settings. It must not be asked while a lift follows the watch: it opens the same link, which a
 * lift already holds.
 */
async function settle(appId: string, companionAppId: string): Promise<WatchState> {
  const module = veloqWatch();
  if (!module) return 'unavailable';
  let first: WatchState;
  try {
    first = asState(module.probe(appId, companionAppId));
  } catch (e) {
    log.warn('watch probe failed:', e);
    return 'unavailable';
  }
  if (settled(first)) return first;
  return new Promise((resolve) => {
    let stop = () => {};
    const timer = setTimeout(() => {
      stop();
      resolve(watchState());
    }, SETTLE_MS);
    stop = addWatchStateListener((next) => {
      if (!settled(next)) return;
      clearTimeout(timer);
      stop();
      resolve(next);
    });
  });
}

/**
 * The connected watch's name and, for each of `appIds`, whether it has that app. Reads the link
 * that is already open, so a lift may ask it. Null with no module or when it could not be read.
 */
export async function readWatchInfo(appIds: readonly string[]): Promise<{
  watchName: string | null;
  installed: Record<string, boolean>;
  versions: Record<string, number | null>;
} | null> {
  const module = veloqWatch();
  if (!module) return null;
  try {
    const info = await module.info([...appIds]);
    return {
      watchName: info.watchName ?? null,
      installed: info.installed,
      versions: info.versions ?? {},
    };
  } catch (e) {
    log.warn('watch info failed:', e);
    return null;
  }
}

/** Read the watch for Settings: whether Garmin Connect is there, the watch's name and its fields. */
export async function readWatchSetup(
  appId: string,
  companionAppId: string,
  fieldIds: readonly string[]
): Promise<WatchSetup> {
  const module = veloqWatch();
  const none = Object.fromEntries(fieldIds.map((id) => [id, false]));
  const noVersions = Object.fromEntries(fieldIds.map((id) => [id, null]));
  if (!module) {
    return {
      built: false,
      garminConnect: false,
      unavailableReason: null,
      knownWatches: [],
      state: 'unavailable',
      watchName: null,
      installed: none,
      versions: noVersions,
    };
  }
  const state = await settle(appId, companionAppId);
  const detail = watchStateDetail();
  const reason = state === 'unavailable' ? (detail.reason ?? 'notInstalled') : null;
  if (state !== 'connected') {
    return {
      built: true,
      garminConnect: reason !== 'notInstalled',
      unavailableReason: reason,
      knownWatches: detail.knownWatches,
      state,
      watchName: null,
      installed: none,
      versions: noVersions,
    };
  }
  const info = await readWatchInfo(fieldIds);
  return {
    built: true,
    garminConnect: true,
    unavailableReason: null,
    knownWatches: detail.knownWatches,
    state,
    watchName: info?.watchName ?? null,
    installed: { ...none, ...info?.installed },
    versions: { ...noVersions, ...info?.versions },
  };
}

/** Open a field's page in the Connect IQ store. False when the store would not open. */
export function openWatchStore(appId: string): boolean {
  const module = veloqWatch();
  if (!module) return false;
  try {
    return module.openStore(appId) === true;
  } catch (e) {
    log.warn('watch store failed:', e);
    return false;
  }
}

/** Whether this build can reach a watch at all, so Settings offers a page for it. */
export function watchModuleBuilt(): boolean {
  return veloqWatch() !== null;
}
