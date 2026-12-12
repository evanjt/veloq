/**
 * Scenario: the detection lab on the connect page tries section and grouping settings on the
 * phone's preview before any of them is kept.
 *
 * Expected behaviour: a slider released while a run is in flight cancels that run once and starts
 * one with the values under trial; answers about a superseded run change nothing; a refused start
 * leaves the last drawn result in place and names the refusal; Discard writes nothing and Keep
 * writes only the records that differ from what the phone holds, each with the trial values.
 */

import {
  INITIAL_RUN,
  differs,
  keepWrites,
  labArea,
  labMode,
  labStep,
  trialOf,
  unpackLine,
  withTrialValue,
  withoutTrial,
  type LabEffect,
  type RunState,
} from '../../../web/connect/detectionLab';
import type { DetectionSettings } from '../../../web/connect/detectionSettings';
import type { Route } from '../../../web/connect/router';

const SAVED: DetectionSettings = {
  enabled: true,
  strictness: { minMatchPct: 55, endpointThreshold: 250 },
  sectionConfig: {
    proximityThreshold: 150,
    minSectionLength: 200,
    maxSectionLength: 5_000,
    minActivities: 3,
    divergenceThreshold: 0.3,
  },
};

const AT = { lat: 46.2, lng: 7.35 };
const TRIAL = { ...SAVED.sectionConfig, minActivities: 2 };

const LIVE = [
  {
    id: 'section-a',
    liveId: null,
    status: 'unchanged',
    name: 'Orchard climb',
    packedLine: [2, 0, 4_620_000, 735_000, 100, 100],
    visits: 6,
    distanceM: 1_200,
    elevationGainM: 80,
    avgGradePercent: 6.5,
    pinned: false,
  },
];

const PAYLOAD = {
  pool: { activities: 12, empty: 0, unreadable: 0 },
  elapsedMs: 420,
  config: TRIAL,
  counts: { current: 1, proposed: 2, unchanged: 1, changed: 0, new: 1, gone: 0 },
  sections: [...LIVE, { ...LIVE[0]!, id: 'preview-b', status: 'new', name: null }],
};

const asks = (effects: readonly LabEffect[]) => effects.map((effect) => effect.ask);

/** The state after the live catalogue is drawn and a run with `config` has started. */
function running(config = TRIAL): RunState {
  let state = labStep(INITIAL_RUN, { type: 'current', sections: LIVE }).state;
  const released = labStep(state, { type: 'release', ...AT, config });
  state = released.state;
  return labStep(state, {
    type: 'started',
    generation: state.generation,
    outcome: 'started',
    retryAtMs: null,
    hold: null,
  }).state;
}

