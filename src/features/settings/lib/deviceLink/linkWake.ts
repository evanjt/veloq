/**
 * What the phone does when a linked browser asks it to wake.
 *
 * A wake push names a wake id and its kind and no athlete. The engine derives
 * the link's room from the id, and the one decision below is made from that
 * room and whether Veloq is in front.
 */

import type { LinkWake } from '@/features/insights/light';

type WakeAction = 'ignore' | 'rejoin' | 'sync' | 'notify';

interface WakeFacts {
  /** The room of the live link the wake id derives, none for an id no live link derives. */
  room: string | null | undefined;
  inFront: boolean;
  kind: LinkWake['kind'];
}

/**
 * An id no live link derives is ignored, which is what stops wakes the moment
 * a browser is unlinked. In front the phone rejoins the room, whatever the
 * kind. Out of front a quiet wake syncs and a visible one posts the fallback
 * notification.
 */
export function wakeAction({ room, inFront, kind }: WakeFacts): WakeAction {
  if (!room) return 'ignore';
  if (inFront) return 'rejoin';
  return kind === 'visible' ? 'notify' : 'sync';
}

/** The effects a wake can have, supplied by the caller so the decision stays testable. */
export interface LinkWakeDeps {
  /** The room of the live link whose wake id this is, none when no link derives it. */
  wakeRoom(id: string): string | null;
  inFront(): boolean;
  /** Close the room's seat and sit again at once. */
  rejoin(room: string): void;
  /** Update the link's copy; true when it was updated. */
  sync(room: string): Promise<boolean>;
  /** Post the fallback notification for the link, replacing one already posted. */
  notify(room: string): Promise<void>;
  /** Take the link's fallback notification down. */
  dismiss(room: string): Promise<void>;
  /** Take the link notices of devices the link record no longer lists out of the schedule. */
  keepNotices(): Promise<void>;
}

/**
 * Carry out one wake. A wake never throws: an engine that cannot answer is an ignored wake.
 * Every wake also reconciles the link notices, the one point where a closed app with a device
 * unlinked or lapsed is woken, whatever the wake itself does.
 */
export async function handleLinkWake(wake: LinkWake, deps: LinkWakeDeps): Promise<void> {
  try {
    await carryOutWake(wake, deps);
  } finally {
    await deps.keepNotices().catch(() => undefined);
  }
}

async function carryOutWake(wake: LinkWake, deps: LinkWakeDeps): Promise<void> {
  let room: string | null;
  try {
    room = deps.wakeRoom(wake.id);
  } catch {
    return;
  }
  const action = wakeAction({
    room,
    inFront: deps.inFront(),
    kind: wake.kind,
  });
  if (action === 'ignore' || room === null) return;
  switch (action) {
    case 'rejoin':
      deps.rejoin(room);
      return;
    case 'notify':
      await deps.notify(room);
      return;
    case 'sync':
      if (await deps.sync(room)) await deps.dismiss(room);
      return;
  }
}

/** What opening the library for a wake reads and does, supplied so the rule stays testable. */
export interface WakeLibraryDeps {
  /** Whether the engine is open now. */
  ready(): boolean;
  /** How many times this JavaScript runtime has opened the library. */
  openedHere(): number;
  /** Whether an athlete is signed in, read from the secure store if need be. */
  signedIn(): Promise<boolean>;
  /** Where the library lives. */
  path(): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  open(path: string): Promise<boolean>;
}

/**
 * Open the library for a wake that arrived in a cold process, which mounts no
 * screen and so never opens it. Answers whether the engine is open.
 *
 * A library this runtime opened before and is closed now was closed on
 * purpose, by a restore between its close and its reopen or by a sign-out, so
 * a wake never reopens it. Nor does it open one with nobody signed in, or
 * create one where none is on disk.
 */
export async function openLibraryForWake(deps: WakeLibraryDeps): Promise<boolean> {
  if (deps.ready()) return true;
  if (deps.openedHere() > 0) return false;
  try {
    if (!(await deps.signedIn())) return false;
    const path = await deps.path();
    if (!path || !(await deps.exists(path))) return false;
    return await deps.open(path);
  } catch {
    return false;
  }
}

interface WakeAskDeps {
  /** The notification permission as the system holds it now. */
  read(): Promise<'granted' | 'askable' | 'blocked'>;
  /** Show the one sentence and answer whether the athlete agreed to be asked. */
  confirm(): Promise<boolean>;
  /** Raise the system's own dialog. */
  request(): Promise<unknown>;
}

/**
 * When a browser has just been linked, ask for notifications once, with one
 * sentence saying what a linked browser can ask of this phone. Asked only while
 * the system will still show its dialog; a refusal leaves the link working
 * without the fallback.
 */
export async function askForWakeNotifications(deps: WakeAskDeps): Promise<void> {
  if ((await deps.read()) !== 'askable') return;
  if (!(await deps.confirm())) return;
  await deps.request();
}
