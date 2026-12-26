// The live lift's link to a Garmin watch: it carries messages, the engine decides what they mean
// and judges where the link stands. This is the one holder of the link's state on the phone.

import { AppState, PermissionsAndroid, Platform } from 'react-native';
import {
  strength,
  FfiWatchLinkPhase,
  FfiWatchStage,
  type FfiLiveStrengthOutcome,
  type FfiWatchLinkFacts,
  type FfiWatchStatus,
} from 'veloqrs';

import type { TranslationResource } from '@/i18n/types';
import { debug } from '@/shared/debug/debug';
import { getEngine } from '@/shared/native/engine';
import { LIFT_FIELD_APP_ID } from '@/shared/native/garminLiftField';
import {
  addWatchMessageListener,
  addWatchRetryListener,
  addWatchStateListener,
  askWatchRetry,
  cancelWatchRetry,
  holdWatchPage,
  readWatchInfo,
  sendToWatch,
  startWatchLink,
  stopWatchLink,
  type WatchMessage,
  type WatchSendResult,
  type WatchState,
  type WatchStateDetail,
  type WatchUnavailableReason,
  watchStateDetail,
} from '@/shared/native/garminWatch';

import { repostStrengthNotification } from './recordingNotification';

const log = debug.create('StrengthWatch');

/** How long to wait before sending the plan again, by attempt, in ms. The last repeats. */
const RESEND_AFTER_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

/** How long after a connect the status waits for the field's answer to the hello, in ms. */
const HELLO_WAIT_MS = 6_500;

/** How many things the link did are kept for the Garmin watch page to list. */
const HISTORY_LENGTH = 20;

/** The longest the link waits for the watch to take the message that the lift is over, in ms. */
const OVER_WAIT_MS = 3_000;

// The nearby devices grant exists from Android 12. Before it there is nothing to ask for.
const NEARBY_GRANT_FROM_SDK = 31;
// From Android 14 the service that keeps the link with the phone locked needs the nearby grant.
const LOCKED_GRANT_FROM_SDK = 34;

/**
 * The four groups the mark is drawn in, one glyph each, as the board draws them: linked and
 * following, set up needed by the athlete, working on it, and gone out of reach.
 */
export type WatchGroup = 'linked' | 'setup' | 'working' | 'gone';

/** The mark the header shows: the stage's group, and the stage its label reads out. */
export interface WatchMark {
  group: WatchGroup;
  stage: FfiWatchStage;
}

/** The key under `strength.watch.sheet.stage` of the line that says each stage. */
export const WATCH_STAGE_KEY: Record<
  FfiWatchStage,
  keyof TranslationResource['strength']['watch']['sheet']['stage']
> = {
  [FfiWatchStage.GarminConnectMissing]: 'garminConnectMissing',
  [FfiWatchStage.GarminConnectNotAnswering]: 'garminConnectNotAnswering',
  [FfiWatchStage.Starting]: 'starting',
  [FfiWatchStage.NoWatch]: 'noWatch',
  [FfiWatchStage.FieldNotInstalled]: 'fieldNotInstalled',
  [FfiWatchStage.FieldNotOpen]: 'fieldNotOpen',
  [FfiWatchStage.OpenNoLift]: 'openNoLift',
  [FfiWatchStage.PlanOnItsWay]: 'planOnItsWay',
  [FfiWatchStage.PlanOnWatch]: 'planOnWatch',
  [FfiWatchStage.WatchGone]: 'watchGone',
  [FfiWatchStage.FieldNeedsUpdate]: 'fieldNeedsUpdate',
};

/** One thing the link did, at `at` in epoch ms. A message heard is named by its kind, `k`. */
export type WatchLinkEntry =
  | { at: number; kind: 'state'; state: WatchState }
  | { at: number; kind: 'send'; result: WatchSendResult }
  | { at: number; kind: 'heard'; message: string };

