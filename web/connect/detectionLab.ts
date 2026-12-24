// The detection lab: section and grouping settings tried on the phone's preview before any of them
// is kept. Pure, so a test drives it without a browser or a phone.
//
// The address holds the lab: the mode, the riding area and each value under trial that differs
// from the one the phone holds. A section run is one slot on the phone, shared with the phone's
// own preview screen, so a release while a run is in flight cancels it and starts another; every
// answer names the run it belongs to, and one about a superseded run changes nothing. The before
// and after catalogues and their pairing are the engine's payload: nothing here compares them.

import type { Methods } from './schema';
import {
  DETECTION_FIELDS,
  parseDetectionValue,
  type DetectionSettings,
  type SectionConfig,
  type Strictness,
  type Write,
} from './detectionSettings';
import { queryValue, withQuery, type Route } from './router';

/** The lab's address. */
const LAB_SCREEN = 'detection';

export type LabMode = 'sections' | 'grouping';

/** The values a preview is run with, in the records the two writes take. */
export type Trial = { sectionConfig: SectionConfig; strictness: Strictness };

export type PreviewSection = Methods['detection.previewCurrent']['result']['sections'] extends
  (infer S)[] | null
  ? S
  : never;
export type PreviewPayload = NonNullable<Methods['detection.previewTake']['result']['payload']>;
export type PreviewProgress = Methods['detection.previewProgress']['result'];
export type StartAsk = Methods['detection.previewStart']['params'];
export type PreviewHold = Methods['detection.previewStart']['result']['hold'];

/** The methods the lab asks: a phone that lists none of them is offered no way in. */
const LAB_METHODS = [
  'detection.previewAreas',
  'detection.previewCurrent',
  'detection.previewStart',
  'detection.previewProgress',
  'detection.previewTake',
  'detection.previewCancel',
  'detection.groupingPreview',
] as const;

/** Whether the phone lists every method the lab asks. */
export function labListed(lists: (method: string) => boolean): boolean {
  return LAB_METHODS.every((method) => lists(method));
}

/** The lab's mode from the address: sections unless it names grouping. */
export function labMode(route: Route): LabMode {
  return queryValue(route, 'mode') === 'grouping' ? 'grouping' : 'sections';
}

/** The riding area the address names by its key, or null for the first ranked one. */
export function labArea(route: Route): string | null {
  return queryValue(route, 'area');
}

/** The address of the lab in a mode. */
export function labHref(mode: LabMode = 'sections'): string {
  return mode === 'grouping' ? `#/${LAB_SCREEN}?mode=grouping` : `#/${LAB_SCREEN}`;
}

/**
 * The values under trial: each one the address gives, read as the settings pane reads a typed
 * value, else the one the phone holds. A value the engine would refuse is the held one.
 */
export function trialOf(route: Route, saved: DetectionSettings): Trial {
  const sectionConfig = { ...saved.sectionConfig };
  const strictness = { ...saved.strictness };
  for (const field of DETECTION_FIELDS) {
    const raw = queryValue(route, field.key);
    if (raw === null) continue;
    const parsed = parseDetectionValue(field, raw);
    if (!parsed.ok) continue;
    if (field.group === 'strictness') strictness[field.key as keyof Strictness] = parsed.value;
    else sectionConfig[field.key as keyof SectionConfig] = parsed.value;
  }
  return { sectionConfig, strictness };
}

/** The address with one value under trial; a value equal to the held one leaves the address. */
export function withTrialValue(
  route: Route,
  saved: DetectionSettings,
  key: (typeof DETECTION_FIELDS)[number]['key'],
  value: number
): Route {
  const field = DETECTION_FIELDS.find((candidate) => candidate.key === key);
  const held = field?.read(saved);
  return withQuery(route, { [key]: held === value ? null : String(value) });
}

