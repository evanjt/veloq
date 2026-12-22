// The live lift's link to a Garmin watch: it carries messages, the engine decides what they mean.

import { strength, type FfiLiveStrengthOutcome } from 'veloqrs';

import { debug } from '@/shared/debug/debug';
import { LIFT_FIELD_APP_ID, SETS_FIELD_APP_ID } from '@/shared/native/garminLiftField';
import {
  addWatchMessageListener,
  addWatchStateListener,
  sendToWatch,
  startWatchLink,
  stopWatchLink,
  type WatchMessage,
  type WatchState,
} from '@/shared/native/garminWatch';

import { repostStrengthNotification } from './recordingNotification';

const log = debug.create('StrengthWatch');

/** How long to wait before sending the plan again, by attempt, in ms. The last repeats. */
const RESEND_AFTER_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

/** Whether the watch took the plan, has yet to, or has gone since it followed this lift. */
export type WatchMark = 'connected' | 'waiting' | 'notAnswering';

export interface StrengthWatchView {
  /** Null with no watch, no Garmin Connect or no module, when nothing is shown. */
  mark: WatchMark | null;
  /** The last press from the watch can be undone. */
  canUndo: boolean;
  /** False when Android would not keep the link with the phone locked. */
  heldLocked: boolean;
}

/** The mark the header shows, from the link's state and what this lift has heard of the watch. */
export function watchMark(
  state: WatchState,
  heard: boolean,
  resendOwed: boolean
): WatchMark | null {
  if (state === 'connected') return heard && !resendOwed ? 'connected' : 'waiting';
  if (!heard) return null;
  if (state === 'starting') return 'waiting';
  if (state === 'noWatch') return 'notAnswering';
  return null;
}

const NOTHING: StrengthWatchView = { mark: null, canUndo: false, heldLocked: false };

let following = false;
let state: WatchState = 'stopped';
let heard = false;
let resendOwed = false;
let heldLocked = false;
let canUndo = false;
let lockedAsked = false;
let attempt = 0;
let resendTimer: ReturnType<typeof setTimeout> | null = null;
let unlisten: (() => void)[] = [];
let view: StrengthWatchView = NOTHING;
const viewListeners = new Set<() => void>();
const outcomeListeners = new Set<(outcome: FfiLiveStrengthOutcome) => void>();

function publish(): void {
  const next: StrengthWatchView = following
    ? { mark: watchMark(state, heard, resendOwed), canUndo, heldLocked }
    : NOTHING;
  if (
    next.mark === view.mark &&
    next.canUndo === view.canUndo &&
    next.heldLocked === view.heldLocked
  )
    return;
  view = next;
  for (const listener of viewListeners) listener();
}

const nowSeconds = () => Date.now() / 1000;

function readUndo(): void {
  try {
    canUndo = strength.watchCanUndo();
  } catch (e) {
    log.warn('watch undo read failed:', e);
    canUndo = false;
  }
}

function parse(text: string): WatchMessage | null {
  try {
    return JSON.parse(text) as WatchMessage;
    // empty-on-error: not an engine read, a message the engine wrote that is not JSON has nothing to send
  } catch {
    return null;
  }
}

/** Send in order, stopping at the first the watch did not take. True when every one went. */
async function sendAll(messages: readonly string[]): Promise<boolean> {
  for (const text of messages) {
    const message = parse(text);
    if (!message) continue;
    const result = await sendToWatch(message);
    if (!following) return false;
    if (result !== 'sent') return false;
    heard = true;
  }
  return true;
}

function clearResend(): void {
  if (resendTimer) clearTimeout(resendTimer);
  resendTimer = null;
}

// What the watch did not take goes again as a join, which the engine answers with all it needs.
function oweResend(): void {
  resendOwed = true;
  publish();
  if (resendTimer || !following) return;
  const wait = RESEND_AFTER_MS[Math.min(attempt, RESEND_AFTER_MS.length - 1)] ?? 60_000;
  attempt += 1;
  resendTimer = setTimeout(() => {
    resendTimer = null;
    if (following && state === 'connected') void join();
    else if (following) oweResend();
  }, wait);
}