/** What the Garmin watch page's test heard: the field's answer, or the stage that explains silence. */
export type WatchTestResult =
  | { kind: 'failed' | 'noWatch' | 'unavailable' | 'silent' }
  | { kind: 'answered'; ms: number; version: string | null };

/** How long the test waits for the field's reply once the watch has taken the hello. */
const TEST_REPLY_WAIT_MS = 5_000;

/** Which lift fields the watch holds, by Garmin app id, and the version each reports. */
interface WatchFields {
  installed: Record<string, boolean>;
  versions: Record<string, number | null>;
  /** The ids the watch did not answer on the last read, whose `installed` entry is no fact. */
  unknown: string[];
}

export interface StrengthWatchView {
  /** Null while no lift follows the watch, or Garmin Connect is missing, when nothing is shown. */
  mark: WatchMark | null;
  /** Where the link stands, as the engine judged it. Null while nothing follows the watch. */
  status: FfiWatchStatus | null;
  /** The last press from the watch can be undone. */
  canUndo: boolean;
  /** A send to the watch is in flight. */
  busy: boolean;
  /** Why Garmin Connect is not answering, null while it answers. */
  unavailableReason: WatchUnavailableReason | null;
  /** The lift fields the watch holds, null until the link has read them. */
  fields: WatchFields | null;
  /** The roles the screen has said hello in since Veloq opened: one sport set up is not another. */
  heard: WatchHeard;
}

export interface WatchHeard {
  lift: boolean;
  sections: boolean;
}

const NOT_HEARD: WatchHeard = { lift: false, sections: false };

/** The group a stage falls in. Garmin Connect missing falls in none, so it has no mark. */
function watchGroup(stage: FfiWatchStage): WatchGroup | null {
  switch (stage) {
    case FfiWatchStage.PlanOnWatch:
    case FfiWatchStage.OpenNoLift:
      return 'linked';
    case FfiWatchStage.Starting:
    case FfiWatchStage.PlanOnItsWay:
      return 'working';
    case FfiWatchStage.FieldNotOpen:
    case FfiWatchStage.FieldNotInstalled:
    case FfiWatchStage.FieldNeedsUpdate:
    case FfiWatchStage.NoWatch:
    case FfiWatchStage.GarminConnectNotAnswering:
      return 'setup';
    case FfiWatchStage.WatchGone:
      return 'gone';
    default:
      return null;
  }
}

/**
 * The mark the header shows, from the engine's stage. It shows while Garmin Connect is there, so
 * an athlete whose watch is not found still has something to press.
 */
function watchMark(stage: FfiWatchStage): WatchMark | null {
  const group = watchGroup(stage);
  return group ? { group, stage } : null;
}

const PHASES: Record<WatchState, FfiWatchLinkPhase> = {
  unavailable: FfiWatchLinkPhase.Unavailable,
  stopped: FfiWatchLinkPhase.Stopped,
  starting: FfiWatchLinkPhase.Starting,
  noWatch: FfiWatchLinkPhase.NoWatch,
  connected: FfiWatchLinkPhase.Connected,
};

const NOTHING: StrengthWatchView = {
  mark: null,
  status: null,
  canUndo: false,
  busy: false,
  unavailableReason: null,
  fields: null,
  heard: NOT_HEARD,
};

