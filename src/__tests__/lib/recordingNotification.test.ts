/**
 * Scenario: a rider records with the app in the background, where the only
 * surface left is the foreground-service notification Android keeps up.
 *
 * Expected behaviour: that notification carries the ride, not a fixed string,
 * and its pause, lap and stop buttons drive the same store the screen does.
 */

import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import {
  TRACE_POINT_CAP,
  decimateTrace,
  buildRecordingNotificationPayload,
  applyRecordingNotificationAction,
  parsePendingAction,
} from '@/features/recording/lib/recordingNotification';
import { formatRecordingSpeed } from '@/features/recording/lib/formatRecordingSpeed';
import { recording } from '@/theme';

jest.mock('@/features/recording/lib/storage/recordingBackup', () => ({
  buildRecordingBackup: jest.fn(() => ({ startTime: 1 })),
  saveRecordingBackup: jest.fn(),
  clearRecordingBackup: jest.fn(),
}));

const NOW = 1_700_000_000_000;

function stateWith(overrides: Record<string, unknown> = {}) {
  return {
    ...useRecordingStore.getState(),
    status: 'recording',
    activityType: 'Ride',
    mode: 'gps',
    startTime: NOW - 600_000,
    pausedDuration: 60_000,
    streams: {
      time: [0, 300, 600],
      latlng: [
        [47.5, 8.5],
        [47.51, 8.51],
        [47.52, 8.52],
      ],
      altitude: [400, 410, 420],
      heartrate: [],
      power: [],
      cadence: [],
      speed: [0, 8, 9],
      distance: [0, 2000, 4000],
    },
    ...overrides,
  } as never;
}

const translate = (key: string) => key;

/** WCAG 2.2 AA for a graphical object, which is what the trace on the card is. */
const AA_GRAPHIC = 3;

