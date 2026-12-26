import type { FfiWeekPlanStep } from 'veloqrs';

/** The most a workout body may hold when written, in bytes; the engine refuses past it. */
const STEPS_BODY_MAX_BYTES = 16 * 1024;
/** The most passes one repeat makes. */
export const MAX_REPEAT_COUNT = 99;
/** The longest a step's words may be, in characters. */
export const STEP_WORDS_LIMIT = 200;
/** The version of a steps body the engine reads and writes. */
const STEPS_BODY_VERSION = 1;
/** The longest run of steps a typed repeat is looked for in. */
const MAX_FOLD_PERIOD = 4;

export type StepKind = 'warmUp' | 'work' | 'recover' | 'coolDown' | 'open';
type StepLength =
  { by: 'time'; seconds: number } | { by: 'distance'; metres: number } | { by: 'press' };

export const STEP_KINDS: readonly StepKind[] = ['warmUp', 'work', 'recover', 'coolDown', 'open'];

export type TargetMetric = 'power' | 'heartRate' | 'pace';
export const TARGET_METRICS: readonly TargetMetric[] = ['power', 'heartRate', 'pace'];

/** The units a built target is written in: a percent of the athlete's own threshold. */
const TARGET_UNITS: Record<TargetMetric, string> = {
  power: '%ftp',
  heartRate: '%lthr',
  pace: '%pace',
};
/** The figures a percent target starts from, and the range it may be moved over. */
export const TARGET_DEFAULT: Record<TargetMetric, { from: number; to: number }> = {
  power: { from: 85, to: 95 },
  heartRate: { from: 85, to: 95 },
  pace: { from: 95, to: 105 },
};
export const TARGET_MIN = 10;
export const TARGET_MAX = 250;
export const CADENCE_DEFAULT = { from: 85, to: 95 } as const;
export const CADENCE_MIN = 20;
export const CADENCE_MAX = 250;

interface StepTarget {
  metric: TargetMetric;
  from: number;
  to: number;
}
interface StepCadence {
  from: number;
  to: number;
}

export interface BuilderStep {
  kind: StepKind;
  length: StepLength;
  words: string;
  /** At most one target a step; a ramp runs it from `from` to `to` over the step. */
  target?: StepTarget | undefined;
  ramp?: boolean | undefined;
  cadence?: StepCadence | undefined;
}

export type BuilderItem =
  ({ type: 'step' } & BuilderStep) | { type: 'repeat'; count: number; steps: BuilderStep[] };

/** A new step: five minutes of work, which the athlete then changes. */
export function newStep(kind: StepKind = 'work'): BuilderStep {
  return { kind, length: { by: 'time', seconds: 300 }, words: '' };
}

/** A new repeat of two passes over a work and a recovery. */
export function newRepeat(): BuilderItem {
  return { type: 'repeat', count: 2, steps: [newStep('work'), newStep('recover')] };
}

function stepOf(read: FfiWeekPlanStep): BuilderStep {
  const words = read.text.slice(0, STEP_WORDS_LIMIT);
  const lower = words.toLowerCase();
  const kind: StepKind = read.rest
    ? 'recover'
    : lower.includes('warm')
      ? 'warmUp'
      : lower.includes('cool')
        ? 'coolDown'
        : 'work';
  const length: StepLength =
    read.seconds != null
      ? { by: 'time', seconds: read.seconds }
      : read.metres != null
        ? { by: 'distance', metres: read.metres }
        : { by: 'press' };
  return { kind, length, words };
}

function sameStep(a: BuilderStep, b: BuilderStep): boolean {
  return (
    a.kind === b.kind &&
    a.words === b.words &&
    JSON.stringify(a.length) === JSON.stringify(b.length) &&
    JSON.stringify(a.target ?? null) === JSON.stringify(b.target ?? null) &&
    (a.ramp ?? false) === (b.ramp ?? false) &&
    JSON.stringify(a.cadence ?? null) === JSON.stringify(b.cadence ?? null)
  );
}

/**
 * Typed words the engine reads as steps, as the builder holds them: the same run of steps
 * written out `n` times becomes one repeat of `n`, so "4x8min hard, 2min easy" opens as a repeat
 * of 4 over two steps.
 */
export function itemsFromReadSteps(read: readonly FfiWeekPlanStep[]): BuilderItem[] {
  const steps = read.map(stepOf);
  const items: BuilderItem[] = [];
  let i = 0;
  while (i < steps.length) {
    let best = { period: 0, count: 1 };
    for (let period = 1; period <= MAX_FOLD_PERIOD; period += 1) {
      let count = 1;
      while (
        i + (count + 1) * period <= steps.length &&
        steps
          .slice(i, i + period)
          .every((step, k) => sameStep(step, steps[i + count * period + k] as BuilderStep))
      ) {
        count += 1;
      }
      if (count >= 2 && period * count > best.period * best.count) best = { period, count };
    }
    if (best.period > 0) {
      items.push({
        type: 'repeat',
        count: Math.min(best.count, MAX_REPEAT_COUNT),
        steps: steps.slice(i, i + best.period),
      });
      i += best.period * best.count;
    } else {
      items.push({ type: 'step', ...(steps[i] as BuilderStep) });
      i += 1;
    }
  }
  return items;
}