let following = false;
let state: WatchState = 'stopped';
/** Raised at each follow and stop, so an exchange a stop left hanging sends nothing after it. */
let epoch = 0;
/** Counts every request to follow, so an end waiting on its `over` can tell one came since. */
let followRequests = 0;
/** The watch lacks something a send did not deliver, which only a join makes good. */
let resendOwed = false;
/** One exchange with the watch runs at a time. What arrives during it only marks what is owed. */
let sending = false;
let joining = false;
let joinWanted = false;
let flushWanted = false;
/** Acknowledgements waiting to go, ahead of any plan or place still to send. */
let acks: WatchMessage[] = [];
/** The live lift the link last joined: null for the start list, undefined before any join. */
let joinedSession: string | null | undefined;
let heldLocked = false;
let canUndo = false;
let attempt = 0;
/** When the retry asked of the link is due, epoch ms, or null while none is asked. */
let resendDueAt: number | null = null;
let unlisten: (() => void)[] = [];
/** When the link last became connected, epoch seconds. */
let connectedAt: number | null = null;
/** Reads the status again once the wait for the field's answer is over. */
let helloTimer: ReturnType<typeof setTimeout> | null = null;
/** When every message the watch was owed last went through, epoch seconds. */
let deliveredAt: number | null = null;
let watchName: string | null = null;
let unavailableReason: WatchUnavailableReason | null = null;
let knownWatches: string[] = [];
let liftFieldInstalled: boolean | null = null;
let fields: WatchFields | null = null;
let heard: WatchHeard = NOT_HEARD;
/** The link is open for the Garmin watch page and no lift, so the page's leaving closes it. */
let heldForPage = false;
let pageHolds = 0;
let testResult: WatchTestResult | null = null;
/** The lift screen opened on the watch with no lift live, so the phone offers to follow it. */
let liftOffered = false;
let liftOfferDismissed = false;
let nearbyGranted: boolean | null = null;
let view: StrengthWatchView = NOTHING;
let history: readonly WatchLinkEntry[] = [];
const viewListeners = new Set<() => void>();
const outcomeListeners = new Set<(outcome: FfiLiveStrengthOutcome) => void>();

const nowSeconds = () => Date.now() / 1000;

function notify(): void {
  for (const listener of viewListeners) listener();
}

function remember(entry: WatchLinkEntry): void {
  history = [...history, entry].slice(-HISTORY_LENGTH);
  notify();
}

/** What only this link knows, for the engine to judge. A fact not known is left out. */
function linkFacts(): FfiWatchLinkFacts {
  const name = watchNameForStatus();
  return {
    phase: PHASES[state],
    // Garmin Connect is on the phone unless the link says it is not: one that needs an update or
    // whose service failed is installed and not answering.
    ...(unavailableReason == null
      ? {}
      : { garminConnectInstalled: unavailableReason !== 'notInstalled' }),
    ...(name == null ? {} : { watchName: name }),
    ...(liftFieldInstalled == null ? {} : { liftFieldInstalled }),
    ...(deliveredAt == null ? {} : { deliveredAt }),
    ...(connectedAt == null ? {} : { connectedAt }),
    // The engine ends its wait for the field's answer by this clock, not its own.
    now: Math.floor(nowSeconds()),
    ...(nearbyGranted == null ? {} : { nearbyGranted }),
    ...(lockedGrantApplies() ? { heldLocked } : {}),
  };
}

/** Whether the nearby grant is what keeps the link with the phone locked on this Android. */
function lockedGrantApplies(): boolean {
  return Platform.OS === 'android' && Number(Platform.Version) >= LOCKED_GRANT_FROM_SDK;
}

/** The connected watch, else the one Garmin Connect knows while none is in reach. */
function watchNameForStatus(): string | null {
  return watchName ?? (state === 'noWatch' ? (knownWatches[0] ?? null) : null);
}

function waitForHello(): void {
  if (helloTimer != null) clearTimeout(helloTimer);
  helloTimer = setTimeout(() => {
    helloTimer = null;
    publish();
  }, HELLO_WAIT_MS);
}

function readStatus(): FfiWatchStatus | null {
  try {
    return strength.watchStatus(linkFacts()) ?? null;
  } catch (e) {
    log.warn('watch status read failed:', e);
    // empty-on-error: no watch status is a watch not shown, and the failure is logged above.
    return null;
  }
}

