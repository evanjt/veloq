/**
 * Which plan entry a recording answers. Two facts stay apart: the entry the recording was
 * started from (`pairedEventId` for a received event, `lineId` for an own line, both kept on
 * the recording store) and the entry it answers, which the athlete may change in the review.
 */
import { FfiPlanOwner, type FfiPlannedEvent } from 'veloqrs';

/** A choice made in the review: an entry of one plan, or none. Plain data, kept in the backup. */
export type PlanAnswer =
  | { kind: 'entry'; owner: 'athlete' | 'source'; key: string }
  | { kind: 'none' };

/** What the save writes to the engine for the activity. */
export type PlanWrite =
  | { kind: 'assign'; owner: 'athlete' | 'source'; key: string; origin: 'recording' | 'athlete' }
  | { kind: 'part' };

/** The entry the recording was started from, or null for a recording started from none. */
export function startedFrom(
  pairedEventId: number | null | undefined,
  lineId: string | null | undefined
): PlanAnswer | null {
  if (lineId) return { kind: 'entry', owner: 'athlete', key: lineId };
  if (pairedEventId != null) return { kind: 'entry', owner: 'source', key: String(pairedEventId) };
  return null;
}

function sameEntry(a: PlanAnswer | null, b: PlanAnswer | null): boolean {
  if (a?.kind !== 'entry' || b?.kind !== 'entry') return false;
  return a.owner === b.owner && a.key === b.key;
}

/** The answer the review stands on: the athlete's choice, else the entry it started from. */
export function standingAnswer(
  chosen: PlanAnswer | null | undefined,
  started: PlanAnswer | null
): PlanAnswer | null {
  return chosen ?? started;
}

/**
 * The event number the upload carries: only the received event the recording was started from,
 * and only while it is still the entry answered. Any other choice, or none, sends no number.
 */
export function sentEventId(
  chosen: PlanAnswer | null | undefined,
  pairedEventId: number | null | undefined,
  lineId: string | null | undefined
): number | undefined {
  if (pairedEventId == null) return undefined;
  const answer = standingAnswer(chosen, startedFrom(pairedEventId, lineId));
  return sameEntry(answer, { kind: 'entry', owner: 'source', key: String(pairedEventId) })
    ? pairedEventId
    : undefined;
}

/**
 * What to write for the saved activity. The origin is `recording` for the entry it started from
 * and `athlete` for any other. None after starting from an entry parts the activity, so the
 * source's pairing cannot bring it back. None from nothing writes nothing.
 */
export function planWrite(
  chosen: PlanAnswer | null | undefined,
  started: PlanAnswer | null
): PlanWrite | null {
  const answer = standingAnswer(chosen, started);
  if (answer === null) return null;
  if (answer.kind === 'none') return started ? { kind: 'part' } : null;
  return {
    kind: 'assign',
    owner: answer.owner,
    key: answer.key,
    origin: sameEntry(answer, started) ? 'recording' : 'athlete',
  };
}

/** The answer an open entry of the week stands for. */
export function answerForEntry(entry: Pick<FfiPlannedEvent, 'owner' | 'key'>): PlanAnswer {
  return {
    kind: 'entry',
    owner: entry.owner === FfiPlanOwner.Source ? 'source' : 'athlete',
    key: entry.key,
  };
}

/** Whether two answers name the same thing, for marking the one a sheet is on. */
export function sameAnswer(a: PlanAnswer | null, b: PlanAnswer | null): boolean {
  if (a?.kind === 'none' && b?.kind === 'none') return true;
  return sameEntry(a, b);
}

/** Reads a stored answer back, dropping anything malformed. */
export function readPlanAnswer(value: unknown): PlanAnswer | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (v.kind === 'none') return { kind: 'none' };
  if (
    v.kind === 'entry' &&
    (v.owner === 'athlete' || v.owner === 'source') &&
    typeof v.key === 'string' &&
    v.key !== ''
  )
    return { kind: 'entry', owner: v.owner, key: v.key };
  return undefined;
}
