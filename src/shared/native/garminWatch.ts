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
export interface WatchLinkStart {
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
 * foreground only, the one state Android lets a foreground service start from.
 */
export function startWatchLink(appId: string, companionAppId?: string): WatchLinkStart {
  const module = veloqWatch();
  if (!module) return UNAVAILABLE;
  try {
    const title = i18n.t('recording.backgroundNotificationTitle', 'Recording activity');
    const started = companionAppId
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

/** Hear each change of the link's state. Returns the call that stops listening. */
export function addWatchStateListener(listener: (state: WatchState) => void): () => void {
  const module = veloqWatch();
  if (!module) return () => {};
  const subscription = module.addListener('onState', (event) => listener(asState(event.state)));
  return () => subscription.remove();
}