function sameStatus(a: FfiWatchStatus | null, b: FfiWatchStatus | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.stage === b.stage &&
    a.action === b.action &&
    a.lastHeardAt === b.lastHeardAt &&
    a.fieldOpen === b.fieldOpen &&
    a.planOnWatch === b.planOnWatch &&
    a.fieldVersion === b.fieldVersion &&
    a.watchName === b.watchName
  );
}

function sameMark(a: WatchMark | null, b: WatchMark | null): boolean {
  if (a === b) return true;
  return a != null && b != null && a.group === b.group && a.stage === b.stage;
}

// Asks the engine where the link stands, on every change this link sees.
function publish(): void {
  let next = NOTHING;
  if (following) {
    const status = readStatus();
    next = {
      mark: status ? watchMark(status.stage) : null,
      status,
      canUndo,
      busy: sending,
      unavailableReason,
      fields,
      heard,
    };
  }
  if (
    sameMark(next.mark, view.mark) &&
    sameStatus(next.status, view.status) &&
    next.canUndo === view.canUndo &&
    next.busy === view.busy &&
    next.unavailableReason === view.unavailableReason &&
    next.fields === view.fields &&
    next.heard === view.heard
  )
    return;
  view = next;
  notify();
}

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

async function send(message: WatchMessage): Promise<WatchSendResult> {
  const result = await sendToWatch(message);
  remember({ at: Date.now(), kind: 'send', result });
  return result;
}

/** The live lift's id, null when none is live or the engine cannot say. */
function liveSessionId(): string | null {
  try {
    return strength.getLiveStrengthSession()?.id ?? null;
  } catch (e) {
    log.warn('live lift read failed:', e);
    // empty-on-error: no live lift is a lift not resumed, and the failure is logged above.
    return null;
  }
}

/** Send what acknowledgements wait. A lost one needs nothing: the watch sends its event again. */
async function sendAcks(at: number): Promise<boolean> {
  while (acks.length > 0) {
    const [ack, ...rest] = acks;
    acks = rest;
    if (ack) await send(ack);
    if (epoch !== at) return false;
  }
  return true;
}

/** Send in order, stopping at the first the watch did not take. True when every one went. */
async function sendAll(messages: readonly string[], at: number): Promise<boolean> {
  for (const text of messages) {
    if (acks.length > 0 && !(await sendAcks(at))) return false;
    const message = parse(text);
    if (!message) continue;
    const result = await send(message);
    if (epoch !== at) return false;
    if (result !== 'sent') {
      deliveredAt = null;
      return false;
    }
  }
  deliveredAt = nowSeconds();
  return true;
}

function clearResend(): void {
  if (resendDueAt != null) cancelWatchRetry();
  resendDueAt = null;
}

// The wait is the link's, not a JavaScript timer: those stop while the phone is locked.
function oweResend(): void {
  resendOwed = true;
  publish();
  if (resendDueAt != null || !following) return;
  const wait = RESEND_AFTER_MS[Math.min(attempt, RESEND_AFTER_MS.length - 1)] ?? 60_000;
  attempt += 1;
  resendDueAt = Date.now() + wait;
  askWatchRetry(wait);
}

// What the watch did not take goes again as a join, which the engine answers with all it needs.
function onRetryDue(): void {
  if (resendDueAt == null) return;
  resendDueAt = null;
  if (following && state === 'connected') wantJoin();
  else if (following) oweResend();
}

// A retry already due when the app returns to the front is acted on without waiting for its event.
function onAppState(next: string): void {
  if (next === 'active' && resendDueAt != null && Date.now() >= resendDueAt) onRetryDue();
}

/** Ask for a join, unless one is already under way: how it ends settles what is owed. */
function wantJoin(): void {
  if (joining) return;
  joinWanted = true;
  void pump();
}

/** Ask for what the engine says the watch is owed. */
function wantFlush(): void {
  flushWanted = true;
  void pump();
}