/** The address with no value under trial: what Discard leaves. */
export function withoutTrial(route: Route): Route {
  return withQuery(
    route,
    Object.fromEntries(DETECTION_FIELDS.map((field) => [field.key, null] as const))
  );
}

const sameRecord = <T extends object>(a: T, b: T) =>
  (Object.keys(a) as (keyof T)[]).every((key) => a[key] === b[key]);

/** Whether a value under trial differs from the one the phone holds. */
export function differs(saved: DetectionSettings, trial: Trial): boolean {
  return keepWrites(saved, trial).length > 0;
}

/**
 * What Keep sends: the strictness write when a grouping value differs, then the section config
 * write when a section value does, each with the whole record under trial. None when nothing
 * differs, which is also what Discard sends.
 */
export function keepWrites(saved: DetectionSettings, trial: Trial): Write[] {
  const writes: Write[] = [];
  if (!sameRecord(saved.strictness, trial.strictness)) {
    writes.push({ ok: true, method: 'detection.setStrictness', params: trial.strictness });
  }
  if (!sameRecord(saved.sectionConfig, trial.sectionConfig)) {
    writes.push({ ok: true, method: 'detection.setSectionConfig', params: trial.sectionConfig });
  }
  return writes;
}

/** What the map shows: the live catalogue of the area, or the last finished preview. */
export type Drawn =
  { kind: 'current'; sections: PreviewSection[] } | { kind: 'preview'; payload: PreviewPayload };

/** What the lab says beside the map. A refusal carries the start's own word. */
export type LabNotice =
  | { kind: 'refused'; outcome: string; retryAtMs: number | null; hold: PreviewHold }
  | { kind: 'runFailed' };

export type RunState = {
  /** The run the last release started; answers about an earlier one are dropped. */
  generation: number;
  /** A run was asked for and has not ended. */
  inFlight: boolean;
  /** Where the run in flight stands, once the phone has said. */
  progress: { phase: string; percent: number; completed: number; total: number } | null;
  drawn: Drawn | null;
  notice: LabNotice | null;
};

export const INITIAL_RUN: RunState = {
  generation: 0,
  inFlight: false,
  progress: null,
  drawn: null,
  notice: null,
};

/** What the page asks the phone for, as the step decides. */
export type LabEffect =
  | { ask: 'cancel' }
  | { ask: 'start'; generation: number; params: StartAsk }
  | { ask: 'progress'; generation: number }
  | { ask: 'take'; generation: number };

export type LabEvent =
  /** The live catalogue of the area; null when no activity covers it. */
  | { type: 'current'; sections: PreviewSection[] | null }
  /** A slider released or a number committed: run the preview with these values. */
  | ({ type: 'release' } & StartAsk)
  | {
      type: 'started';
      generation: number;
      outcome: string;
      retryAtMs: number | null;
      hold: PreviewHold;
    }
  | { type: 'progress'; generation: number; progress: PreviewProgress }
  | { type: 'taken'; generation: number; payload: PreviewPayload | null }
  /** An ask about the run failed on the link, or the phone no longer knows the run. */
  | { type: 'lost'; generation: number }
  /** Another riding area was chosen. */
  | { type: 'area' };

type Step = { state: RunState; effects: LabEffect[] };

const ended = (state: RunState, change: Partial<RunState>): Step => ({
  state: { ...state, inFlight: false, progress: null, ...change },
  effects: [],
});

