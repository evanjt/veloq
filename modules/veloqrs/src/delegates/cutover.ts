/**
 * Detector cutover delegates.
 *
 * The cutover re-cuts a catalogue an older build produced: archive the
 * current catalogue, re-cut once, then show the user what changed. All calls are standalone UniFFI
 * exports rather than engine methods, so they read from the generated module.
 */

import {
  isCutoverHeld as ffiIsCutoverHeld,
  getCutoverDiff as ffiGetCutoverDiff,
  type FfiCatalogueCounts,
  FfiCutoverPhase,
} from '../generated/veloqrs';
import type { DelegateHost } from './host';

/** How a proposed catalogue compares with the live one. */
export type CutoverCounts = FfiCatalogueCounts;

/** The five detector values the flip resets to the validated configuration. */
export interface CutoverSettings {
  proximityThreshold: number;
  minSectionLength: number;
  maxSectionLength: number;
  minActivities: number;
  divergenceThreshold: number;
}

/** What the flip replaced beside what it wrote. Absent when nothing moved. */
export interface CutoverSettingsReset {
  previous: CutoverSettings;
  current: CutoverSettings;
}

/**
 * What the change card reads. Counts and the reset only: a section is a
 * reference activity and the indices of a pass over it, so a row per section
 * put both catalogues' geometry in a settings row for the life of the
 * install. An older payload still carries those rows and is read past, not
 * rejected.
 */
export interface CutoverDiff {
  token: string;
  /** Null while `countsOwed` is set: the cut is stored before its counts exist. */
  counts: CutoverCounts | null;
  /** The cut is stored and its counts wait for every track's elevation. */
  countsOwed: boolean;
  settingsReset: CutoverSettingsReset | null;
}

/**
 * Whether the cutover holds detection: still owed, or a run in flight. False
 * once it has run, and false for a user who reverted, so it is safe to check
 * on every launch. An engine that is not ready answers false, never true: a
 * cutover must never be started off a half-open engine.
 */
export function isCutoverHeld(host: DelegateHost): boolean {
  if (!host.ready) return false;
  try {
    return host.timed('isCutoverHeld', () => ffiIsCutoverHeld());
  } catch (e) {
    console.error('[Engine] isCutoverHeld threw:', e);
    return false;
  }
}

/**
 * How far a running cutover has got. `failed_after_apply` is a failure once
 * the new catalogue had landed: the sections were re-cut and only the summary
 * of the change is still owed.
 */
export type CutoverPhase =
  | 'idle'
  | 'draining'
  | 'archiving'
  | 'detecting'
  | 'diffing'
  | 'complete'
  | 'failed'
  | 'failed_after_apply';

export const CUTOVER_PHASE_NAMES: Record<FfiCutoverPhase, CutoverPhase> = {
  [FfiCutoverPhase.Idle]: 'idle',
  [FfiCutoverPhase.Draining]: 'draining',
  [FfiCutoverPhase.Archiving]: 'archiving',
  [FfiCutoverPhase.Detecting]: 'detecting',
  [FfiCutoverPhase.Diffing]: 'diffing',
  [FfiCutoverPhase.Complete]: 'complete',
  [FfiCutoverPhase.Failed]: 'failed',
  [FfiCutoverPhase.FailedAfterApply]: 'failed_after_apply',
};

/**
 * The stored diff, so the change card survives a restart.
 *
 * The engine parses the settings row it persisted and hands back a record: the
 * payload used to cross as a JSON string this side cast blind, so a field
 * renamed in Rust reached the card as `undefined`. What is left here
 * is `undefined` becoming `null`, which is the only difference between the
 * record and the shape the card reads.
 */
export function getCutoverDiff(host: DelegateHost): CutoverDiff | null {
  if (!host.ready) return null;
  const diff = host.timed('getCutoverDiff', () => ffiGetCutoverDiff());
  if (!diff) return null;
  return {
    token: diff.token,
    counts: diff.counts ?? null,
    countsOwed: !diff.counts,
    settingsReset: diff.settingsReset ?? null,
  };
}