// A lift begun while the link was up, for the start list or another lift, joins the watch to it.
// A lift the watch began itself was joined by the engine as it started, so it is not joined twice.
function joinNewSession(): void {
  const live = liveSessionId();
  if (live == null || live === joinedSession || state !== 'connected') return;
  clearResend();
  attempt = 0;
  joinWanted = true;
  void pump();
}

async function join(at: number): Promise<void> {
  // A field open all along says nothing of its own when a new link rises, so the phone asks it to
  // answer. What it holds and its version then settle, before the plan goes.
  await send({ k: 'hello', v: 1 });
  if (epoch !== at) return;
  let messages: string[];
  try {
    const live = liveSessionId();
    messages = strength.watchJoin(nowSeconds()) ?? [];
    joinedSession = live;
  } catch (e) {
    // No lift is live, so there is nothing to follow.
    log.warn('watch join failed:', e);
    return;
  }
  if (await sendAll(messages, at)) {
    resendOwed = false;
    attempt = 0;
    clearResend();
  } else if (epoch === at) {
    oweResend();
  }
}

async function flush(at: number): Promise<void> {
  let messages: string[];
  try {
    messages = strength.watchOwed(nowSeconds()) ?? [];
  } catch (e) {
    log.warn('watch owed read failed:', e);
    return;
  }
  if (messages.length === 0) return;
  if (!(await sendAll(messages, at)) && epoch === at) oweResend();
}

/**
 * The one sender. It runs one exchange at a time until nothing is owed: acknowledgements first,
 * then a join, then what the engine says is owed. While a join is owed it carries the rest, so
 * nothing is flushed alone to a watch that lacks the plan.
 */
async function pump(): Promise<void> {
  if (sending || !following) return;
  sending = true;
  publish();
  const at = epoch;
  try {
    while (epoch === at) {
      if (acks.length > 0) {
        await sendAcks(at);
        continue;
      }
      if (joinWanted) {
        joinWanted = false;
        flushWanted = false;
        joining = true;
        try {
          await join(at);
        } finally {
          if (epoch === at) joining = false;
        }
      } else if (flushWanted) {
        flushWanted = false;
        if (!resendOwed) await flush(at);
      } else {
        break;
      }
      if (epoch === at) publish();
    }
  } finally {
    if (epoch === at) {
      sending = false;
      publish();
    }
  }
}

// The watch's name and whether it has the lift field, read once each time the link connects. A
// read the watch never answered keeps the earlier answer: a miss is not a missing field.
async function readWatch(): Promise<void> {
  const info = await readWatchInfo([LIFT_FIELD_APP_ID]);
  if (!following || state !== 'connected' || !info) return;
  watchName = info.watchName;
  if (!info.unknown.includes(LIFT_FIELD_APP_ID)) {
    liftFieldInstalled = info.installed[LIFT_FIELD_APP_ID] ?? null;
  }
  fields = { installed: info.installed, versions: info.versions, unknown: info.unknown };
  publish();
}

async function readNearby(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < NEARBY_GRANT_FROM_SDK) return;
  try {
    nearbyGranted = await Promise.resolve(
      PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)
    );
  } catch (e) {
    log.warn('nearby devices grant read failed:', e);
    nearbyGranted = null;
  }
  publish();
}

/** A hello with no role is an older lift screen's. A role of none says nothing about a sport. */
function noteHello(message: WatchMessage): void {
  const role = message.role === 'sections' ? 'sections' : message.role === 'none' ? null : 'lift';
  if (role == null || heard[role]) return;
  heard = { ...heard, [role]: true };
  publish();
}

