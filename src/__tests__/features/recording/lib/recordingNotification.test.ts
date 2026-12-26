import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import {
  TRACE_POINT_CAP,
  decimateTrace,
  buildRecordingNotificationPayload,
  applyRecordingNotificationAction,
  parsePendingAction,
  buildStrengthNotificationPayload,
  buildHeldStrengthPayload,
  type StrengthNotificationNames,
} from '@/features/recording/lib/recordingNotification';
import { formatRecordingSpeed } from '@/features/recording/lib/formatRecordingSpeed';
import { FfiFocusPhase, FfiWeightUnit, type FfiFocusSet, type FfiFocusState } from 'veloqrs';
import { focusList, focusNames, focusSetText } from '@/features/recording/lib/strengthFocus';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/features/recording/lib/storage/recordingBackup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingBackup',
    [
      () => ({
        buildRecordingBackup: jest.fn(() => ({ startTime: 1 })),
        saveRecordingBackup: jest.fn(),
        clearRecordingBackup: jest.fn(),
      }),
      () => jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
    ]
  )
);

jest.mock('expo-modules-core', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-modules-core',
    [
      () => jest.requireActual('expo-modules-core'),
      () => ({
        ...jest.requireActual('expo-modules-core'),
        requireOptionalNativeModule: (name: string) =>
          name === 'VeloqRecordingNotification'
            ? { nameChannel: (...args: unknown[]) => mockNameChannel(...args) }
            : null,
      }),
    ],
    1
  )
);

jest.mock('@/features/recording/lib/endRecordingSession', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/endRecordingSession',
    [
      () => jest.requireActual('@/features/recording/lib/endRecordingSession'),
      () => ({
        endRecordingSession: jest.fn(),
      }),
    ],
    1
  )
);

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

const translateStrengthNotification = (
  _key: string,
  fallback: string,
  values: Record<string, string | number> = {}
) => fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]));

function set(overrides: Partial<FfiFocusSet> = {}): FfiFocusSet {
  return {
    exerciseCategory: 28,
    exerciseName: 1,
    setNumber: 2,
    setCount: 3,
    reps: 8,
    weightKg: 40,
    displayWeight: 40,
    weightUnit: FfiWeightUnit.Kilogram,
    weightStep: 2.5,
    weightDownKg: 37.5,
    weightUpKg: 42.5,
    warmUp: false,
    ...overrides,
  } as FfiFocusSet;
}

function unloaded(): FfiFocusSet {
  const { reps: _reps, weightKg: _kg, displayWeight: _shown, ...rest } = set();
  return rest;
}

const names: StrengthNotificationNames = {
  current: 'Squat',
  previous: null,
  next: 'Row',
};

function without(state: FfiFocusState, key: 'previous' | 'current'): FfiFocusState {
  const { [key]: _omitted, ...rest } = state;
  return rest as FfiFocusState;
}

function state(overrides: Partial<FfiFocusState>): FfiFocusState {
  return { phase: FfiFocusPhase.Set, current: set(), ...overrides } as FfiFocusState;
}

const mockNameChannel = jest.fn();

afterAll(settleVariants);