function bodyStep(step: BuilderStep) {
  return {
    kind: step.kind,
    length: step.length,
    ...(step.target
      ? {
          target: {
            metric: step.target.metric,
            units: TARGET_UNITS[step.target.metric],
            from: step.target.from,
            to: step.target.to,
          },
          ...(step.ramp ? { ramp: true } : {}),
        }
      : {}),
    ...(step.cadence ? { cadence: { from: step.cadence.from, to: step.cadence.to } } : {}),
    ...(step.words.trim() !== '' ? { words: step.words.trim() } : {}),
  };
}

/** The versioned JSON the engine's `Steps` command takes. */
export function stepsBody(items: readonly BuilderItem[]): string {
  return JSON.stringify({
    v: STEPS_BODY_VERSION,
    items: items.map((item) =>
      item.type === 'step'
        ? { type: 'step', ...bodyStep(item) }
        : { type: 'repeat', count: item.count, steps: item.steps.map(bodyStep) }
    ),
  });
}

function stepOfBody(raw: unknown): BuilderStep | null {
  if (typeof raw !== 'object' || raw == null) return null;
  const step = raw as {
    kind?: unknown;
    length?: unknown;
    words?: unknown;
    target?: { metric?: unknown; units?: unknown; from?: unknown; to?: unknown };
    ramp?: unknown;
    cadence?: { from?: unknown; to?: unknown };
  };
  if (!STEP_KINDS.includes(step.kind as StepKind)) return null;
  const length = step.length as StepLength | undefined;
  const lengthKnown =
    length != null &&
    ((length.by === 'time' && typeof length.seconds === 'number') ||
      (length.by === 'distance' && typeof length.metres === 'number') ||
      length.by === 'press');
  if (!lengthKnown) return null;
  const built: BuilderStep = {
    kind: step.kind as StepKind,
    length,
    words: typeof step.words === 'string' ? step.words.slice(0, STEP_WORDS_LIMIT) : '',
  };
  const t = step.target;
  if (t != null) {
    const metric = TARGET_METRICS.find((m) => m === t.metric);
    // A target in units this builder does not write is not ours to rewrite.
    if (!metric || t.units !== TARGET_UNITS[metric]) return null;
    if (typeof t.from !== 'number' || typeof t.to !== 'number') return null;
    built.target = { metric, from: t.from, to: t.to };
    if (step.ramp === true) built.ramp = true;
  }
  const c = step.cadence;
  if (c != null) {
    if (typeof c.from !== 'number' || typeof c.to !== 'number') return null;
    built.cadence = { from: c.from, to: c.to };
  }
  return built;
}

/**
 * A body as `stepsBody` writes it, back as the builder holds it. Null for a body of another
 * version or one this build cannot read, which is then left as it is.
 */
export function itemsFromBody(body: string): BuilderItem[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const read = parsed as { v?: unknown; items?: unknown };
  if (read?.v !== STEPS_BODY_VERSION || !Array.isArray(read.items)) return null;
  const items: BuilderItem[] = [];
  for (const raw of read.items as unknown[]) {
    const item = raw as { type?: unknown; count?: unknown; steps?: unknown };
    if (item?.type === 'repeat') {
      if (typeof item.count !== 'number' || !Array.isArray(item.steps)) return null;
      const steps = (item.steps as unknown[]).map(stepOfBody);
      if (steps.some((step) => step == null)) return null;
      items.push({ type: 'repeat', count: item.count, steps: steps as BuilderStep[] });
    } else {
      const step = stepOfBody(raw);
      if (!step) return null;
      items.push({ type: 'step', ...step });
    }
  }
  return items;
}

/** Whether the workout is past what the engine writes, so Done says so and keeps the form. */
export function overBudget(items: readonly BuilderItem[]): boolean {
  return new TextEncoder().encode(stepsBody(items)).length > STEPS_BODY_MAX_BYTES;
}

/** Whether the workout can be saved: a step at least, and no repeat left empty. */
export function canSaveSteps(items: readonly BuilderItem[]): boolean {
  return items.length > 0 && items.every((item) => item.type === 'step' || item.steps.length > 0);
}

/** Each step of the workout in order with its repeats written out, for the step bar. */
export function barSteps(items: readonly BuilderItem[]): BuilderStep[] {
  return items.flatMap((item) =>
    item.type === 'step' ? [item] : Array.from({ length: item.count }, () => item.steps).flat()
  );
}

/** The time of the workout when every step is timed, else null. */
export function totalSeconds(items: readonly BuilderItem[]): number | null {
  const steps = barSteps(items);
  if (steps.length === 0 || steps.some((s) => s.length.by !== 'time')) return null;
  return steps.reduce((sum, s) => sum + (s.length.by === 'time' ? s.length.seconds : 0), 0);
}
