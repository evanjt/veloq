import { liveFigures } from '@/features/recording/lib/recordingClock';
import { buildRecordingNotificationPayload } from '@/features/recording/lib/recordingNotification';
import type { RecordingStreams } from '@/features/recording/types';

function streams(time: number[], distance: number[]): RecordingStreams {
  return {
    time,
    distance,
    latlng: time.map(() => [0, 0] as [number, number]),
    altitude: time.map(() => 0),
    heartrate: [],
    power: [],
    cadence: [],
    speed: time.map(() => 0),
  };
}

const base = {
  status: 'recording' as const,
  startTime: 1_000_000,
  pausedDuration: 0,
  _pauseStart: null,
  laps: [],
};

describe('liveFigures', () => {
  // Scenario: fixes stop at 540 s with 3000 m, nothing else is read until 600 s.
  // Expected behaviour: moving time follows the clock to 600 s, so the average
  // is 3000 m over 600 s on every surface that reads it.
  it('runs moving time and average speed on the clock through a fix dropout', () => {
    const state = { ...base, streams: streams([0, 540], [0, 3000]) };
    const figures = liveFigures(state, base.startTime + 600_000);
    expect(figures.movingSeconds).toBe(600);
    expect(figures.avgSpeed).toBeCloseTo(5, 10);
    expect(figures.distance).toBe(3000);
  });

  it('gives the notification body the same average speed', () => {
    const state = { ...base, activityType: 'Ride', streams: streams([0, 540], [0, 3000]) };
    const now = base.startTime + 600_000;
    const payload = buildRecordingNotificationPayload(state as never, {
      translate: (_k, fallback) => fallback,
      isMetric: true,
      now,
    });
    expect(payload?.body).toContain('18.0');
    expect(liveFigures(state, now).avgSpeed * 3.6).toBeCloseTo(18, 10);
  });

  it('measures lap time from the last lap on the same clock', () => {
    const state = {
      ...base,
      streams: streams([0, 540], [0, 3000]),
      laps: [{ movingEndTime: 250 }],
    };
    expect(liveFigures(state, base.startTime + 600_000).lapTime).toBe(350);
  });

  it('leaves an open pause out of moving time', () => {
    const state = {
      ...base,
      status: 'paused' as const,
      _pauseStart: base.startTime + 400_000,
      streams: streams([0, 400], [0, 2000]),
    };
    const figures = liveFigures(state, base.startTime + 600_000);
    expect(figures.movingSeconds).toBe(400);
    expect(figures.avgSpeed).toBe(5);
  });

  it('is zero before the first fix and before the clock has moved', () => {
    const figures = liveFigures({ ...base, streams: streams([], []) }, base.startTime);
    expect(figures).toEqual({ distance: 0, movingSeconds: 0, avgSpeed: 0, lapTime: 0 });
  });
});