function onMessage(message: WatchMessage): void {
  const kind = typeof message.k === 'string' ? message.k : '';
  remember({ at: Date.now(), kind: 'heard', message: kind });
  // A hello from the lift screen means it is installed and open now, and the install read at the
  // connect may predate it, so it is read again.
  if (kind === 'hello' && message.field !== 'sets') {
    void readWatch();
    noteHello(message);
  }
  // A hello with no field and no lift named is the lift screen opening: a run or the old sets
  // screen is not it, and nor is a screen that says its role is sections or none.
  if (
    kind === 'hello' &&
    message.field == null &&
    message.id == null &&
    message.role !== 'sections' &&
    message.role !== 'none' &&
    liveSessionId() == null
  ) {
    liftOffered = true;
    notify();
  }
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
  if (reply) acks = [...acks, reply];
  readUndo();
  if (answer.changed && answer.outcome) {
    const outcome = answer.outcome;
    // A lift begun here is the lift's link now, so the page leaving must not stop it, and the lift
    // takes its own hold, with the service that keeps it heard with the phone locked.
    clearLiftOffer();
    if (heldForPage) {
      heldForPage = false;
      heldLocked = holdForLift().heldLocked;
    }
    for (const listener of outcomeListeners) listener(outcome);
  }
  // What the engine owes the watch is owed on the live lift's link, so the link holds that lift.
  if (answer.owed && answer.outcome) joinedSession = answer.outcome.session.id;
  // A begin starts the lift, and a hello naming another plan owes the live one: either goes now.
  if ((answer.changed && answer.outcome) || answer.owed) flushWanted = true;
  // The watch is up, so a plan it never took goes now rather than at the next attempt.
  if (resendOwed && state === 'connected' && !joining) {
    clearResend();
    joinWanted = true;
  }
  void pump();
  publish();
}

// A change made elsewhere, such as a linked browser's edit, is announced on the engine's strength
// channel. While following, the watch is sent what it is then owed, whichever screen is open.
function onEngineChange(): void {
  if (!following) return;
  if (liftOffered && liveSessionId() != null) clearLiftOffer();
  readUndo();
  joinNewSession();
  wantFlush();
  publish();
}

function followEngine(): () => void {
  const engine = getEngine();
  if (!engine) return () => {};
  return engine.subscribe('strength', onEngineChange);
}

/** Nothing owed, nothing under way and no lift joined, as at each follow and each stop. */
function resetSender(): void {
  resendOwed = false;
  sending = false;
  joining = false;
  joinWanted = false;
  flushWanted = false;
  acks = [];
  joinedSession = undefined;
}

function onState(next: WatchState, detail?: WatchStateDetail): void {
  const was = state;
  state = next;
  if (next !== 'connected') clearLiftOffer();
  unavailableReason = next === 'unavailable' ? (detail?.reason ?? 'failed') : null;
  knownWatches = detail?.knownWatches ?? [];
  if (next !== was) remember({ at: Date.now(), kind: 'state', state: next });
  // The link's service may have taken over the workout's notification, which it then carries.
  repostStrengthNotification();
  if (next === 'connected' && was !== 'connected') {
    connectedAt = nowSeconds();
    waitForHello();
    deliveredAt = null;
    clearResend();
    attempt = 0;
    // The link dropped and came back, so a join under way when it dropped is not enough.
    joinWanted = true;
    void pump();
    void readWatch();
  }
  publish();
}

/**
 * Follow the live lift on the watch. Asked again, it keeps the link and starts its service, which
 * picks up a new grant.
 */
export function followStrengthWatch(): void {
  heldForPage = false;
  startFollowing();
}

function readLiveLift() {
  try {
    return strength.getLiveStrengthSession();
  } catch {
    // empty-on-error: the live lift only names the session the link starts under, and a link with no session mark is the honest start.
    return null;
  }
}

/** The lift's hold on the link, with the service and the notification that can end the live lift. */
function holdForLift() {
  const liveLift = readLiveLift();
  return liveLift?.startedAt
    ? startWatchLink(LIFT_FIELD_APP_ID, { session: liveLift.startedAt })
    : startWatchLink(LIFT_FIELD_APP_ID);
}

