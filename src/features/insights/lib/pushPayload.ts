/**
 * Extract the webhook payload from a background-notification task invocation.
 *
 * The shape varies by platform and expo-notifications version: iOS wraps the
 * push data as a JSON string under `data.dataString`, Android FCM data
 * messages arrive under `data.body`, and some paths deliver the data object
 * flat. The worker sends `{ event_type, athlete_id, activity_id }`, or for an
 * install that registered a push key `{ v, sealed }`, which `openReceivedPush`
 * and `openTappedPush` open into those fields before anything here reads them.
 */

import { engine } from 'veloqrs';
import { readPushKey } from '@/shared/app/pushKey';

export type PushPayloadShape = 'dataString' | 'body' | 'flat' | 'nested' | 'none';

/** What a link wake names: the wake id, and whether the page asked for a notification. */
export interface LinkWake {
  id: string;
  kind: 'quiet' | 'visible';
}

export const LINK_WAKE_EVENT = 'LINK_WAKE';

export interface PushEventPayload {
  eventType?: string | undefined;
  /** Set only for a `LINK_WAKE` that names its wake id. A wake names no athlete. */
  wake?: LinkWake | undefined;
  activityId?: string | undefined;
  athleteId?: string | undefined;
  /** Which shape matched, for diagnostics. */
  sourceShape: PushPayloadShape;
  /** Top-level key names of the raw task data, for diagnostics. No values. */
  rawKeys: string[];
}

interface WorkerPayload {
  event_type?: unknown;
  activity_id?: unknown;
  athlete_id?: unknown;
  wake?: unknown;
  kind?: unknown;
}

/** The wake a payload names, or null. A wake with no kind, or one not known, is quiet. */
function readWake(obj: WorkerPayload): LinkWake | null {
  if (obj.event_type !== LINK_WAKE_EVENT) return null;
  if (typeof obj.wake !== 'string' || !obj.wake) return null;
  return { id: obj.wake, kind: obj.kind === 'visible' ? 'visible' : 'quiet' };
}

function readFields(obj: WorkerPayload): {
  eventType?: string | undefined;
  activityId?: string | undefined;
  athleteId?: string | undefined;
  wake?: LinkWake | undefined;
} | null {
  const eventType = typeof obj.event_type === 'string' ? obj.event_type : undefined;
  if (!eventType) return null;
  const activityId =
    typeof obj.activity_id === 'string' || typeof obj.activity_id === 'number'
      ? String(obj.activity_id)
      : undefined;
  const athleteId =
    typeof obj.athlete_id === 'string' || typeof obj.athlete_id === 'number'
      ? String(obj.athlete_id)
      : undefined;
  const wake = readWake(obj) ?? undefined;
  return { eventType, activityId, athleteId, wake };
}

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    // empty-on-error: a payload that is not JSON carries no fields, and the caller ignores it.
    return null;
  }
}

/**
 * The four wrappings a push data object can arrive in, in the order they are
 * tried. Shared so the tap path and the background task read one wire format
 * one way: two readings of it is what made a wrapped payload a dead tap
 *.
 */
function unwrappings(
  data: Record<string, unknown> | null
): { shape: PushPayloadShape; obj: Record<string, unknown> | null }[] {
  return [
    { shape: 'dataString', obj: parseJsonObject(data?.dataString) },
    { shape: 'body', obj: parseJsonObject(data?.body) },
    { shape: 'flat', obj: data },
    {
      shape: 'nested',
      obj:
        data?.data && typeof data.data === 'object' ? (data.data as Record<string, unknown>) : null,
    },
  ];
}

export function extractPushPayload(taskData: unknown): PushEventPayload {
  const outer =
    taskData && typeof taskData === 'object' ? (taskData as Record<string, unknown>) : null;
  const rawKeys = outer ? Object.keys(outer) : [];
  const data =
    outer?.data && typeof outer.data === 'object' ? (outer.data as Record<string, unknown>) : null;

  for (const { shape, obj } of unwrappings(data)) {
    if (!obj) continue;
    const fields = readFields(obj as WorkerPayload);
    if (fields) {
      return { ...fields, sourceShape: shape, rawKeys };
    }
  }

  return { sourceShape: 'none', rawKeys };
}

/**
 * The link wake a push or a notification response carries, or null. Reads the
 * same four wrappings as `extractPushPayload`, so the tap and the task agree.
 */
export function linkWakeOf(data: unknown): LinkWake | null {
  const outer = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  for (const { obj } of unwrappings(outer)) {
    if (!obj) continue;
    const wake = readWake(obj as WorkerPayload);
    if (wake) return wake;
  }
  return null;
}