async function join(): Promise<void> {
  let messages: string[];
  try {
    messages = strength.watchJoin(nowSeconds()) ?? [];
  } catch (e) {
    // No lift is live, so there is nothing to follow.
    log.warn('watch join failed:', e);
    return;
  }
  if (await sendAll(messages)) {
    resendOwed = false;
    attempt = 0;
    clearResend();
    publish();
  } else if (following) {
    oweResend();
  }
}

async function flush(): Promise<void> {
  let messages: string[];
  try {
    messages = strength.watchOwed(nowSeconds()) ?? [];
  } catch (e) {
    log.warn('watch owed read failed:', e);
    return;
  }
  if (messages.length === 0) return;
  if (!(await sendAll(messages)) && following) oweResend();
  publish();
}

function onMessage(message: WatchMessage): void {
  heard = true;
  let answer: ReturnType<typeof strength.watchMessage>;
  try {
    answer = strength.watchMessage(JSON.stringify(message));
  } catch (e) {
    log.warn('the engine could not read a watch message:', e);
    publish();
    return;
  }
  // Null while the engine is closed: no acknowledgement goes, so the watch sends it again.
  if (!answer) return;
  const reply = answer.reply ? parse(answer.reply) : null;
  // A lost acknowledgement needs nothing here: the watch sends the event again.
  if (reply) void sendToWatch(reply);
  readUndo();
  if (answer.changed && answer.outcome) {
    const outcome = answer.outcome;
    for (const listener of outcomeListeners) listener(outcome);
    // A begin starts the lift: what the engine now owes the watch for it goes as for a live lift.
    void flush();
  }
  // The watch is up, so a plan it never took goes now rather than at the next attempt.
  if (resendOwed && state === 'connected') {
    clearResend();
    void join();
  }
  publish();
}

function onState(next: WatchState): void {
  const was = state;
  state = next;
  // The link's service may have taken over the workout's notification, which it then carries.
  repostStrengthNotification();
  if (next === 'connected' && was !== 'connected') {
    clearResend();
    attempt = 0;
    void join();
  }
  publish();
}

/** Follow the live lift on the watch. Asked again, it restarts the link to pick up a new grant. */
export function followStrengthWatch(): void {
  const started = startWatchLink(LIFT_FIELD_APP_ID, SETS_FIELD_APP_ID);
  if (started.state === 'unavailable') {
    if (following) stopStrengthWatch();
    return;
  }
  heldLocked = started.heldLocked;
  if (following) {
    publish();
    return;
  }
  following = true;
  lockedAsked = false;
  state = started.state;
  heard = false;
  resendOwed = false;
  attempt = 0;
  readUndo();
  unlisten = [addWatchMessageListener(onMessage), addWatchStateListener(onState)];
  repostStrengthNotification();
  if (state === 'connected') void join();
  publish();
}

/** Stop following: the lift ended or was discarded. */
export function stopStrengthWatch(): void {
  if (!following) return;
  following = false;
  for (const stop of unlisten) stop();
  unlisten = [];
  clearResend();
  stopWatchLink();
  state = 'stopped';
  heard = false;
  resendOwed = false;
  heldLocked = false;
  canUndo = false;
  publish();
}

/** The phone changed the lift: send the watch what the engine says it is now owed. */
export function strengthWatchChanged(): void {
  if (!following) return;
  readUndo();
  publish();
  void flush();
}

/** Undo the last press from the watch. Answers the lift after it, or null when it was refused. */
export function undoWatchPress(): FfiLiveStrengthOutcome | null {
  if (!following) return null;
  let outcome: FfiLiveStrengthOutcome | null = null;
  try {
    outcome = strength.watchUndo();
  } catch (e) {
    log.warn('watch undo refused:', e);
  }
  readUndo();
  publish();
  if (outcome) void flush();
  return outcome;
}

/** True once a lift, the one time the grant that keeps the link locked is asked for unprompted. */
export function takeLockedAsk(): boolean {
  if (!following || lockedAsked) return false;
  lockedAsked = true;
  return true;
}

export function getStrengthWatchView(): StrengthWatchView {
  return view;
}

export function subscribeStrengthWatch(listener: () => void): () => void {
  viewListeners.add(listener);
  return () => viewListeners.delete(listener);
}

/** Hear each change a watch message made to the lift, to draw it. */
export function onStrengthWatchOutcome(
  listener: (outcome: FfiLiveStrengthOutcome) => void
): () => void {
  outcomeListeners.add(listener);
  return () => outcomeListeners.delete(listener);
}
