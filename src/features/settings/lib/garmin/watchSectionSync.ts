/**
 * The section sync to the Veloq screen on a Garmin watch, while the screen is open in a run.
 *
 * The engine composes each batch from what the watch last named as held, so the phone never runs
 * ahead of the watch. One batch is out at a time: the next goes only once the watch answers the
 * last with what it holds. A section counts as on the watch only from that answer. With no answer
 * the sync ends and the sections read sent and not confirmed.
 *
 * The coming week's plan goes first, in batches of its own kind, and sections only once no plan
 * batch is owed. One batch is out at a time across both. A field that never answers a plan batch
 * holds the plan back only until the wait ends: the sync goes on with sections, and a plan batch
 * is not tried again in that sync.
 *
 * A sync starts on the screen's hello in any role, on a plan change, when Veloq opens, and from
 * Sync now. It never sends while a lift is live, and the link's sync lane holds a batch while a
 * lift holds the link.
 *
 * Each sync reads the phone's position once, only when location is already allowed and never by
 * asking, so the engine sends the sections of the area the athlete is in first.
 *
 * A detection run, a section edit and Veloq opening each ask for the background sync, which sends
 * what the watch is still owed with Veloq closed.
 */

import {
  sections,
  strength,
  type FfiWatchChoice,
  type FfiWatchSectionCounts,
  type FfiWatchSectionRow,
} from 'veloqrs';

import { readHeldPosition } from '@/shared/app/useUserLocation';
import { debug } from '@/shared/debug/debug';
import type { LatLngShort } from '@/shared/geo/distance';
import { getEngine } from '@/shared/native/engine';
import { LIFT_FIELD_APP_ID } from '@/shared/native/garminLiftField';
import { formatLocalDate } from '@/shared/time/localDay';
import {
  addWatchMessageListener,
  askBackgroundWatchSync,
  holdWatchSync,
  releaseWatchSync,
  sendSyncToWatch,
  type WatchMessage,
} from '@/shared/native/garminWatch';

const log = debug.create('WatchSectionSync');

const PLAN_KIND = 'days';

/** How long a batch or a hello waits for the screen's answer before the sync ends, in ms. */
export const WATCH_ANSWER_WAIT_MS = 60_000;

/**
 * `idle`: no sync has run since Veloq opened.
 * `sending`: a batch is out and the watch has not answered it.
 * `sentNotConfirmed`: the last sync ended with sections the watch never confirmed.
 * `confirmed`: the watch named every section it should hold.
 */
export type WatchSectionSyncPhase = 'idle' | 'sending' | 'sentNotConfirmed' | 'confirmed';

export interface WatchSectionSyncView {
  phase: WatchSectionSyncPhase;
  /** The watch the last sync ran with, as the link names it. */
  watchId: string | null;
  /** The engine's count of the sections that watch should hold and confirmed, read as a sync ends. */
  counts: FfiWatchSectionCounts | null;
  /** The engine's sections for that watch, read with the counts: each with its best and choice. */
  rows: FfiWatchSectionRow[];
}

interface Sync {
  watchId: string;
  number: number;
  place: number;
  /** A batch is out and its answer has not come. */
  awaiting: boolean;
  /** The kind of the batch that is out, `days` for the plan and `sec` for sections. */
  kind: string | null;
  /** The plan went unanswered for the wait, so the rest of this sync sends sections only. */
  planGivenUp: boolean;
  /** The phone's position as the sync began, the same for every batch so the pick holds still. */
  here: LatLngShort | null;
}

let view: WatchSectionSyncView = { phase: 'idle', watchId: null, counts: null, rows: [] };
/** The position the last sync read with, so a choice re-reads the same pick. */
let lastHere: LatLngShort | null = null;
let current: Sync | null = null;
let lastNumber = 0;
let holding = false;
let answerTimer: ReturnType<typeof setTimeout> | null = null;
let stopListening: (() => void) | null = null;
let followingEngine = false;
const listeners = new Set<() => void>();

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function publish(next: Partial<WatchSectionSyncView>): void {
  view = { ...view, ...next };
  for (const listener of listeners) listener();
}

/** A lift that is live owns the link: nothing of the sync goes while it runs. */
function liftIsLive(): boolean {
  try {
    const session = strength.getLiveStrengthSession();
    return session != null && session.endedAt == null;
  } catch {
    // empty-on-error: an unreadable lift is taken as live, so a sync never sends under one.
    return true;
  }
}

/** A sync number no earlier sync used, even one from before Veloq last closed. */
function nextNumber(): number {
  lastNumber = Math.max(lastNumber + 1, nowSeconds() % 2 ** 31);
  return lastNumber;
}

function clearAnswerWait(): void {
  if (answerTimer != null) clearTimeout(answerTimer);
  answerTimer = null;
}

function hold(): boolean {
  if (holding) return true;
  const state = holdWatchSync(LIFT_FIELD_APP_ID);
  if (state === 'unavailable') return false;
  holding = true;
  return true;
}

function release(): void {
  clearAnswerWait();
  if (!holding) return;
  holding = false;
  releaseWatchSync();
}

async function readCounts(watchId: string, here: LatLngShort | null): Promise<void> {
  lastHere = here;
  try {
    const [counts, rows] = await Promise.all([
      sections.watchSectionCounts(watchId, nowSeconds(), here?.lat, here?.lng),
      sections.watchSectionList(watchId, nowSeconds(), here?.lat, here?.lng),
    ]);
    if (counts && view.watchId === watchId) publish({ counts, rows: rows ?? [] });
  } catch (e) {
    log.warn('section counts read failed:', e);
  }
}

/** Read the page's counts and rows for `watchId` now, with no sync running. */
export function refreshWatchSections(watchId: string): Promise<void> {
  if (view.watchId !== watchId) publish({ watchId, counts: null, rows: [] });
  return readCounts(watchId, lastHere);
}