/** Follow the watch for a lift, or for the Garmin watch page alone, which starts no service. */
function startFollowing(forPage = false): void {
  followRequests += 1;
  const started = forPage ? holdWatchPage(LIFT_FIELD_APP_ID) : holdForLift();
  if (started.state === 'unavailable') {
    if (following) stopStrengthWatch();
    return;
  }
  heldLocked = started.heldLocked;
  if (following) {
    joinNewSession();
    // Asked again after a grant, so the grant is read again rather than kept as it was.
    void readNearby();
    publish();
    return;
  }
  following = true;
  epoch += 1;
  state = started.state;
  remember({ at: Date.now(), kind: 'state', state });
  resetSender();
  attempt = 0;
  connectedAt = state === 'connected' ? nowSeconds() : null;
  if (state === 'connected') waitForHello();
  deliveredAt = null;
  watchName = null;
  unavailableReason = null;
  knownWatches = watchStateDetail().knownWatches;
  liftFieldInstalled = null;
  fields = null;
  readUndo();
  const appState = AppState.addEventListener('change', onAppState);
  unlisten = [
    addWatchMessageListener(onMessage),
    addWatchStateListener(onState),
    addWatchRetryListener(onRetryDue),
    () => appState.remove(),
    followEngine(),
  ];
  repostStrengthNotification();
  if (state === 'connected') {
    joinWanted = true;
    void pump();
    void readWatch();
  }
  void readNearby();
  publish();
}

/**
 * Hold the link open for the Garmin watch page. During a lift the link is the lift's and is only
 * read; outside one this opens it, and the last release closes it. `unavailable` is why Garmin
 * Connect cannot be reached, null once the link is held.
 */
export function holdWatchLink(): {
  release: () => void;
  unavailable: WatchUnavailableReason | null;
} {
  pageHolds += 1;
  let unavailable: WatchUnavailableReason | null = null;
  if (!following) {
    startFollowing(true);
    if (following) heldForPage = true;
    else unavailable = watchStateDetail().reason ?? 'notInstalled';
  }
  let released = false;
  return {
    unavailable,
    release: () => {
      if (released) return;
      released = true;
      pageHolds -= 1;
      if (pageHolds === 0 && heldForPage) stopStrengthWatch();
    },
  };
}

function clearLiftOffer(): void {
  if (!liftOffered && !liftOfferDismissed) return;
  liftOffered = false;
  liftOfferDismissed = false;
  notify();
}

/**
 * Hold the link while the app is in front, for a watch that is set up: one connected or one Garmin
 * Connect knows. It starts no service, so the link is for hearing the lift screen open and no more.
 * The release lets it go.
 */
export function holdLiftOffer(): () => void {
  const held = holdWatchLink();
  if (held.unavailable || (state !== 'connected' && knownWatches.length === 0)) {
    held.release();
    return () => {};
  }
  return held.release;
}

/** The watch has its lift screen open and no lift is live, and the athlete has not put it away. */
export function getLiftOffer(): boolean {
  return liftOffered && !liftOfferDismissed;
}

/** Put the offer away until the watch leaves or a lift starts. */
export function dismissLiftOffer(): void {
  if (!liftOffered || liftOfferDismissed) return;
  liftOfferDismissed = true;
  notify();
}

/** The last test's answer, kept past the page that ran it. */
export function getWatchTest(): WatchTestResult | null {
  return testResult;
}

/** Send a hello and wait for the field's own hello back. Never rejects. */
export async function runWatchTest(): Promise<void> {
  testResult = null;
  notify();
  const started = Date.now();
  let settle: (version: string | null) => void = () => {};
  const reply = new Promise<string | null>((resolve) => {
    settle = resolve;
  });
  const stop = addWatchMessageListener((message) => {
    // An old sets screen on a watch answers a hello too, but it is not the lift screen this test asks about.
    if (message.k !== 'hello' || message.field === 'sets') return;
    settle(typeof message.app === 'string' ? message.app : null);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const sent = await send({ k: 'hello', v: 1 });
    if (sent !== 'sent') {
      testResult = { kind: sent };
      return;
    }
    const heard = await Promise.race([
      reply.then((version) => ({ version })),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), TEST_REPLY_WAIT_MS);
      }),
    ]);
    testResult = heard
      ? { kind: 'answered', ms: Date.now() - started, version: heard.version }
      : { kind: 'silent' };
  } finally {
    clearTimeout(timer);
    stop();
    notify();
  }
}

