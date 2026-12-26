import {
  FfiAbsoluteUnits,
  FfiPlanLineKind,
  FfiTargetMetric,
  type FfiPlanLine,
  type FfiPlanStep,
  type FfiPlannedEvent,
  type FfiStepBlock,
  type FfiStepTarget,
} from 'veloqrs';
import { formatDurationHuman } from '@/shared/format/format';

/**
 * A step's target as the plan supplied it, a single value being a range of
 * one. `absolute` is there only when the plan carries a positive threshold to
 * convert a relative target by. This is the shape a recording freezes, so a
 * backup written by an earlier build reads back.
 */
export interface StepTarget {
  metric: 'power' | 'hr' | 'pace';
  low: number;
  high: number;
  units: string;
  absolute?: { low: number; high: number; units: 'W' | 'bpm' };
}

export interface PlanLine {
  kind: 'work' | 'rest';
  text: string;
  durationSeconds: number | null;
  /** A prescribed distance. Any duration beside it is an estimate, not a countdown. */
  distanceMetres?: number;
  targets?: StepTarget[];
  /** A ramp's targets run from `low` at the start of the step to `high` at its end. */
  ramp?: boolean;
}

/** When one step of the plan began and ended, on the clock the follow runs on. */
interface StepMark {
  index: number;
  startedAt: number;
  endedAt: number;
}

/**
 * Progress through the plan. Every time is a reading of the clock the caller
 * follows on: the wall clock for a strength session, the recording's moving
 * clock for a ride or run, so a pause never counts. A distance is the recorded
 * distance, null where there is none to read. `log` holds every step that has
 * ended, in order, so the saved activity can say where each one was.
 */
export interface FollowState {
  lines: readonly PlanLine[];
  index: number;
  startedAt: number;
  lineStartedAt: number;
  lineStartDistance: number | null;
  finishedAt: number | null;
  log: readonly StepMark[];
}

const METRICS: Record<FfiTargetMetric, StepTarget['metric']> = {
  [FfiTargetMetric.Power]: 'power',
  [FfiTargetMetric.HeartRate]: 'hr',
  [FfiTargetMetric.Pace]: 'pace',
};

const FFI_METRICS: Record<StepTarget['metric'], FfiTargetMetric> = {
  power: FfiTargetMetric.Power,
  hr: FfiTargetMetric.HeartRate,
  pace: FfiTargetMetric.Pace,
};

/** A followed step's target in the shape the engine keeps it. */
export function ffiStepTarget(t: StepTarget): FfiStepTarget {
  return {
    metric: FFI_METRICS[t.metric],
    low: t.low,
    high: t.high,
    units: t.units,
    ...(t.absolute
      ? {
          absolute: {
            low: t.absolute.low,
            high: t.absolute.high,
            units: t.absolute.units === 'W' ? FfiAbsoluteUnits.Watts : FfiAbsoluteUnits.Bpm,
          },
        }
      : {}),
  };
}

function stepTarget(t: FfiStepTarget): StepTarget {
  const out: StepTarget = { metric: METRICS[t.metric], low: t.low, high: t.high, units: t.units };
  if (t.absolute) {
    out.absolute = {
      low: t.absolute.low,
      high: t.absolute.high,
      units: t.absolute.units === FfiAbsoluteUnits.Watts ? 'W' : 'bpm',
    };
  }
  return out;
}

/** An engine plan line in the shape a recording follows and freezes. Only a rest is recovery. */
export function planLine(line: FfiPlanLine): PlanLine {
  return {
    kind: line.kind === FfiPlanLineKind.Rest ? 'rest' : 'work',
    text: line.text,
    durationSeconds: line.durationSeconds ?? null,
    ...(line.distanceMetres != null ? { distanceMetres: line.distanceMetres } : {}),
    ...(line.targets.length ? { targets: line.targets.map(stepTarget) } : {}),
    ...(line.ramp ? { ramp: true } : {}),
  };
}