/**
 * The athlete a notification was sent for, or undefined when it names none.
 *
 * The server's push carries `athlete_id`, so a tray entry from a server push
 * can be told apart from one of the athlete signed in now. An entry the app
 * presents names its library instead, see `pushDataLibraryId`.
 */
export function pushDataAthleteId(data: unknown): string | undefined {
  const outer = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  for (const { obj } of unwrappings(outer)) {
    if (!obj) continue;
    const athleteId = text(obj.athleteId) ?? text(obj.athlete_id);
    if (athleteId) return athleteId;
  }
  return undefined;
}

/**
 * The library an entry the app presented was stamped with, or undefined. A
 * files library that adds Garmin has no athlete to name, so the entry names
 * the library it was posted from instead.
 */
export function pushDataLibraryId(data: unknown): string | undefined {
  const outer = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  for (const { obj } of unwrappings(outer)) {
    if (!obj) continue;
    const libraryId = text(obj.libraryId);
    if (libraryId) return libraryId;
  }
  return undefined;
}

/** Where a tapped notification should land, and how to get there. */
export interface PushTapTarget {
  path: string;
  /**
   * `navigate` for a bare route, so one that targets a mounted tab switches to
   * it rather than stacking a duplicate tab screen on every tap. A specific
   * activity or section is a `push`.
   */
  mode: 'push' | 'navigate';
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value
    ? value
    : typeof value === 'number'
      ? String(value)
      : undefined;

/**
 * Where a tap on this push should land, or null when the payload names
 * nowhere.
 *
 * Takes `content.data` from the notification response, which is the same
 * object `extractPushPayload` reaches through `taskData.data`, and unwraps it
 * the same four ways. Both the worker's camelCase tap fields and its snake_case
 * webhook fields are read, because the visible push carries both.
 */
export function tapTargetFromPushData(data: unknown): PushTapTarget | null {
  const outer = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;

  for (const { obj } of unwrappings(outer)) {
    if (!obj) continue;
    // The library key, when the push's activity lives on a row its id does
    // not key: the engine names it and the native handler writes it here.
    const activityId = text(obj.activityKey) ?? text(obj.activityId) ?? text(obj.activity_id);
    if (activityId) return { path: `/activity/${encodeURIComponent(activityId)}`, mode: 'push' };
    const sectionId = text(obj.sectionId) ?? text(obj.section_id);
    if (sectionId) return { path: `/section/${encodeURIComponent(sectionId)}`, mode: 'push' };
    const route = text(obj.route);
    if (route) return { path: route, mode: 'navigate' };
  }

  return null;
}

/** The wrapping that holds a sealed push, as `{ v, sealed }`, or null for a plain one. */
function sealedWire(data: Record<string, unknown> | null): string | null {
  for (const { obj } of unwrappings(data)) {
    if (obj && typeof obj.sealed === 'string') {
      return JSON.stringify({ v: obj.v, sealed: obj.sealed });
    }
  }
  return null;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/** A sealed push opened by the engine under the stored key, or null when it does not open. */
async function openSealed(wire: string): Promise<Record<string, unknown> | null> {
  const key = await readPushKey();
  const opened = engine.openPush(key ?? undefined, wire);
  return opened === undefined ? null : parseJsonObject(opened);
}

/**
 * A tapped entry's payload, with a sealed push opened into the fields a tap
 * reads, or null when it will not open: the tap then opens the app where it
 * is. A plain entry is returned as it is and the engine is not asked, since
 * the native handlers post their own entries with plain fields.
 */
export async function openTappedPush(data: unknown): Promise<unknown> {
  const wire = sealedWire(asObject(data));
  return wire === null ? data : openSealed(wire);
}

/**
 * The task data of a push as it was received, with a sealed push opened into
 * the plain fields, or null for a push the engine refuses: a sealed one that
 * does not open, or a plain activity push once a sealed one has opened.
 */
export async function openReceivedPush(taskData: unknown): Promise<unknown> {
  const outer = asObject(taskData);
  const data = asObject(outer?.data);
  const wire = sealedWire(data);
  if (wire !== null) {
    const opened = await openSealed(wire);
    return opened && { ...outer, data: opened };
  }
  for (const { obj } of unwrappings(data)) {
    if (!obj || !readFields(obj as WorkerPayload)) continue;
    return engine.openPush(undefined, JSON.stringify(obj)) === undefined ? null : taskData;
  }
  return taskData;
}
