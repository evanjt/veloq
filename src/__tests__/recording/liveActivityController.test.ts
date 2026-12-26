import { recordings } from 'veloqrs';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { buildRecordingNotificationPayload } from '@/features/recording/lib/recordingNotification';
import { i18n } from '@/i18n';
import { getIsMetric } from '@/shared/app/UnitPreferenceStore';
import { formatDistance } from '@/shared/format/format';
import { LIVE_ACTIVITY_ENDED_DISMISS_MS } from '@/features/recording/lib/constants';
import {
  beginLiveActivity,
  dismissEndedLiveActivity,
  finishLiveActivity,
  installLiveActivityControls,
  reapOrphanedLiveActivities,
  pushStrengthLiveActivity,
  endStrengthLiveActivity,
  refreshLiveActivity,
} from '@/features/recording/lib/liveActivity/controller';
import {
  CONTENT_STATE_MAX_BYTES,
  buildContentState,
  contentStateBytes,
  fitContentState,
  LiveActivityContentState,
} from '@/features/recording/lib/liveActivity/contentState';
import type { RecordingGpsPoint } from '@/features/recording/types';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('expo-modules-core', () =>
  require('../__shared__/moduleVariants').variants('expo-modules-core', [
    () => ({
      ...jest.requireActual('expo-modules-core'),
      requireOptionalNativeModule: jest.fn(() => mockNative),
    }),
    () => jest.requireActual('expo-modules-core'),
  ])
);

jest.mock('@/features/recording/lib/endRecordingSession', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording/lib/endRecordingSession', [
    () => ({
      endRecordingSession: jest.fn(),
    }),
    () => jest.requireActual('@/features/recording/lib/endRecordingSession'),
  ])
);

const mockControlListeners: ((event: { action: string }) => void)[] = [];

const mockNative = {
  emit: (action: string) => {
    for (const listener of [...mockControlListeners]) listener({ action });
  },
  addListener: jest.fn((_event: string, listener: (event: { action: string }) => void) => {
    mockControlListeners.push(listener);
    return {
      remove: () => {
        const at = mockControlListeners.indexOf(listener);
        if (at >= 0) mockControlListeners.splice(at, 1);
      },
    };
  }),
  isSupported: jest.fn(() => true),
  start: jest.fn((_attributes: string, _state: string) => 'activity-1'),
  update: jest.fn(),
  end: jest.fn(),
  endAll: jest.fn(),
};

const livePace = recordings.livePace as jest.Mock;

function startRide(): void {
  useRecordingStore.getState().startRecording('Ride', 'gps');
  useRecordingStore.setState({ startTime: Date.now() - 300_000 });
}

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

const state = (over: Partial<LiveActivityContentState> = {}): LiveActivityContentState => ({
  status: 'recording',
  timerFrom: 1_700_000_000_000,
  frozenElapsedS: 0,
  guidance: null,
  step: null,
  distanceLabel: '12.4 km',
  speedLabel: '28.1 km/h',
  trace: null,
  endedLabel: null,
  staleAt: 1_700_000_120_000,
  ...over,
});

const encoded = (s: LiveActivityContentState) => Buffer.byteLength(JSON.stringify(s), 'utf8');

afterAll(settleVariants);