function targetRange(low: number, high: number): string {
  return low === high ? `${low}` : `${low}–${high}`;
}

const RELATIVE_UNITS: Record<string, string> = {
  '%ftp': '% FTP',
  '%lthr': '% LTHR',
  '%hr': '% max HR',
  '%pace': '% pace',
};

const METRIC_NAMES: Record<StepTarget['metric'], string> = {
  power: 'power',
  hr: 'HR',
  pace: 'pace',
};

/** A target in the units the plan supplied, with its conversion where there is one. */
export function formatTarget(t: StepTarget): string {
  const range = targetRange(t.low, t.high);
  const units = t.units.toLowerCase();
  let text: string;
  if (RELATIVE_UNITS[units]) text = `${range}${RELATIVE_UNITS[units]}`;
  else if (units.endsWith('_zone')) text = `Z${range} ${METRIC_NAMES[t.metric]}`;
  else if (units === 'w' || units === 'watts') text = `${range} W`;
  else if (units === 'bpm') text = `${range} bpm`;
  else if (units) text = `${range} ${t.units}`;
  else text = `${range} ${METRIC_NAMES[t.metric]}`;
  if (!t.absolute) return text;
  return `${text} (${targetRange(t.absolute.low, t.absolute.high)} ${t.absolute.units})`;
}

/** A target the engine kept, in the units the plan supplied it in. */
export function formatFfiTarget(t: FfiStepTarget): string {
  return formatTarget(stepTarget(t));
}

/** A plan line's duration as the screen shows it, in the locale's units. */
export function formatLineDuration(seconds: number): string {
  return formatDurationHuman(seconds);
}

/**
 * A plan line as the engine takes it: its text, and its step's length beside the text. The length
 * is not written into the text, since the engine reads the text alone and owns what the length
 * means for each line.
 */
export function toPlanStep(line: PlanLine): FfiPlanStep {
  return {
    text: line.text,
    ...(line.durationSeconds != null ? { seconds: line.durationSeconds } : {}),
  };
}

export function startFollow(
  lines: readonly PlanLine[],
  now: number,
  distance: number | null = null
): FollowState {
  return {
    lines,
    index: 0,
    startedAt: now,
    lineStartedAt: now,
    lineStartDistance: distance,
    finishedAt: lines.length === 0 ? now : null,
    log: [],
  };
}

function next(state: FollowState, at: number, distance: number | null): FollowState {
  const log = [
    ...state.log,
    {
      index: state.index,
      startedAt: state.lineStartedAt,
      endedAt: Math.max(state.lineStartedAt, at),
    },
  ];
  if (state.index + 1 >= state.lines.length) return { ...state, finishedAt: at, log };
  return { ...state, index: state.index + 1, lineStartedAt: at, lineStartDistance: distance, log };
}

/** One step of the plan with its times on the follow clock, null where it never began or ended. */
export interface StepSpan {
  line: PlanLine;
  startedAt: number | null;
  endedAt: number | null;
}

/**
 * Every step of the plan in order with the times the log holds. The step under way has its start
 * and no end, since the recording's own end closes it, and a step never reached has neither.
 */
export function stepSpans(state: FollowState): StepSpan[] {
  return state.lines.map((line, index) => {
    const mark = state.log.find((m) => m.index === index);
    if (mark) return { line, startedAt: mark.startedAt, endedAt: mark.endedAt };
    if (state.finishedAt == null && index === state.index) {
      return { line, startedAt: state.lineStartedAt, endedAt: null };
    }
    return { line, startedAt: null, endedAt: null };
  });
}

/** The athlete ticked the current line off. */
export function advance(
  state: FollowState,
  now: number,
  distance: number | null = null
): FollowState {
  if (state.finishedAt != null) return state;
  return next(state, now, distance);
}

