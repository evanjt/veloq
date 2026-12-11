import {
  CONTENT_STATE_MAX_BYTES,
  buildContentState,
  contentStateBytes,
  fitContentState,
  LiveActivityContentState,
} from '@/features/recording/lib/liveActivity/contentState';
import {
  LIVE_ACTIVITY_REFRESH_MS,
  LIVE_ACTIVITY_STALE_MS,
} from '@/features/recording/lib/constants';
import type { RecordingGpsPoint } from '@/features/recording/types';

function track(count: number): RecordingGpsPoint[] {
  return Array.from({ length: count }, (_, i) => ({
    latitude: -33.86 + i * 0.0004,
    longitude: 151.2 + Math.sin(i / 7) * 0.004,
    altitude: null,
    accuracy: 5,
    speed: 8,
    heading: null,
    timestamp: 1_700_000_000_000 + i * 1000,
  }));
}

const base = {
  now: 1_700_000_600_000,
  movingMs: 600_000,
  distanceLabel: '12.4 km',
  speedLabel: '28.1 km/h',
  gps: track(20),
};

describe('buildContentState', () => {
  it('counts the timer from a start net of paused time', () => {
    const state = buildContentState({ ...base, status: 'recording', movingMs: 510_000 });

    expect(state.status).toBe('recording');
    // 600 s wall clock less 90 s paused is 510 s of moving time.
    expect(base.now - state.timerFrom).toBe(510_000);
  });

  it('freezes the elapsed seconds while paused, because a running timer would lie', () => {
    const state = buildContentState({ ...base, status: 'paused', movingMs: 540_000 });

    expect(state.status).toBe('paused');
    expect(state.frozenElapsedS).toBe(540);
  });

  vaultIt('goes stale a stale window after it was built, so a dead process stops the card', () => {
    const recording = buildContentState({ ...base, status: 'recording' });
    const paused = buildContentState({ ...base, status: 'paused' });

    expect(recording.staleAt).toBe(base.now + LIVE_ACTIVITY_STALE_MS);
    expect(paused.staleAt).toBe(base.now + LIVE_ACTIVITY_STALE_MS);
  });

  vaultIt('keeps a live ride fresh through many missed refreshes', () => {
    // A background tick can slip behind a busy JS thread or a GPS gap. A live
    // ride must survive several of those in a row before the card calls it
    // stopped, or the rider is told to open an app that is still recording.
    expect(LIVE_ACTIVITY_STALE_MS).toBeGreaterThanOrEqual(LIVE_ACTIVITY_REFRESH_MS * 20);
  });

  it('carries the moving seconds at the push, which a stale card freezes on', () => {
    const state = buildContentState({ ...base, status: 'recording', movingMs: 510_400 });

    expect(state.frozenElapsedS).toBe(510);
  });

  vaultIt('normalises the trace into the unit box and keeps both ends', () => {
    const state = buildContentState({ ...base, status: 'recording' });

    expect(state.trace).not.toBeNull();
    for (const [x, y] of state.trace!.points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
    expect(state.trace!.points.length).toBeGreaterThanOrEqual(2);
  });

  vaultIt('carries no trace when there are too few fixes to draw one', () => {
    expect(buildContentState({ ...base, status: 'recording', gps: [] }).trace).toBeNull();
    expect(buildContentState({ ...base, status: 'recording', gps: track(1) }).trace).toBeNull();
  });

  it('never exceeds the ActivityKit payload cap, whatever the track length', () => {
    const state = buildContentState({ ...base, status: 'recording', gps: track(50_000) });

    expect(contentStateBytes(state)).toBeLessThanOrEqual(CONTENT_STATE_MAX_BYTES);
    expect(state.trace!.points.length).toBeGreaterThanOrEqual(2);
  });
});

describe('fitContentState', () => {
  const oversize = buildContentState({ ...base, status: 'recording', gps: track(400) });

  vaultIt('decimates the trace but keeps the first and last point', () => {
    const full = { ...oversize, trace: { points: oversize.trace!.points, aspect: 1 } };
    const fitted = fitContentState(full, 600);

    expect(contentStateBytes(fitted)).toBeLessThanOrEqual(600);
    expect(fitted.trace!.points.length).toBeLessThan(full.trace!.points.length);
    expect(fitted.trace!.points[0]).toEqual(full.trace!.points[0]);
    expect(fitted.trace!.points.at(-1)).toEqual(full.trace!.points.at(-1));
  });

  it('drops the trace rather than the metrics when even two points will not fit', () => {
    const fitted = fitContentState(oversize, 120);

    expect(fitted.trace).toBeNull();
    expect(fitted.distanceLabel).toBe('12.4 km');
    expect(fitted.speedLabel).toBe('28.1 km/h');
  });

  vaultIt('leaves a payload that already fits untouched', () => {
    const small = buildContentState({ ...base, status: 'recording', gps: track(4) });

    expect(fitContentState(small, CONTENT_STATE_MAX_BYTES)).toEqual(small);
  });
});

/**
 * Scenario: the payload is sized in the app, not in Node.
 * Expected behaviour: the byte count uses nothing the React Native runtime is
 * missing. Jest runs on Node, where `Buffer` is a global and a dependency on it
 * passes here and throws on a device, so the global is removed for these.
 */
describe('sizing the payload without Node', () => {
  const NodeBuffer = globalThis.Buffer;

  beforeEach(() => {
    // @ts-expect-error the runtime under test has no Buffer, so neither does this
    delete globalThis.Buffer;
  });

  afterEach(() => {
    globalThis.Buffer = NodeBuffer;
  });

  it('sizes a payload that carries a trace, which is the path a ride takes', () => {
    const state = buildContentState({ ...base, status: 'recording', gps: track(4000) });

    expect(state.trace).not.toBeNull();
    expect(contentStateBytes(state)).toBeLessThanOrEqual(CONTENT_STATE_MAX_BYTES);
  });

  it('counts UTF-8 bytes, not characters, or a non-ASCII label under-reads the cap', () => {
    const ascii = { ...base, status: 'recording' as const, gps: [], distanceLabel: 'aaaa' };
    const twoByte = { ...ascii, distanceLabel: 'éééé' };
    const threeByte = { ...ascii, distanceLabel: '中中中中' };
    const fourByte = { ...ascii, distanceLabel: '🚀🚀' };

    const size = (i: typeof ascii) => contentStateBytes(buildContentState(i));

    expect(size(twoByte) - size(ascii)).toBe(4);
    expect(size(threeByte) - size(ascii)).toBe(8);
    expect(size(fourByte) - size(ascii)).toBe(4);
  });
});

const state = (over: Partial<LiveActivityContentState> = {}): LiveActivityContentState => ({
  status: 'recording',
  timerFrom: 1_700_000_000_000,
  frozenElapsedS: 0,
  guidance: null,
  distanceLabel: '12.4 km',
  speedLabel: '28.1 km/h',
  trace: null,
  endedLabel: null,
  staleAt: 1_700_000_120_000,
  ...over,
});

const encoded = (s: LiveActivityContentState) => Buffer.byteLength(JSON.stringify(s), 'utf8');

describe('liveActivityBufferAbsent', () => {
  // Scenario: the payload size is counted in the app rather than taken from
  // `Buffer`. The suite beside this one covers the runtime that has no `Buffer`
  // and the multi-byte labels. What is left is the counter's agreement with a
  // real encoder, including the input a hand-rolled counter gets wrong: a high
  // surrogate that begins no pair.
  //
  // Expected behaviour: the count equals `Buffer.byteLength`. These are contract
  // tests, not regression tests, and they pass against a counter that assumes the
  // pair as well: `JSON.stringify` escapes a lone surrogate to six ASCII bytes
  // before the counter sees it, so nothing reaches the branch through this entry
  // point. They pin the contract for the next caller that does not go through
  // `JSON.stringify`, since an undercount is what lets a payload past the cap.

  it('agrees with a real encoder on a card carrying a trace', () => {
    const built = buildContentState({
      now: 1_700_000_600_000,
      movingMs: 600_000,
      distanceLabel: '12.4 km',
      speedLabel: '28.1 km/h',
      gps: track(20),
      status: 'recording',
    });

    expect(built.trace).not.toBeNull();
    expect(contentStateBytes(built)).toBe(encoded(built));
  });

  it('agrees on a surrogate pair, which is one code point of four bytes', () => {
    const paired = state({ distanceLabel: '12.4 km \u{1f6b4}' });

    expect(contentStateBytes(paired)).toBe(encoded(paired));
  });

  vaultIt('agrees on a high surrogate that begins no pair', () => {
    const lone = state({ distanceLabel: '\ud800€' });

    expect(contentStateBytes(lone)).toBe(encoded(lone));
  });

  vaultIt('agrees on a trailing high surrogate at the end of a label', () => {
    const trailing = state({ distanceLabel: '12.4 km \ud800' });

    expect(contentStateBytes(trailing)).toBe(encoded(trailing));
  });
});