/** Always include a section on the watch, leave it out, or `null` to let the ranking decide. */
export async function chooseWatchSection(
  sectionId: string,
  choice: FfiWatchChoice | null
): Promise<void> {
  try {
    sections.watchSectionSetChoice(sectionId, choice ?? undefined);
  } catch (e) {
    log.warn('section choice failed:', e);
    return;
  }
  if (view.watchId) await readCounts(view.watchId, lastHere);
}

/** The sync ended: with nothing left owed the watch confirmed it all, otherwise it did not. */
function end(confirmed: boolean): void {
  const watchId = current?.watchId ?? null;
  const here = current?.here ?? null;
  current = null;
  release();
  publish({
    phase: confirmed ? 'confirmed' : 'sentNotConfirmed',
    watchId: watchId ?? view.watchId,
  });
  if (watchId) void readCounts(watchId, here);
}

function waitForAnswer(): void {
  clearAnswerWait();
  answerTimer = setTimeout(() => {
    answerTimer = null;
    const sync = current;
    if (sync?.awaiting && sync.kind === PLAN_KIND && !sync.planGivenUp) {
      // An old field never answers the plan: sections go on once the wait is up.
      sync.planGivenUp = true;
      sync.awaiting = false;
      void sendNext(sync);
    } else if (sync?.awaiting) end(false);
    else if (sync == null) release();
  }, WATCH_ANSWER_WAIT_MS);
}

function parse(text: string): WatchMessage | null {
  try {
    const value: unknown = JSON.parse(text);
    return value != null && typeof value === 'object' ? (value as WatchMessage) : null;
  } catch {
    return null;
  }
}

/** Send the batch the engine says is next, or end the sync when nothing is owed. */
async function sendNext(sync: Sync): Promise<void> {
  if (liftIsLive()) {
    end(false);
    return;
  }
  sync.awaiting = true;
  let text: string | undefined;
  try {
    text = await sections.watchSectionBatch(
      sync.watchId,
      sync.number,
      sync.place,
      nowSeconds(),
      sync.here?.lat,
      sync.here?.lng,
      sync.planGivenUp ? undefined : formatLocalDate(new Date())
    );
  } catch (e) {
    log.warn('section batch read failed:', e);
  }
  if (current !== sync) return;
  // Nothing owed is the watch's own answer naming everything it should hold.
  if (text == null) {
    end(true);
    return;
  }
  const batch = parse(text);
  if (!batch) {
    end(false);
    return;
  }
  sync.kind = typeof batch.k === 'string' ? batch.k : null;
  publish({ phase: 'sending', watchId: sync.watchId });
  waitForAnswer();
  const result = await sendSyncToWatch(batch);
  if (current !== sync) return;
  if (result !== 'sent') {
    log.warn(`a section batch was not sent: ${result}`);
    end(false);
  }
}

async function readHere(): Promise<LatLngShort | null> {
  try {
    return await readHeldPosition();
  } catch (e) {
    // empty-on-error: with no position the engine sends the latest activity's area first.
    log.warn('position read failed:', e);
    return null;
  }
}

async function begin(watchId: string): Promise<void> {
  if (liftIsLive() || !hold()) return;
  const sync: Sync = {
    watchId,
    number: nextNumber(),
    place: 0,
    awaiting: true,
    kind: null,
    planGivenUp: false,
    here: null,
  };
  current = sync;
  sync.here = await readHere();
  if (current !== sync) return;
  await sendNext(sync);
}

function onHeld(message: WatchMessage): void {
  try {
    sections.watchSectionHeld(JSON.stringify(message), nowSeconds());
  } catch (e) {
    log.warn('section answer refused:', e);
    return;
  }
  const sync = current;
  // An answer to another sync's batch, or a repeat, says what the watch holds and sends nothing.
  if (!sync || !sync.awaiting || message.n !== sync.number || message.w !== sync.watchId) return;
  sync.awaiting = false;
  sync.place += 1;
  void sendNext(sync);
}

function onMessage(message: WatchMessage): void {
  if (message.k === 'held' || message.k === 'daysHeld') onHeld(message);
  else if (message.k === 'hello' && typeof message.w === 'string') {
    void begin(message.w);
  }
}

/** A detection run or a section edit can owe the watch a section. */
function followEngine(): void {
  if (followingEngine) return;
  const engine = getEngine();
  if (!engine) return;
  followingEngine = true;
  engine.subscribe('detectionApplied', askBackgroundWatchSync);
  engine.subscribe('sections', askBackgroundWatchSync);
  // A plan change that owes the watch something starts a sync once the field says hello.
  engine.subscribe('calendar', () => void syncSectionsToWatch());
}

/**
 * Hear the screen's hellos and answers, and the engine's section changes, for as long as Veloq
 * runs. Asked again, it does nothing.
 */
export function listenForWatchSections(): void {
  followEngine();
  if (stopListening) return;
  stopListening = addWatchMessageListener(onMessage);
}

/**
 * Ask the screen to say hello, which starts a sync when it is open in a run. Used when Veloq opens
 * and from Sync now. The link is let go when no answer comes. False when nothing was sent.
 */
export async function syncSectionsToWatch(): Promise<boolean> {
  listenForWatchSections();
  askBackgroundWatchSync();
  if (current?.awaiting || liftIsLive() || !hold()) return false;
  waitForAnswer();
  const result = await sendSyncToWatch({ k: 'hello', v: 1 });
  if (result === 'sent') return true;
  if (current == null) release();
  return false;
}

export function getWatchSectionSync(): WatchSectionSyncView {
  return view;
}

/** Hear each change of the sync's view. */
export function subscribeWatchSectionSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