/**
 * Advances every line whose prescription has been met. A distance line ends
 * on the distance covered since it began, whatever its estimated duration, and
 * never without a distance to read. A timed line ends at its own boundary
 * rather than at `now`, so a screen that slept through several lines lands on
 * the right one and a finished session keeps its true length. A line with
 * neither waits for the athlete.
 */
export function syncFollow(
  state: FollowState,
  now: number,
  distance: number | null = null
): FollowState {
  let s = state;
  while (s.finishedAt == null) {
    const line = s.lines[s.index];
    if (!line) break;
    if (line.distanceMetres != null) {
      if (distance == null) break;
      if (s.lineStartDistance == null) {
        s = { ...s, lineStartDistance: distance };
        continue;
      }
      const end = s.lineStartDistance + line.distanceMetres;
      if (distance < end) break;
      s = next(s, now, end);
      continue;
    }
    const secs = line.durationSeconds;
    if (secs == null) break;
    const end = s.lineStartedAt + secs * 1000;
    if (now < end) break;
    s = next(s, end, distance);
  }
  return s;
}

/** Whole seconds left on the current timed line, null on any other. */
export function remainingSeconds(state: FollowState, now: number): number | null {
  if (state.finishedAt != null) return null;
  const line = state.lines[state.index];
  if (line?.durationSeconds == null || line.distanceMetres != null) return null;
  const left = Math.ceil((state.lineStartedAt + line.durationSeconds * 1000 - now) / 1000);
  // A reading taken a moment before the line began never shows more than the line.
  return Math.min(line.durationSeconds, Math.max(0, left));
}

/** Metres left on the current distance line, null on any other or with no distance to read. */
export function remainingMetres(state: FollowState, distance: number | null): number | null {
  if (state.finishedAt != null || distance == null) return null;
  const metres = state.lines[state.index]?.distanceMetres;
  if (metres == null) return null;
  const from = state.lineStartDistance ?? distance;
  return Math.max(0, from + metres - distance);
}

/**
 * How far through the current step the recording is, 0 to 1, read as the step is
 * prescribed: by distance where it has one, else by the moving clock. Null when there is
 * nothing to read, so a step set by neither waits.
 */
function progressThrough(
  state: FollowState,
  line: PlanLine,
  now: number,
  distance: number | null
): number | null {
  let fraction: number | null = null;
  if (line.distanceMetres != null) {
    if (distance != null && state.lineStartDistance != null) {
      fraction = (distance - state.lineStartDistance) / line.distanceMetres;
    }
  } else if (line.durationSeconds != null) {
    fraction = (now - state.lineStartedAt) / (line.durationSeconds * 1000);
  }
  return fraction == null ? null : Math.min(1, Math.max(0, fraction));
}

/** A ramp's target at `fraction` of the way from its start to its end, held at one value. */
function targetAt(target: StepTarget, fraction: number): StepTarget {
  const value = Math.round(target.low + (target.high - target.low) * fraction);
  const out: StepTarget = { ...target, low: value, high: value };
  if (target.absolute) {
    const { low, high } = target.absolute;
    const absolute = Math.round(low + (high - low) * fraction);
    out.absolute = { ...target.absolute, low: absolute, high: absolute };
  }
  return out;
}

/**
 * The targets the athlete holds now. A ramp reads the target it has reached, so the
 * athlete sees what to hold at this point. A range, or a ramp with no progress to read,
 * reads as the plan wrote it. `now` is on the same clock as the state.
 */
export function targetsNow(
  state: FollowState,
  now: number,
  distance: number | null = null
): StepTarget[] {
  const line = state.lines[state.index];
  if (!line?.targets) return [];
  if (!line.ramp || state.finishedAt != null) return [...line.targets];
  const fraction = progressThrough(state, line, now, distance);
  if (fraction == null) return [...line.targets];
  return line.targets.map((target) => targetAt(target, fraction));
}

/** The lines of a planned workout, null when the event has nothing to follow. */
export function followablePlan(
  events: readonly FfiPlannedEvent[],
  eventId: number
): { name: string; lines: PlanLine[]; bar: FfiStepBlock[] } | null {
  const event = events.find((e) => e.id === eventId);
  if (!event || event.lines.length === 0) return null;
  return { name: event.name, lines: event.lines.map(planLine), bar: event.bar };
}