describe('liveActivityController', () => {
  beforeAll(() => {
    useVariant('expo-modules-core', 0);
    useVariant('@/features/recording/lib/endRecordingSession', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the recording session drives a Live Activity on iOS.
   * Expected behaviour: one card per session, ended on stop, and any card that
   * outlived a terminated app reaped at launch.
   */

  // Only the one lookup is replaced, so `requireNativeModule` survives for
  // expo's lazy `fetch` global. See memoryPressure.test.ts.

  describe('live activity controller', () => {
    beforeEach(() => {
      finishLiveActivity();
      dismissEndedLiveActivity();
      endStrengthLiveActivity();
      jest.restoreAllMocks();
      jest.clearAllMocks();
      mockNative.isSupported.mockReturnValue(true);
      mockNative.start.mockReturnValue('activity-1');
      useRecordingStore.getState().reset();
    });

    it('starts one card for the session and ignores a second begin', () => {
      jest
        .spyOn(i18n, 't')
        .mockImplementation(((key: string) => `translated:${key}`) as unknown as typeof i18n.t);
      startRide();
      beginLiveActivity();
      beginLiveActivity();

      expect(mockNative.start).toHaveBeenCalledTimes(1);
      const [attributes, state] = mockNative.start.mock.calls[0] as unknown as [string, string];
      expect(JSON.parse(attributes).activityType).toBe('Ride');
      expect(JSON.parse(attributes).activityLabel).toBe('translated:activityTypes.Ride');
      expect(JSON.parse(attributes).stoppedLabel).toBe(
        'translated:recording.interruptedNotice.card'
      );
      expect(JSON.parse(state).status).toBe('recording');
    });

    it('starts a lift card with no stopped line, since the engine holds the lift', () => {
      jest
        .spyOn(i18n, 't')
        .mockImplementation(((key: string) => `translated:${key}`) as unknown as typeof i18n.t);
      pushStrengthLiveActivity(
        {
          kind: 'strength',
          phase: 'rest',
          exercise: 'Row',
          nextSet: 'Row · 8 reps',
          restEndsAt: 1_700_000_090_000,
          staleAt: 1_700_000_390_000,
        },
        'WeightTraining'
      );

      const [attributes, state] = mockNative.start.mock.calls[0] as unknown as [string, string];
      expect(JSON.parse(attributes).stoppedLabel).toBeNull();
      expect(JSON.parse(state).staleAt).toBe(1_700_000_390_000);
    });

    it('starts an indoor card with the paused-updates line and keeps its stale date', () => {
      jest
        .spyOn(i18n, 't')
        .mockImplementation(((key: string) => `translated:${key}`) as unknown as typeof i18n.t);
      useRecordingStore.getState().startRecording('VirtualRide', 'indoor');
      useRecordingStore.setState({ startTime: Date.now() - 300_000 });
      beginLiveActivity();

      const [attributes, state] = mockNative.start.mock.calls[0] as unknown as [string, string];
      expect(JSON.parse(attributes).stoppedLabel).toBe(
        'translated:recording.interruptedNotice.cardPaused'
      );
      expect(typeof JSON.parse(state).staleAt).toBe('number');
    });

    it('starts a GPS card with the stopped line', () => {
      jest
        .spyOn(i18n, 't')
        .mockImplementation(((key: string) => `translated:${key}`) as unknown as typeof i18n.t);
      startRide();
      beginLiveActivity();

      const [attributes] = mockNative.start.mock.calls[0] as unknown as [string];
      expect(JSON.parse(attributes).stoppedLabel).toBe(
        'translated:recording.interruptedNotice.card'
      );
    });

    it('starts no strength card while the recording card runs', () => {
      startRide();
      beginLiveActivity();
      pushStrengthLiveActivity(
        {
          kind: 'strength',
          phase: 'set',
          exercise: 'Row',
          nextSet: null,
          restEndsAt: null,
          staleAt: 1,
        },
        'WeightTraining'
      );
      endStrengthLiveActivity();

      expect(mockNative.start).toHaveBeenCalledTimes(1);
      expect(mockNative.update).not.toHaveBeenCalled();
      expect(mockNative.end).not.toHaveBeenCalled();
    });

    it.each(['Run', 'Ride'] as const)(
      'shows the same distance and pace or speed for a %s',
      (sport) => {
        livePace.mockImplementation(
          (_speed: number, _sport: string | undefined, isMetric: boolean) => ({
            text: `5:00 ${isMetric ? '/km' : '/mi'}`,
          })
        );
        useRecordingStore.getState().startRecording(sport, 'gps');
        useRecordingStore.setState({
          startTime: Date.now() - 300_000,
          streams: {
            ...useRecordingStore.getState().streams,
            time: [0, 300],
            distance: [0, 1500],
          },
        });

        beginLiveActivity();
        const [, content] = mockNative.start.mock.calls[0] as unknown as [string, string];
        const card = JSON.parse(content);
        const notification = buildRecordingNotificationPayload(useRecordingStore.getState(), {
          translate: (_key, fallback) => fallback,
          isMetric: getIsMetric(),
          now: Date.now(),
        });

        expect(notification?.body).toBe(`${card.distanceLabel} · ${card.speedLabel}`);
        if (sport === 'Run') {
          expect(card.speedLabel).toMatch(/\/(km|mi)$/);
          expect(livePace).toHaveBeenCalledWith(5, 'Run', getIsMetric());
        } else expect(card.speedLabel).toMatch(/(km\/h|mph)$/);
      }
    );

    it('does nothing at all when the platform has no Live Activities', () => {
      mockNative.isSupported.mockReturnValue(false);
      startRide();
      beginLiveActivity();
      refreshLiveActivity();

      expect(mockNative.start).not.toHaveBeenCalled();
      expect(mockNative.update).not.toHaveBeenCalled();
    });

    it('pushes the paused status through, so the card stops counting', () => {
      startRide();
      beginLiveActivity();
      useRecordingStore.getState().pauseRecording();
      refreshLiveActivity();

      const state = JSON.parse(mockNative.update.mock.calls.at(-1)![0] as string);
      expect(state.status).toBe('paused');
      expect(state.frozenElapsedS).toBeGreaterThan(0);
    });

    it('refuses to update once the card is finished', () => {
      startRide();
      beginLiveActivity();
      finishLiveActivity();
      refreshLiveActivity();

      expect(mockNative.end).toHaveBeenCalledTimes(1);
      expect(mockNative.update).not.toHaveBeenCalled();
    });

    it('ends a stopped ride on its final figures and leaves them up for a while', () => {
      jest
        .spyOn(i18n, 't')
        .mockImplementation(((key: string) => `translated:${key}`) as unknown as typeof i18n.t);
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      startRide();
      useRecordingStore.setState({
        streams: { ...useRecordingStore.getState().streams, time: [0, 300], distance: [0, 1500] },
      });
      beginLiveActivity();
      now.mockReturnValue(1_700_000_060_000);
      useRecordingStore.getState().stopRecording();
      now.mockReturnValue(1_700_000_090_000);
      finishLiveActivity();

      expect(mockNative.end).toHaveBeenCalledTimes(1);
      const final = JSON.parse(mockNative.end.mock.calls[0][0] as unknown as string);
      expect(final.status).toBe('ended');
      expect(final.endedLabel).toBe('translated:recording.endedCard');
      // Moving time stops at the stop, not at the moment the card is ended.
      expect(final.frozenElapsedS).toBe(360);
      expect(final.distanceLabel).toBe(formatDistance(1500, getIsMetric()));
      expect(final.staleAt).toBe(1_700_000_090_000 + LIVE_ACTIVITY_ENDED_DISMISS_MS);
      now.mockRestore();
    });

    it('ends a ride dropped before it stopped at once, with nothing left to show', () => {
      startRide();
      beginLiveActivity();
      useRecordingStore.getState().reset();
      finishLiveActivity();

      expect(mockNative.end).toHaveBeenCalledTimes(1);
      expect(mockNative.end.mock.calls[0]).toEqual([null]);
    });

    it('reaps a card the app was terminated under, because nothing else will', () => {
      reapOrphanedLiveActivities();

      expect(mockNative.endAll).toHaveBeenCalledTimes(1);
    });

    it('survives a native module that throws, rather than taking the recording down', () => {
      mockNative.start.mockImplementation(() => {
        throw new Error('ActivityKit refused');
      });
      startRide();

      expect(() => beginLiveActivity()).not.toThrow();
      expect(() => refreshLiveActivity()).not.toThrow();
    });

    describe('one card on screen', () => {
      interface FakeCard {
        id: string;
        attributes: string;
        state: string;
        active: boolean;
      }

      /**
       * Scenario: a strength workout's card is up when a ride starts over it, and the
       * ride's card has gone when the next strength set is pushed.
       * Expected behaviour: the ride's card is on screen while it runs, and a strength
       * card is on screen again once the ride's has gone.
       */

      let cards: FakeCard[] = [];

      const onScreen = (): string | null => {
        const card = cards.find((c) => c.active);
        return card ? JSON.parse(card.attributes).activityType : null;
      };

      const pushStrength = () =>
        pushStrengthLiveActivity(
          {
            kind: 'strength',
            phase: 'set',
            exercise: 'Row',
            nextSet: null,
            restEndsAt: null,
            staleAt: 1,
          },
          'WeightTraining'
        );

      // Mirrors the native start: the card on screen is kept, any other is replaced.
      beforeEach(() => {
        cards = [];
        let issued = 0;
        mockNative.start.mockImplementation((attributes: string, state: string) => {
          const same = cards.find((c) => c.active && c.attributes === attributes);
          if (same) return same.id;
          cards = [{ id: `card-${++issued}`, attributes, state, active: true }];
          return cards[0].id;
        });
        mockNative.update.mockImplementation((state: string) => {
          for (const card of cards) if (card.active) card.state = state;
        });
        mockNative.end.mockImplementation((final: string | null) => {
          cards = final === null ? [] : cards.map((c) => ({ ...c, active: false, state: final }));
        });
        mockNative.endAll.mockImplementation(() => {
          cards = [];
        });
      });

      afterEach(() => {
        mockNative.start.mockReset();
        mockNative.update.mockReset();
        mockNative.end.mockReset();
        mockNative.endAll.mockReset();
      });

      it('puts the ride card on screen over a strength card, and the strength card back after', () => {
        pushStrength();
        startRide();
        beginLiveActivity();

        expect(onScreen()).toBe('Ride');

        finishLiveActivity();
        dismissEndedLiveActivity();
        pushStrength();

        expect(onScreen()).toBe('WeightTraining');
      });

      it('leaves the ride card on screen when the strength workout ends beside it', () => {
        pushStrength();
        startRide();
        beginLiveActivity();
        endStrengthLiveActivity();

        expect(onScreen()).toBe('Ride');
      });
    });
  });

  describe('live activity controls', () => {
    beforeEach(() => {
      finishLiveActivity();
      jest.clearAllMocks();
      mockControlListeners.length = 0;
      mockNative.isSupported.mockReturnValue(true);
      useRecordingStore.getState().reset();
    });

    it('pauses the ride when the card asks, so one path owns the pause', () => {
      startRide();
      installLiveActivityControls();
      mockNative.emit('pause');

      expect(useRecordingStore.getState().status).toBe('paused');
    });

    it('resumes from the card, and a toggle reads the store rather than the button', () => {
      startRide();
      installLiveActivityControls();
      mockNative.emit('pause');
      mockNative.emit('toggle');

      expect(useRecordingStore.getState().status).toBe('recording');
    });

    it('ignores a control that arrives when nothing is recording', () => {
      installLiveActivityControls();
      mockNative.emit('pause');

      expect(useRecordingStore.getState().status).toBe('idle');
    });

    it('stops listening once uninstalled', () => {
      const uninstall = installLiveActivityControls();
      uninstall();
      startRide();
      mockNative.emit('pause');

      expect(useRecordingStore.getState().status).toBe('recording');
    });
  });
});

describe('liveActivityContentState', () => {
  beforeAll(() => {
    useVariant('expo-modules-core', 1);
    useVariant('@/features/recording/lib/endRecordingSession', 1);
  });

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

    it('carries the moving seconds at the push, which a stale card freezes on', () => {
      const state = buildContentState({ ...base, status: 'recording', movingMs: 510_400 });

      expect(state.frozenElapsedS).toBe(510);
    });

    it('never exceeds the ActivityKit payload cap, whatever the track length', () => {
      const state = buildContentState({ ...base, status: 'recording', gps: track(50_000) });

      expect(contentStateBytes(state)).toBeLessThanOrEqual(CONTENT_STATE_MAX_BYTES);
      expect(state.trace!.points.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('fitContentState', () => {
    const oversize = buildContentState({ ...base, status: 'recording', gps: track(400) });

    it('drops the trace rather than the metrics when even two points will not fit', () => {
      const fitted = fitContentState(oversize, 120);

      expect(fitted.trace).toBeNull();
      expect(fitted.distanceLabel).toBe('12.4 km');
      expect(fitted.speedLabel).toBe('28.1 km/h');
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
  });
});