/** Stop following: the lift ended or was discarded. */
export function stopStrengthWatch(): void {
  if (!following) return;
  following = false;
  epoch += 1;
  for (const stop of unlisten) stop();
  unlisten = [];
  clearResend();
  if (helloTimer != null) clearTimeout(helloTimer);
  helloTimer = null;
  stopWatchLink();
  clearLiftOffer();
  state = 'stopped';
  remember({ at: Date.now(), kind: 'state', state });
  resetSender();
  heldLocked = false;
  canUndo = false;
  connectedAt = null;
  deliveredAt = null;
  watchName = null;
  unavailableReason = null;
  knownWatches = [];
  liftFieldInstalled = null;
  fields = null;
  nearbyGranted = null;
  heldForPage = false;
  publish();
}

/**
 * The lift was finished or discarded on the phone: tell the watch it is over, then stop the link.
 * Acknowledgements still queued go first. The link stays up until the watch takes the messages or
 * a short limit passes, so finishing never hangs on the watch. A lift the engine owes no `over`, as at sign-out, stops the link at once.
 */
export function endStrengthWatch(): void {
  if (!following) return;
  let texts: string[] = [];
  try {
    texts = strength.watchOver(nowSeconds()) ?? [];
  } catch (e) {
    log.warn('watch over read failed:', e);
  }
  const messages = texts.map(parse).filter((message): message is WatchMessage => message != null);
  // An acknowledgement still queued, as for a stop the watch made, goes before the over and
  // before the link stops, or the watch sends that press again for its whole activity.
  const queued = acks;
  acks = [];
  if (messages.length === 0 && queued.length === 0) {
    stopStrengthWatch();
    return;
  }
  const at = epoch;
  const requests = followRequests;
  const sendOver = async () => {
    for (const message of [...queued, ...messages]) await send(message);
  };
  const limit = new Promise<void>((resolve) => setTimeout(resolve, OVER_WAIT_MS));
  void Promise.race([sendOver(), limit]).finally(() => {
    // A follow asked since, by the start screen or a new lift, owns the link now: leave it be.
    if (following && epoch === at && followRequests === requests) stopStrengthWatch();
  });
}

/** Send the watch the plan now, with the waits between tries reset. False unless following. */
export function sendPlanNow(): boolean {
  if (!following) return false;
  clearResend();
  attempt = 0;
  wantJoin();
  return true;
}

/** Stop the link and follow it again, as after a grant. False unless following. */
export function restartWatchLink(): boolean {
  if (!following) return false;
  // A restart is not a release: the page's hold outlives it, or the page leaving would leave the link running.
  const held = heldForPage;
  stopStrengthWatch();
  startFollowing(held);
  heldForPage = held && following;
  return true;
}

/** The phone changed the lift: send the watch what the engine says it is now owed. */
export function strengthWatchChanged(): void {
  if (!following) return;
  readUndo();
  publish();
  wantFlush();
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
  if (outcome) wantFlush();
  return outcome;
}

/** True while a lift holds the watch link, which a Settings read must not reopen or close. */
export function isFollowingStrengthWatch(): boolean {
  return following;
}

export function getStrengthWatchView(): StrengthWatchView {
  return view;
}

/** The last things the link did, oldest first, kept in memory for the Garmin watch page. */
export function getStrengthWatchHistory(): readonly WatchLinkEntry[] {
  return history;
}

/** Hear each change of the view or the history. */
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