describe('the detection lab run', () => {
  it('starts a run on a release when none is in flight, with the values under trial', () => {
    const drawn = labStep(INITIAL_RUN, { type: 'current', sections: LIVE }).state;
    const { state, effects } = labStep(drawn, { type: 'release', ...AT, config: TRIAL });
    expect(effects).toEqual([
      { ask: 'start', generation: state.generation, params: { ...AT, config: TRIAL } },
    ]);
    expect(state.inFlight).toBe(true);
  });

  it('cancels the run in flight once and starts one, on a release while it runs', () => {
    const before = running();
    const next = { ...TRIAL, minActivities: 4 };
    const { state, effects } = labStep(before, { type: 'release', ...AT, config: next });
    expect(asks(effects)).toEqual(['cancel', 'start']);
    expect(effects[1]).toEqual({
      ask: 'start',
      generation: state.generation,
      params: { ...AT, config: next },
    });
    expect(state.generation).toBe(before.generation + 1);
  });

  it('polls a started run, takes it once complete and draws its payload', () => {
    let state = running();
    const polled = labStep(state, {
      type: 'progress',
      generation: state.generation,
      progress: { state: 'running', phase: 'detecting', completed: 3, total: 12, percent: 25 },
    });
    expect(asks(polled.effects)).toEqual(['progress']);
    expect(polled.state.progress).toEqual({
      phase: 'detecting',
      percent: 25,
      completed: 3,
      total: 12,
    });
    state = polled.state;
    const complete = labStep(state, {
      type: 'progress',
      generation: state.generation,
      progress: { state: 'complete', phase: 'complete', completed: 12, total: 12, percent: 100 },
    });
    expect(asks(complete.effects)).toEqual(['take']);
    const taken = labStep(complete.state, {
      type: 'taken',
      generation: state.generation,
      payload: PAYLOAD,
    });
    expect(taken.effects).toEqual([]);
    expect(taken.state.inFlight).toBe(false);
    expect(taken.state.drawn).toEqual({ kind: 'preview', payload: PAYLOAD });
  });

  it('ignores every answer about a run a later release superseded', () => {
    const first = running();
    const superseded = first.generation;
    const { state } = labStep(first, { type: 'release', ...AT, config: SAVED.sectionConfig });
    for (const event of [
      {
        type: 'progress' as const,
        generation: superseded,
        progress: { state: 'cancelled', phase: '', completed: 0, total: 0, percent: 0 },
      },
      { type: 'taken' as const, generation: superseded, payload: PAYLOAD },
      {
        type: 'started' as const,
        generation: superseded,
        outcome: 'busy',
        retryAtMs: null,
        hold: null,
      },
      { type: 'lost' as const, generation: superseded },
    ]) {
      const step = labStep(state, event);
      expect(step.state).toBe(state);
      expect(step.effects).toEqual([]);
    }
  });

  it('keeps the last drawn result and names the refusal when the phone is busy', () => {
    let state = running();
    state = labStep(state, {
      type: 'progress',
      generation: state.generation,
      progress: { state: 'complete', phase: 'complete', completed: 1, total: 1, percent: 100 },
    }).state;
    state = labStep(state, { type: 'taken', generation: state.generation, payload: PAYLOAD }).state;
    const released = labStep(state, { type: 'release', ...AT, config: SAVED.sectionConfig });
    const busy = labStep(released.state, {
      type: 'started',
      generation: released.state.generation,
      outcome: 'busy',
      retryAtMs: null,
      hold: null,
    });
    expect(busy.effects).toEqual([]);
    expect(busy.state.inFlight).toBe(false);
    expect(busy.state.drawn).toEqual({ kind: 'preview', payload: PAYLOAD });
    expect(busy.state.notice).toEqual({
      kind: 'refused',
      outcome: 'busy',
      retryAtMs: null,
      hold: null,
    });
  });

  it('names a hold with the time it lifts, and a run that failed or was lost', () => {
    const released = labStep(INITIAL_RUN, { type: 'release', ...AT, config: TRIAL }).state;
    expect(
      labStep(released, {
        type: 'started',
        generation: released.generation,
        outcome: 'held',
        retryAtMs: 1_000,
        hold: 'cutover',
      }).state.notice
    ).toEqual({ kind: 'refused', outcome: 'held', retryAtMs: 1_000, hold: 'cutover' });
    const started = labStep(released, {
      type: 'started',
      generation: released.generation,
      outcome: 'started',
      retryAtMs: null,
      hold: null,
    }).state;
    const failed = labStep(started, {
      type: 'progress',
      generation: started.generation,
      progress: { state: 'failed', phase: '', completed: 0, total: 0, percent: 0 },
    });
    expect(failed.state.notice).toEqual({ kind: 'runFailed' });
    expect(failed.state.inFlight).toBe(false);
    const lost = labStep(started, { type: 'lost', generation: started.generation });
    expect(lost.state.notice).toEqual({ kind: 'runFailed' });
    expect(lost.state.inFlight).toBe(false);
  });

  vaultIt('says no activity covers the area when the live catalogue answers none', () => {
    const { state } = labStep(INITIAL_RUN, { type: 'current', sections: null });
    expect(state.notice).toEqual({
      kind: 'refused',
      outcome: 'notOwed',
      retryAtMs: null,
      hold: null,
    });
    expect(state.drawn).toBeNull();
  });

  it('cancels a run in flight when the area changes, and forgets what was drawn', () => {
    const { state, effects } = labStep(running(), { type: 'area' });
    expect(asks(effects)).toEqual(['cancel']);
    expect(state.inFlight).toBe(false);
    expect(state.drawn).toBeNull();
    expect(labStep(INITIAL_RUN, { type: 'area' }).effects).toEqual([]);
  });
});