/** The plan a recording follows, frozen when it starts, and the progress through it. */
export interface WorkoutFollow {
  name: string;
  /** The engine's step bar for the plan, frozen with the lines; empty when none was stored. */
  bar: readonly FfiStepBlock[];
  follow: FollowState;
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isTarget(value: unknown): value is StepTarget {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  if (t.metric !== 'power' && t.metric !== 'hr' && t.metric !== 'pace') return false;
  if (finite(t.low) == null || finite(t.high) == null || typeof t.units !== 'string') return false;
  if (t.absolute === undefined) return true;
  const a = t.absolute as Record<string, unknown> | null;
  return (
    !!a && finite(a.low) != null && finite(a.high) != null && (a.units === 'W' || a.units === 'bpm')
  );
}

function isBlock(value: unknown): value is FfiStepBlock {
  if (!value || typeof value !== 'object') return false;
  const b = value as Record<string, unknown>;
  return (
    finite(b.seconds) != null &&
    typeof b.rest === 'boolean' &&
    (b.zone == null || finite(b.zone) != null)
  );
}

function isMark(value: unknown, lines: number): value is StepMark {
  if (!value || typeof value !== 'object') return false;
  const m = value as Record<string, unknown>;
  return (
    typeof m.index === 'number' &&
    Number.isInteger(m.index) &&
    m.index >= 0 &&
    m.index < lines &&
    finite(m.startedAt) != null &&
    finite(m.endedAt) != null
  );
}

function isLine(value: unknown): value is PlanLine {
  if (!value || typeof value !== 'object') return false;
  const l = value as Record<string, unknown>;
  if (l.kind !== 'work' && l.kind !== 'rest') return false;
  if (typeof l.text !== 'string') return false;
  if (l.durationSeconds !== null && positive(l.durationSeconds) == null) return false;
  if (l.distanceMetres !== undefined && positive(l.distanceMetres) == null) return false;
  if (l.targets !== undefined && !(Array.isArray(l.targets) && l.targets.every(isTarget))) {
    return false;
  }
  return true;
}

/**
 * A followed plan read back from storage, or null when it is absent or does
 * not hold together. Losing the guidance never loses the recording.
 */
export function readWorkoutFollow(value: unknown): WorkoutFollow | null {
  if (!value || typeof value !== 'object') return null;
  const w = value as Record<string, unknown>;
  const f = w.follow as Record<string, unknown> | null | undefined;
  if (typeof w.name !== 'string' || !f || typeof f !== 'object') return null;
  if (!Array.isArray(f.lines) || f.lines.length === 0 || !f.lines.every(isLine)) return null;
  const { index } = f;
  if (typeof index !== 'number' || !Number.isInteger(index)) return null;
  if (index < 0 || index >= f.lines.length) return null;
  if (finite(f.startedAt) == null || finite(f.lineStartedAt) == null) return null;
  if (f.lineStartDistance !== null && finite(f.lineStartDistance) == null) return null;
  if (f.finishedAt !== null && finite(f.finishedAt) == null) return null;
  const bar = Array.isArray(w.bar) && w.bar.every(isBlock) ? (w.bar as FfiStepBlock[]) : [];
  // A backup from before the log, or one whose log does not read, follows on with none.
  const count = f.lines.length;
  const log =
    Array.isArray(f.log) && f.log.every((m) => isMark(m, count)) ? (f.log as StepMark[]) : [];
  return {
    name: w.name,
    bar,
    follow: {
      lines: f.lines,
      index,
      startedAt: f.startedAt as number,
      lineStartedAt: f.lineStartedAt as number,
      lineStartDistance: f.lineStartDistance as number | null,
      finishedAt: f.finishedAt as number | null,
      log,
    },
  };
}