function relativeLuminance(hex: string): number {
  const srgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = srgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('decimateTrace', () => {
  vaultIt('flattens lat,lng pairs in order', () => {
    expect(
      decimateTrace([
        [1, 2],
        [3, 4],
      ])
    ).toEqual([1, 2, 3, 4]);
  });

  it('caps a long trace and keeps its first and last point', () => {
    const points: [number, number][] = Array.from({ length: 4000 }, (_, i) => [
      1 + i * 0.01,
      -1 - i * 0.01,
    ]);
    const flat = decimateTrace(points);
    expect(flat.length / 2).toBeLessThanOrEqual(TRACE_POINT_CAP);
    expect(flat.slice(0, 2)).toEqual([1, -1]);
    expect(flat.slice(-2)).toEqual(points[3999]);
  });

  vaultIt('gives an empty trace back unchanged', () => {
    expect(decimateTrace([])).toEqual([]);
  });

  it('leaves out the origin placeholders recorded for positionless samples', () => {
    expect(
      decimateTrace([
        [0, 0],
        [0, 0],
        [46.5, 6.6],
        [46.6, 6.7],
        [0, 0],
      ])
    ).toEqual([46.5, 6.6, 46.6, 6.7]);
  });

  vaultIt('gives an empty trace for a ride with no position at all', () => {
    expect(
      decimateTrace([
        [0, 0],
        [0, 0],
      ])
    ).toEqual([]);
  });
});

describe('buildRecordingNotificationPayload', () => {
  it('carries the ride, not a fixed string', () => {
    const payload = buildRecordingNotificationPayload(stateWith(), {
      translate,
      isMetric: true,
      now: NOW,
    });
    expect(payload).not.toBeNull();
    expect(payload!.status).toBe('recording');
    expect(payload!.body).toContain('4.0');
    expect(payload!.trace).toHaveLength(6);
  });

  /**
   * Android kills a backgrounded ride's process and cannot bring its location
   * service back, and no JavaScript runs at that restart. The native side posts
   * the notice from these words alone, so they travel with every live payload.
   */
  it('carries the translated words of the notice posted if the ride is cut off', () => {
    const payload = buildRecordingNotificationPayload(stateWith({ status: 'paused' }), {
      translate,
      isMetric: true,
      now: NOW,
    });
    expect(payload!.interrupted).toEqual({
      channel: 'recording.interruptedNotice.channel',
      title: 'recording.interruptedNotice.title',
      body: 'recording.interruptedNotice.body',
    });
  });

  vaultIt('draws the trace in a colour that differs from the card it is drawn on', () => {
    const payload = buildRecordingNotificationPayload(stateWith(), {
      translate,
      isMetric: true,
      now: NOW,
    });
    expect(payload!.accentColor).toBeDefined();
    expect(payload!.traceColor.toLowerCase()).not.toBe(payload!.accentColor.toLowerCase());
  });

  vaultIt('colourises the card in the recording tone, with the trace readable on it', () => {
    const payload = buildRecordingNotificationPayload(stateWith(), {
      translate,
      isMetric: true,
      now: NOW,
    });
    expect(payload!.accentColor).toBe(recording.light);
    expect(contrastRatio(payload!.traceColor, payload!.accentColor)).toBeGreaterThanOrEqual(
      AA_GRAPHIC
    );
  });

  it('offers pause, lap and stop while recording', () => {
    const payload = buildRecordingNotificationPayload(stateWith(), {
      translate,
      isMetric: true,
      now: NOW,
    });
    expect(payload!.actions.map((a) => a.id)).toEqual(['pause', 'lap', 'stop']);
  });

  it('offers resume rather than pause once paused, and stops the chronometer', () => {
    const payload = buildRecordingNotificationPayload(stateWith({ status: 'paused' }), {
      translate,
      isMetric: true,
      now: NOW,
    });
    expect(payload!.actions.map((a) => a.id)).toEqual(['resume', 'lap', 'stop']);
    expect(payload!.running).toBe(false);
  });

  /**
   * Android ticks the chronometer itself from a wall-clock base, so a paused
   * span has to come off the base or the notification counts time the ride did
   * not spend moving.
   */
  it('bases the chronometer on moving time, not on wall clock', () => {
    const payload = buildRecordingNotificationPayload(stateWith(), {
      translate,
      isMetric: true,
      now: NOW,
    });
    expect(payload!.chronometerBase).toBe(NOW - 540_000);
  });

  it('reads the speed as zero when the distance is not finite', () => {
    const payload = buildRecordingNotificationPayload(
      stateWith({
        streams: {
          time: [0, 300, 600],
          latlng: [
            [47.5, 8.5],
            [47.51, 8.51],
            [47.52, 8.52],
          ],
          altitude: [400, 410, 420],
          heartrate: [],
          power: [],
          cadence: [],
          speed: [0, 8, 9],
          distance: [0, 2000, NaN],
        },
      }),
      { translate, isMetric: true, now: NOW }
    );
    expect(payload!.body.endsWith(formatRecordingSpeed('Ride', 0, true))).toBe(true);
  });

  it('has nothing to draw when the recording is idle', () => {
    expect(
      buildRecordingNotificationPayload(stateWith({ status: 'idle' }), {
        translate,
        isMetric: true,
        now: NOW,
      })
    ).toBeNull();
  });

  it('survives a session with no fix yet', () => {
    const payload = buildRecordingNotificationPayload(
      stateWith({
        streams: {
          time: [],
          latlng: [],
          altitude: [],
          heartrate: [],
          power: [],
          cadence: [],
          speed: [],
          distance: [],
        },
      }),
      { translate, isMetric: true, now: NOW }
    );
    expect(payload).not.toBeNull();
    expect(payload!.trace).toEqual([]);
  });
});

describe('applyRecordingNotificationAction', () => {
  beforeEach(() => {
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
  });

  it('pauses and resumes the same store the screen drives', () => {
    applyRecordingNotificationAction('pause');
    expect(useRecordingStore.getState().status).toBe('paused');
    applyRecordingNotificationAction('resume');
    expect(useRecordingStore.getState().status).toBe('recording');
  });

  it('adds a lap', () => {
    const before = useRecordingStore.getState().laps.length;
    applyRecordingNotificationAction('lap');
    expect(useRecordingStore.getState().laps.length).toBe(before + 1);
  });

  it('stops the recording', () => {
    applyRecordingNotificationAction('stop');
    expect(useRecordingStore.getState().status).toBe('stopped');
  });

  it('ignores an action that arrives after the recording ended', () => {
    applyRecordingNotificationAction('stop');
    applyRecordingNotificationAction('lap');
    expect(useRecordingStore.getState().status).toBe('stopped');
    expect(useRecordingStore.getState().laps).toHaveLength(0);
  });
});

/**
 * Scenario: the notification outlives the process that drew it, measured on a
 * test handset: a force-stop leaves it posted with its three buttons live. A
 * press then reaches `RecordingActionReceiver`, which queues it to a file
 * because no runtime is listening, and the next launch drains that queue.
 *
 * Expected behaviour: an action carries the session it was posted for, and one
 * from a session that is over is discarded rather than replayed against
 * whichever ride happens to be live.
 */
describe('an action from a session that is over', () => {
  beforeEach(() => {
    useRecordingStore.getState().reset();
  });

  it('is discarded rather than applied to the ride running now', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    const stale = useRecordingStore.getState().startTime! - 1;

    applyRecordingNotificationAction('stop', stale);

    expect(useRecordingStore.getState().status).toBe('recording');
  });

  it('applies when it names the session that is live', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    const live = useRecordingStore.getState().startTime!;

    applyRecordingNotificationAction('pause', live);

    expect(useRecordingStore.getState().status).toBe('paused');
  });

  /// The queue predates the stamp, so an unstamped action from an older build
  /// still has to work rather than being silently dropped on the upgrade.
  it('applies when no session is named at all', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');

    applyRecordingNotificationAction('lap');

    expect(useRecordingStore.getState().laps.length).toBe(1);
  });

  /// A press queued while a ride was live, drained when none is, has nothing
  /// to apply to and must not start one.
  it('is discarded when no ride is live at all', () => {
    applyRecordingNotificationAction('lap', 1_700_000_000_000);

    expect(useRecordingStore.getState().status).toBe('idle');
  });
});

describe('parsePendingAction', () => {
  it('splits the session from the action', () => {
    expect(parsePendingAction('1700000000000\tlap')).toEqual({
      action: 'lap',
      session: 1_700_000_000_000,
    });
  });

  /// Written by a build before the stamp existed. Dropping these on the
  /// upgrade would swallow a press already sitting in the queue.
  it('reads an unstamped line as a session-less action', () => {
    expect(parsePendingAction('stop')).toEqual({ action: 'stop' });
  });

  vaultIt('reads a non-numeric stamp as no session rather than as NaN', () => {
    expect(parsePendingAction('nonsense\tstop')).toEqual({ action: 'stop', session: undefined });
  });
});