/** The lab's next state for an event, and what to ask the phone. */
export function labStep(state: RunState, event: LabEvent): Step {
  switch (event.type) {
    case 'current':
      if (event.sections === null) {
        return {
          state: {
            ...state,
            drawn: null,
            notice: { kind: 'refused', outcome: 'notOwed', retryAtMs: null, hold: null },
          },
          effects: [],
        };
      }
      // A finished preview stays drawn over a later read of the live catalogue.
      if (state.drawn?.kind === 'preview') return { state, effects: [] };
      return {
        state: { ...state, drawn: { kind: 'current', sections: event.sections } },
        effects: [],
      };
    case 'release': {
      const generation = state.generation + 1;
      const params: StartAsk = { lat: event.lat, lng: event.lng, config: event.config };
      return {
        state: { ...state, generation, inFlight: true, progress: null, notice: null },
        effects: [
          ...(state.inFlight ? [{ ask: 'cancel' } as const] : []),
          { ask: 'start', generation, params },
        ],
      };
    }
    case 'area':
      return {
        state: { ...INITIAL_RUN, generation: state.generation + 1 },
        effects: state.inFlight ? [{ ask: 'cancel' }] : [],
      };
    default:
      break;
  }
  if (event.generation !== state.generation || !state.inFlight) return { state, effects: [] };
  switch (event.type) {
    case 'started':
      if (event.outcome === 'started') {
        return { state, effects: [{ ask: 'progress', generation: state.generation }] };
      }
      return ended(state, {
        notice: {
          kind: 'refused',
          outcome: event.outcome,
          retryAtMs: event.retryAtMs,
          hold: event.hold,
        },
      });
    case 'progress':
      switch (event.progress.state) {
        case 'running':
          return {
            state: {
              ...state,
              progress: {
                phase: event.progress.phase,
                percent: event.progress.percent,
                completed: event.progress.completed,
                total: event.progress.total,
              },
            },
            effects: [{ ask: 'progress', generation: state.generation }],
          };
        case 'complete':
          return { state, effects: [{ ask: 'take', generation: state.generation }] };
        case 'cancelled':
          return ended(state, {});
        default:
          return ended(state, { notice: { kind: 'runFailed' } });
      }
    case 'taken':
      return event.payload
        ? ended(state, { drawn: { kind: 'preview', payload: event.payload } })
        : ended(state, { notice: { kind: 'runFailed' } });
    default:
      // The run was lost on the link, or the phone no longer knows it.
      return ended(state, { notice: { kind: 'runFailed' } });
  }
}

/**
 * Whether the section run the lab drew ran with the config under trial. The finished payload
 * carries the config its run used, so it is the one owner of what was previewed. Nothing counts
 * while a run is in flight: the drawn payload then belongs to the run before it.
 */
export function sectionsDrawn(state: RunState, trial: Trial): boolean {
  return (
    state.drawn?.kind === 'preview' &&
    !state.inFlight &&
    sameRecord(state.drawn.payload.config, trial.sectionConfig)
  );
}

/** Which previews the view has drawn for the values under trial. */
export type Previewed = { sections: boolean; grouping: boolean };

/**
 * Whether Keep may save what the view has drawn. Every write Keep sends must have been previewed
 * in this view: a section config write needs the section run, and a strictness write needs its
 * own grouping, which only the grouping mode draws.
 */
export function keepPreviewed(writes: readonly Write[], previewed: Previewed): boolean {
  return writes.every((write) =>
    write.method === 'detection.setStrictness' ? previewed.grouping : previewed.sections
  );
}

/** Degrees per whole unit of a packed line. */
const PACKED_LINE_SCALE = 1e5;

/**
 * A packed line as `[lng, lat]` pairs: the point count, 1 when an elevation follows each point or
 * 0, then each point's difference from the one before, the first from zero. An array that is not
 * one is no line.
 */
export function unpackLine(packed: readonly number[]): [number, number][] {
  const [count, flag] = packed;
  if (count === undefined || flag === undefined || (flag !== 0 && flag !== 1)) return [];
  const width = flag === 1 ? 3 : 2;
  if (packed.length !== 2 + count * width) return [];
  const points: [number, number][] = [];
  let lat = 0;
  let lng = 0;
  for (let at = 2; at < packed.length; at += width) {
    lat += packed[at] ?? 0;
    lng += packed[at + 1] ?? 0;
    points.push([lng / PACKED_LINE_SCALE, lat / PACKED_LINE_SCALE]);
  }
  return points;
}