describe('recordingNotification', () => {
  beforeAll(() => {
    useVariant('@/features/recording/lib/storage/recordingBackup', 0);
    useVariant('expo-modules-core', 0);
    useVariant('@/features/recording/lib/endRecordingSession', 0);
  });

  describe('recordingNotification', () => {
    beforeAll(() => {
      useVariant('@/features/recording/lib/storage/recordingBackup', 0);
    });

    /**
     * Scenario: a rider records with the app in the background, where the only
     * surface left is the foreground-service notification Android keeps up.
     *
     * Expected behaviour: that notification carries the ride, not a fixed string,
     * and its pause, lap and stop buttons drive the same store the screen does.
     */

    /** WCAG 2.2 AA for a graphical object, which is what the trace on the card is. */

    describe('decimateTrace', () => {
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
       * A start Android refuses leaves no service notification to replace, so the payload
       * names a channel of its own and the clock, Pause and Finish still reach the shade.
       */
      it('names a channel of its own for when no service holds a notification', () => {
        const payload = buildRecordingNotificationPayload(stateWith(), {
          translate,
          isMetric: true,
          now: NOW,
        });
        expect(payload!.ownChannel).toBe('recording.backgroundNotificationTitle');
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

      it('applies when the phone clock was set after the notification was posted', () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        const { sessionId, startTime } = useRecordingStore.getState();
        const posted = buildRecordingNotificationPayload(stateWith({ sessionId, startTime }), {
          translate,
          isMetric: true,
          now: NOW,
        })!.session;

        // A step of the phone clock moves the ride's start and leaves the ride the same.
        useRecordingStore.setState({ startTime: startTime! + 5_000 });
        applyRecordingNotificationAction('pause', posted);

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

      /// The receiver stamps the moment of the press, because the line may be drained minutes later.
      it('reads the moment of the press from a third field', () => {
        expect(parsePendingAction('1800000000\tfinishLift\t1800000240000')).toEqual({
          action: 'finishLift',
          session: 1_800_000_000,
          pressedAt: 1_800_000_240_000,
        });
      });
    });
  });

  describe('strengthNotification', () => {
    beforeAll(() => {
      useVariant('@/features/recording/lib/storage/recordingBackup', 1);
    });

    /**
     * Scenario: a strength session runs with the phone locked. The notification is
     * the only surface, so it carries the engine's focus state.
     *
     * Expected behaviour: a rest counts down to the engine's `restEndsAt` and names the next set, a
     * set shows the set and no countdown, a finished session clears the notification.
     */

    /** A set with no reps and no weight, as the engine answers an unplanned one. */

    /** The state with an optional field absent, as the engine answers it. */

    describe('buildStrengthNotificationPayload', () => {
      it('counts a timed rest down to the end the engine gives and names the next set', () => {
        const payload = buildStrengthNotificationPayload(
          state({
            phase: FfiFocusPhase.Rest,
            restStartedAt: 1_000,
            restSecs: 90,
            restEndsAt: 1_090,
          }),
          names,
          { translate: translateStrengthNotification, session: 7, nowMs: 1_010_000 }
        );
        expect(payload).toMatchObject({
          running: true,
          countdown: true,
          chronometerBase: 1_090_000,
          ownChannel: 'Weight Training',
          actions: [{ id: 'finishLift', label: 'Finish' }],
          session: 7,
        });
        // The end of the rest is the scheduled alert's, so no pulse is asked of the module.
        expect(payload).not.toHaveProperty('vibrateAt');
        expect(payload?.body).toBe('Next: Squat · Set 2 of 3 · 8 × 40 kg');
      });

      it('counts an untimed rest up from its start and does not vibrate', () => {
        const payload = buildStrengthNotificationPayload(
          state({ phase: FfiFocusPhase.Rest, restStartedAt: 1_000 }),
          names,
          { translate: translateStrengthNotification, session: 7, nowMs: 1_010_000 }
        );
        expect(payload).toMatchObject({
          running: true,
          countdown: false,
          chronometerBase: 1_000_000,
        });
      });

      it('shows a set with no countdown', () => {
        const payload = buildStrengthNotificationPayload(state({}), names, {
          translate: translateStrengthNotification,
          session: 7,
          nowMs: 1_010_000,
        });
        expect(payload).toMatchObject({
          title: 'Squat',
          body: 'Set 2 of 3 · 8 × 40 kg',
          running: false,
          countdown: false,
        });
      });

      // A lift can be ended from the shade, so a press on Finish does what Finish on the screen does.
      it('carries Finish while the lift runs, in a rest and in a set', () => {
        const options = { translate: translateStrengthNotification, session: 7, nowMs: 0 };
        for (const phase of [FfiFocusPhase.Set, FfiFocusPhase.Rest]) {
          expect(
            buildStrengthNotificationPayload(state({ phase }), names, options)?.actions
          ).toEqual([{ id: 'finishLift', label: 'Finish' }]);
        }
      });

      it('says a service kept up after a pause or a stop is not recording, with no buttons', () => {
        const options = { translate: translateStrengthNotification, session: 7 };
        const paused = buildHeldStrengthPayload('paused', options);
        const review = buildHeldStrengthPayload('review', options);

        expect(paused).toMatchObject({ held: true, status: 'paused', running: false, actions: [] });
        expect(paused.body).toBe('Paused on your watch');
        expect(review).toMatchObject({ held: true, status: 'paused', running: false, actions: [] });
        expect(review.body).toBe('Review activity');
        // No channel of its own: with no service to speak for, nothing is posted.
        expect(paused).not.toHaveProperty('ownChannel');
      });

      it('clears when the session is finished or has no current set', () => {
        const options = { translate: translateStrengthNotification, session: 7, nowMs: 0 };
        expect(
          buildStrengthNotificationPayload(
            without(state({ phase: FfiFocusPhase.Finished }), 'current'),
            names,
            options
          )
        ).toBeNull();
        expect(buildStrengthNotificationPayload(null, names, options)).toBeNull();
      });
    });

    describe('focusSetText', () => {
      it('leaves out an unset weight and unset reps', () => {
        expect(focusSetText(unloaded(), translateStrengthNotification)).toBe('Set 2 of 3');
      });

      it('names a warm-up as a warm-up with no set number', () => {
        const warm = { ...unloaded(), warmUp: true };
        expect(focusSetText(warm, translateStrengthNotification)).toBe('Warm-up');
      });
    });

    describe('focusNames', () => {
      it('reads the neighbours around the current exercise from the session', () => {
        const session = {
          currentExercise: 1,
          exercises: [{ displayName: 'Squat' }, { displayName: 'Row' }, { displayName: 'Press' }],
        };
        expect(focusNames(session as never)).toEqual({
          current: 'Row',
          previous: 'Squat',
          next: 'Press',
        });
      });

      it('gives no names without a current exercise', () => {
        expect(focusNames({ currentExercise: undefined, exercises: [] } as never)).toEqual({
          current: '',
          previous: null,
          next: null,
        });
      });
    });

    describe('focusList', () => {
      const exercise = (displayName: string, done: boolean[]) => ({
        displayName,
        sets: done.map((isDone) => ({ done: isDone })),
      });

      it('lists every exercise in session order with its sets done, warm-ups counted, and marks the one in hand', () => {
        const session = {
          currentExercise: 1,
          exercises: [
            exercise('Squat', [true, true, false]),
            exercise('Row', [false, false]),
            exercise('Press', [true]),
          ],
        };
        expect(focusList(session as never)).toEqual([
          { exercise: 0, name: 'Squat', setsDone: 2, setCount: 3, set: 2, current: false },
          { exercise: 1, name: 'Row', setsDone: 0, setCount: 2, set: 0, current: true },
          { exercise: 2, name: 'Press', setsDone: 1, setCount: 1, set: 0, current: false },
        ]);
      });

      it('points a tap at the first set still to do, or the first set when all are done', () => {
        const session = {
          currentExercise: undefined,
          exercises: [exercise('Squat', [true, false, true, false]), exercise('Row', [true, true])],
        };
        const rows = focusList(session as never);
        expect(rows.map((row) => row.set)).toEqual([1, 0]);
        expect(rows.every((row) => !row.current)).toBe(true);
      });

      it('gives no rows for a session with no exercises', () => {
        expect(focusList({ currentExercise: undefined, exercises: [] } as never)).toEqual([]);
      });
    });
  });
});