describe('the detection lab address', () => {
  const lab = (query: [string, string][]): Route => ({ screen: 'detection', id: null, query });

  it('opens on sections with the saved values, and reads the mode, area and trial values', () => {
    expect(labMode(lab([]))).toBe('sections');
    expect(labArea(lab([]))).toBeNull();
    expect(trialOf(lab([]), SAVED)).toEqual({
      sectionConfig: SAVED.sectionConfig,
      strictness: SAVED.strictness,
    });
    const route = lab([
      ['mode', 'grouping'],
      ['area', '1027:162'],
      ['minActivities', '2'],
      ['endpointThreshold', '300'],
    ]);
    expect(labMode(route)).toBe('grouping');
    expect(labArea(route)).toBe('1027:162');
    expect(trialOf(route, SAVED)).toEqual({
      sectionConfig: { ...SAVED.sectionConfig, minActivities: 2 },
      strictness: { ...SAVED.strictness, endpointThreshold: 300 },
    });
  });

  it('reads a value the engine would refuse as the saved one', () => {
    const route = lab([
      ['minActivities', '2.5'],
      ['proximityThreshold', '-3'],
      ['minMatchPct', '140'],
    ]);
    expect(trialOf(route, SAVED)).toEqual({
      sectionConfig: SAVED.sectionConfig,
      strictness: SAVED.strictness,
    });
  });

  it('writes a trial value into the address and drops one equal to the saved value', () => {
    const tried = withTrialValue(lab([['area', 'a']]), SAVED, 'minActivities', 2);
    expect(tried.query).toEqual([
      ['area', 'a'],
      ['minActivities', '2'],
    ]);
    expect(differs(SAVED, trialOf(tried, SAVED))).toBe(true);
    const back = withTrialValue(tried, SAVED, 'minActivities', 3);
    expect(back.query).toEqual([['area', 'a']]);
    expect(differs(SAVED, trialOf(back, SAVED))).toBe(false);
    expect(withoutTrial(tried).query).toEqual([['area', 'a']]);
  });
});

describe('what Keep and Discard write', () => {
  const sameAsSaved = { sectionConfig: SAVED.sectionConfig, strictness: SAVED.strictness };

  it('writes nothing for Discard or for values equal to the saved ones', () => {
    expect(keepWrites(SAVED, sameAsSaved)).toEqual([]);
  });

  it('writes the section config alone, with every trial value, when only it changed', () => {
    expect(keepWrites(SAVED, { ...sameAsSaved, sectionConfig: TRIAL })).toEqual([
      { ok: true, method: 'detection.setSectionConfig', params: TRIAL },
    ]);
  });

  it('writes each record that changed, the strictness then the section config', () => {
    const strictness = { minMatchPct: 60, endpointThreshold: 250 };
    expect(keepWrites(SAVED, { sectionConfig: TRIAL, strictness })).toEqual([
      { ok: true, method: 'detection.setStrictness', params: strictness },
      { ok: true, method: 'detection.setSectionConfig', params: TRIAL },
    ]);
  });
});

describe('a packed preview line', () => {
  it('reads back as longitude and latitude pairs', () => {
    expect(unpackLine([2, 0, 4_620_000, 735_000, 100, 100])).toEqual([
      [7.35, 46.2],
      [7.351, 46.201],
    ]);
  });

  vaultIt('skips the elevation of a line that carries one', () => {
    expect(unpackLine([2, 1, 100_000, 200_000, 500, 10, -10, 3])).toEqual([
      [2, 1],
      [1.9999, 1.0001],
    ]);
  });

  vaultIt('reads a malformed array as no line', () => {
    expect(unpackLine([])).toEqual([]);
    expect(unpackLine([3, 0, 1, 2])).toEqual([]);
    expect(unpackLine([1, 2, 1, 2])).toEqual([]);
  });
});
