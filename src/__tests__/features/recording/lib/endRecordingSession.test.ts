/**
 * Scenario: the recording notification's STOP button called
 * `store.stopRecording()` and stopped there. The screen's own Stop does three
 * things: the store transition, a backup written so an app kill on the review
 * screen cannot lose the ride, and the route to review. A rider who stopped
 * from the notification got the first, so the ride sat stopped, unsaved and
 * unreachable, and an app kill lost it.
 *
 * Expected behaviour: stopping from the notification ends the ride the same way
 * stopping from the screen does, because both go through one function.
 */

import { endRecordingSession } from '@/features/recording/lib/endRecordingSession';
import { applyRecordingNotificationAction } from '@/features/recording/lib/recordingNotification';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';

const mockSaveBackup = jest.fn();
const mockBuildBackup = jest.fn((_state: unknown) => ({ startTime: 1 }));
const mockNavigateTo = jest.fn();

jest.mock('@/features/recording/lib/storage/recordingBackup', () => ({
  buildRecordingBackup: (state: unknown) => mockBuildBackup(state),
  saveRecordingBackup: (...args: unknown[]) => mockSaveBackup(...args),
  clearRecordingBackup: jest.fn(),
}));

jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

beforeEach(() => {
  jest.clearAllMocks();
  useRecordingStore.getState().reset();
  useRecordingStore.getState().startRecording('Ride', 'gps');
});

describe('stopping from the notification', () => {
  it('stops the store, as it always did', async () => {
    await applyRecordingNotificationAction('stop');

    expect(useRecordingStore.getState().status).toBe('stopped');
  });

  it('writes the backup, so an app kill on the review screen cannot lose the ride', async () => {
    await applyRecordingNotificationAction('stop');

    expect(mockSaveBackup).toHaveBeenCalledTimes(1);
  });

  it('builds the backup from the stopped state, not the running one', async () => {
    await applyRecordingNotificationAction('stop');

    const state = mockBuildBackup.mock.calls[0][0] as { status?: string; stopTime?: number | null };
    expect(state.status).toBe('stopped');
    expect(state.stopTime).toEqual(expect.any(Number));
  });

  it('persists even when there is no screen to navigate to, which a broadcast has', async () => {
    mockNavigateTo.mockImplementation(() => {
      throw new Error('no navigator mounted');
    });

    await applyRecordingNotificationAction('stop');

    expect(useRecordingStore.getState().status).toBe('stopped');
    expect(mockSaveBackup).toHaveBeenCalledTimes(1);
  });

  it('routes to review, so the ride is reachable when the app comes forward', async () => {
    await applyRecordingNotificationAction('stop');

    expect(mockNavigateTo).toHaveBeenCalledWith('/recording/review');
  });

  it('leaves a session that already ended alone, rather than backing it up twice', async () => {
    await applyRecordingNotificationAction('stop');
    await applyRecordingNotificationAction('stop');

    expect(mockSaveBackup).toHaveBeenCalledTimes(1);
    expect(mockNavigateTo).toHaveBeenCalledTimes(1);
  });
});

describe('the one function both surfaces call', () => {
  it('ends the ride when called directly, which is what the screen does', async () => {
    await endRecordingSession();

    expect(useRecordingStore.getState().status).toBe('stopped');
    expect(mockSaveBackup).toHaveBeenCalledTimes(1);
    expect(mockNavigateTo).toHaveBeenCalledWith('/recording/review');
  });

  it('does not write a backup for a session that never started', async () => {
    useRecordingStore.getState().reset();

    await endRecordingSession();

    expect(mockSaveBackup).not.toHaveBeenCalled();
  });
});

describe('a Finish pressed while no process ran', () => {
  const START = 1_781_000_000_000;
  const PRESSED = START + 5 * 60_000;
  const DRAINED = PRESSED + 10 * 60_000;

  function seed(mode: 'gps' | 'indoor') {
    jest.setSystemTime(START);
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', mode);
    const times = Array.from({ length: 16 }, (_, i) => i * 60);
    const column = (v: number) => times.map(() => v);
    useRecordingStore.setState({
      startTime: START,
      streams: {
        time: times,
        latlng: times.map((t) => [47 + t / 1e5, 8] as [number, number]),
        altitude: column(400),
        heartrate: column(140),
        power: column(200),
        cadence: column(90),
        speed: column(5),
        distance: times.map((t) => t * 5),
      },
      laps: [
        { index: 0, startTime: 0, endTime: 240, startIndex: 0, endIndex: 4, movingEndTime: 240 },
        { index: 1, startTime: 240, endTime: 720, startIndex: 5, endIndex: 12, movingEndTime: 720 },
      ],
    });
    jest.setSystemTime(DRAINED);
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each(['gps', 'indoor'] as const)(
    'ends a %s recording at the press, with no sample after it',
    async (mode) => {
      seed(mode);
      const session = useRecordingStore.getState().sessionId ?? undefined;

      await applyRecordingNotificationAction('stop', session, PRESSED);

      const s = useRecordingStore.getState();
      expect(s.status).toBe('stopped');
      expect(s.stopTime).toBe(PRESSED);
      expect(Math.max(...s.streams.time)).toBe(300);
      for (const column of Object.values(s.streams)) expect(column).toHaveLength(6);
      expect(s.laps).toHaveLength(2);
      expect(s.laps[1]?.endTime).toBe(300);
      expect(s.laps[1]?.endIndex).toBe(5);
    }
  );

  it('ends at the read when the press is stamped in the future', async () => {
    seed('gps');

    await applyRecordingNotificationAction('stop', undefined, DRAINED + 60_000);

    expect(useRecordingStore.getState().stopTime).toBe(DRAINED);
    expect(useRecordingStore.getState().streams.time).toHaveLength(16);
  });
});
