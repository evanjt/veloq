/**
 * Scenario: the Start on the record entry screen answered with a countdown
 * that covered the map before the ride began.
 *
 * Expected behaviour: Start begins the recording at once and nothing runs a
 * countdown. A one-tap system entry (widget, Control, launcher shortcut) still
 * lands on the recording screen idle with its Start button, so a pocket tap
 * records nothing, and the athlete begins with one more tap.
 */

import { act, renderHook } from '@testing-library/react-native';

import { useInitRecordingEffect } from '@/features/recording/hooks/useInitRecordingEffect';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { canStartAfterScopeWarning } from '@/features/recording/lib/armCountdown';
import type { RecordingStatus } from '@/features/recording/types';
import { screenRecordingMode } from '@/features/recording/lib/recordingModes';
import type { ActivityType } from '@/features/activity';

const started = () => useRecordingStore.getState().startRecording as jest.Mock;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(useRecordingStore.getState(), 'startRecording').mockImplementation(jest.fn());
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the entry screen Start', () => {
  it('begins the recording on arrival, with no wait', async () => {
    await renderHook(() => useInitRecordingEffect('idle', 'Ride', undefined, true, 'entry'));
    expect(started()).toHaveBeenCalledTimes(1);
    expect(started()).toHaveBeenCalledWith('Ride', 'gps', undefined);
  });

  it('begins once after the athlete continues past the missing-scope warning', async () => {
    const { rerender } = await renderHook(
      ({ recordingWithoutScope }: { recordingWithoutScope: boolean }) =>
        useInitRecordingEffect(
          'idle',
          'Ride',
          undefined,
          canStartAfterScopeWarning(false, 'no_permission', recordingWithoutScope),
          'entry'
        ),
      { initialProps: { recordingWithoutScope: false } }
    );
    expect(started()).not.toHaveBeenCalled();

    await rerender({ recordingWithoutScope: true });
    expect(started()).toHaveBeenCalledTimes(1);

    await rerender({ recordingWithoutScope: true });
    await act(() => jest.advanceTimersByTime(10_000));
    expect(started()).toHaveBeenCalledTimes(1);
  });
});

describe('the picker path', () => {
  vaultIt('begins on arrival', async () => {
    await renderHook(() => useInitRecordingEffect('idle', 'Ride', undefined, true, undefined));
    expect(started()).toHaveBeenCalledWith('Ride', 'gps', undefined);
  });
});

describe('a one-tap system entry', () => {
  it('records nothing however long the screen stays open', async () => {
    await renderHook(() => useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart'));
    await act(() => jest.advanceTimersByTime(10_000));
    expect(started()).not.toHaveBeenCalled();
  });

  it('begins once, under the sport held now, when the athlete taps Start', async () => {
    const { result } = await renderHook(() =>
      useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart')
    );
    await act(() => result.current.startNow());
    await act(() => result.current.startNow());
    expect(started()).toHaveBeenCalledTimes(1);
  });
});

describe('nothing begins that is not allowed to', () => {
  it('does nothing for an athlete who cannot record', async () => {
    await renderHook(() => useInitRecordingEffect('idle', 'Ride', undefined, false, 'entry'));
    await act(() => jest.advanceTimersByTime(10_000));
    expect(started()).not.toHaveBeenCalled();
  });

  it('does nothing when a recording is already under way', async () => {
    await renderHook(() => useInitRecordingEffect('recording', 'Ride', undefined, true, 'entry'));
    expect(started()).not.toHaveBeenCalled();
  });
});

describe('liveScreenBeneathReviewStartsNoRide', () => {
  // Scenario: a recording screen mounts on a ride already under way (the return
  // pill, a relaunch, a notification tap), the review is pushed over it, and
  // discard or save resets the store to idle.
  //
  // Expected behaviour: the screen decided its ride at mount, so the idle that
  // follows starts nothing.

  describe('a recording screen that mounted on a ride under way', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      useRecordingStore.getState().reset();
      jest.spyOn(useRecordingStore.getState(), 'startRecording').mockImplementation(jest.fn());
    });

    afterEach(() => jest.restoreAllMocks());

    const mount = (initial: RecordingStatus) =>
      renderHook(
        ({ status }: { status: RecordingStatus }) => useInitRecordingEffect(status, 'Ride'),
        { initialProps: { status: initial } }
      );

    it.each<RecordingStatus>(['recording', 'paused', 'stopped'])(
      'starts no ride when the store goes idle after mounting %s',
      async (initial) => {
        const { rerender } = await mount(initial);

        await rerender({ status: 'idle' });

        expect(started()).not.toHaveBeenCalled();
      }
    );

    it('still starts a ride on a screen that mounts idle', async () => {
      await mount('idle');

      expect(started()).toHaveBeenCalledTimes(1);
    });

    it('does not start a second ride when the screen it started goes idle again', async () => {
      const { rerender } = await mount('idle');
      await rerender({ status: 'recording' });
      await rerender({ status: 'idle' });

      expect(started()).toHaveBeenCalledTimes(1);
    });
  });
});

// A spy on the state object is copied into every later state, so restoring
// mocks does not bring the real action back. It is put back by hand.
const realStartRecording = useRecordingStore.getState().startRecording;

describe('sportChangesBeforeTheRideStarts', () => {
  // Scenario: the sport can be changed at any time, before, during or after the
  // recording, so a wrong pick never costs the ride. Before was the one moment
  // that did not work: `changeActivityType` returned early while the status was
  // `idle`, and a one-tap entry is idle on the recording screen.
  //
  // Expected behaviour: a tap on the Ride widget that the athlete meant as Run
  // can be corrected before Start is pressed, and the ride that then starts
  // is a Run.

  beforeEach(() => {
    jest.useFakeTimers();
    useRecordingStore.getState().reset();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('the sport before the ride starts', () => {
    it('changes while the store is idle, which is every moment before a start', () => {
      useRecordingStore.getState().changeActivityType('Run');
      expect(useRecordingStore.getState().activityType).toBe('Run');
    });

    it('still changes on a stopped recording, which the review screen re-picks from', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().stopRecording();
      useRecordingStore.getState().changeActivityType('Run');
      expect(useRecordingStore.getState().activityType).toBe('Run');
    });

    describe('with a one-tap entry idle', () => {
      const idle = () =>
        renderHook(() => useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart'));

      it('starts the sport chosen on the screen, not the one tapped', async () => {
        jest.spyOn(useRecordingStore.getState(), 'startRecording').mockImplementation(jest.fn());
        const { result } = await idle();
        await act(() => {
          useRecordingStore.getState().changeActivityType('Run');
          result.current.startNow();
        });
        expect(started()).toHaveBeenCalledWith('Run', 'gps', undefined);
      });

      it('starts the sport tapped when nothing was chosen', async () => {
        jest.spyOn(useRecordingStore.getState(), 'startRecording').mockImplementation(jest.fn());
        const { result } = await idle();
        await act(() => result.current.startNow());
        expect(started()).toHaveBeenCalledWith('Ride', 'gps', undefined);
      });

      vaultIt('records the sport actually started as the recent one', async () => {
        jest.spyOn(useRecordingStore.getState(), 'startRecording').mockImplementation(jest.fn());
        const {
          useRecordingPreferences,
        } = require('@/features/recording/stores/RecordingPreferencesStore');
        const addRecent = jest
          .spyOn(useRecordingPreferences.getState(), 'addRecentType')
          .mockImplementation(jest.fn());
        const { result } = await idle();
        await act(() => {
          useRecordingStore.getState().changeActivityType('Run');
          result.current.startNow();
        });
        expect(addRecent).toHaveBeenCalledWith('Run');
      });
    });

    describe('the recording mode', () => {
      beforeEach(() => useRecordingStore.setState({ startRecording: realStartRecording }));

      const idleAs = (tapped: ActivityType) =>
        renderHook(() => useInitRecordingEffect('idle', tapped, undefined, true, 'quickstart'));

      it.each([
        ['Ride', 'VirtualRide', 'indoor'],
        ['VirtualRide', 'Ride', 'gps'],
        ['Run', 'Treadmill', 'indoor'],
        ['Ride', 'Yoga', 'manual'],
        ['Ride', null, 'gps'],
      ] as const)('idle as %s and changed to %s starts in %s', async (tapped, chosen, mode) => {
        const { result } = await idleAs(tapped);
        await act(() => {
          if (chosen) useRecordingStore.getState().changeActivityType(chosen);
          result.current.startNow();
        });
        expect(useRecordingStore.getState().mode).toBe(mode);
        expect(useRecordingStore.getState().activityType).toBe(chosen ?? tapped);
      });
    });
  });

  describe('a sport chosen and then abandoned', () => {
    beforeEach(() => useRecordingStore.setState({ startRecording: realStartRecording }));

    it('does not carry into the next entry', async () => {
      const first = await renderHook(() =>
        useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart')
      );
      await act(() => {
        useRecordingStore.getState().changeActivityType('VirtualRide');
      });
      await first.unmount();

      expect(useRecordingStore.getState().activityType).toBeNull();

      const second = await renderHook(() =>
        useInitRecordingEffect('idle', 'Run', undefined, true, 'quickstart')
      );
      await act(() => second.result.current.startNow());
      expect(useRecordingStore.getState().activityType).toBe('Run');
      expect(useRecordingStore.getState().mode).toBe('gps');
    });

    it('does not carry into a second screen opened over the first', async () => {
      const first = await renderHook(() =>
        useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart')
      );
      await act(() => {
        useRecordingStore.getState().changeActivityType('VirtualRide');
      });

      const second = await renderHook(() =>
        useInitRecordingEffect('idle', 'Run', undefined, true, 'quickstart')
      );
      await act(() => useRecordingStore.getState().changeActivityType('Treadmill'));
      // The first screen going must not undo the choice made on the second.
      await first.unmount();
      await act(() => second.result.current.startNow());

      expect(useRecordingStore.getState().activityType).toBe('Treadmill');
      expect(useRecordingStore.getState().mode).toBe('indoor');
    });

    vaultIt(
      'starts the sport tapped on a second screen when nothing was chosen there',
      async () => {
        const first = await renderHook(() =>
          useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart')
        );
        await act(() => {
          useRecordingStore.getState().changeActivityType('VirtualRide');
        });

        const second = await renderHook(() =>
          useInitRecordingEffect('idle', 'Run', undefined, true, 'quickstart')
        );
        await act(() => second.result.current.startNow());

        expect(useRecordingStore.getState().activityType).toBe('Run');
        await first.unmount();
      }
    );

    it('hands the choice back to the screen underneath when the one over it goes', async () => {
      const first = await renderHook(() =>
        useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart')
      );
      const second = await renderHook(() =>
        useInitRecordingEffect('idle', 'Run', undefined, true, 'quickstart')
      );
      await second.unmount();

      await act(() => useRecordingStore.getState().changeActivityType('VirtualRide'));
      await first.unmount();

      expect(useRecordingStore.getState().activityType).toBeNull();
    });

    it('starts the sport tapped in the picker over a sport left held', async () => {
      useRecordingStore.getState().changeActivityType('VirtualRide');
      await renderHook(() => useInitRecordingEffect('idle', 'Run', undefined, true, undefined));

      expect(useRecordingStore.getState().activityType).toBe('Run');
      expect(useRecordingStore.getState().mode).toBe('gps');
    });

    it.each(['recording', 'paused', 'stopped'] as const)(
      'keeps the sport of a %s ride the screen opens onto',
      async (status) => {
        useRecordingStore.getState().startRecording('VirtualRide', 'indoor');
        useRecordingStore.setState({ status });
        const view = await renderHook(() =>
          useInitRecordingEffect(status, 'Ride', undefined, true, 'quickstart')
        );
        await view.unmount();

        expect(useRecordingStore.getState().activityType).toBe('VirtualRide');
      }
    );

    it('clears a sport picked after the ride this screen started was saved', async () => {
      const view = await renderHook(() =>
        useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart')
      );
      await act(() => view.result.current.startNow());
      await act(() => {
        useRecordingStore.getState().reset();
        useRecordingStore.getState().changeActivityType('VirtualRide');
      });
      await view.unmount();

      expect(useRecordingStore.getState().activityType).toBeNull();
    });

    it('leaves a ride that started alone when the screen goes', async () => {
      const view = await renderHook(() =>
        useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart')
      );
      await act(() => view.result.current.startNow());
      await view.unmount();

      expect(useRecordingStore.getState().activityType).toBe('Ride');
      expect(useRecordingStore.getState().status).toBe('recording');
    });
  });

  describe('the layout the recording screen draws', () => {
    it('follows the sport chosen before the start, not the route param', () => {
      expect(
        screenRecordingMode({ status: 'idle', mode: null, activityType: 'VirtualRide' }, 'Ride')
      ).toBe('indoor');
      expect(
        screenRecordingMode({ status: 'idle', mode: null, activityType: 'Yoga' }, 'Ride')
      ).toBe('manual');
    });

    vaultIt('uses the route param before anything is in the store', () => {
      expect(
        screenRecordingMode({ status: 'idle', mode: null, activityType: null }, 'Treadmill')
      ).toBe('indoor');
    });

    it('keeps the mode the ride started in once it is under way', () => {
      for (const status of ['recording', 'paused', 'stopped'] as const) {
        expect(
          screenRecordingMode({ status, mode: 'gps', activityType: 'VirtualRide' }, 'Ride')
        ).toBe('gps');
      }
    });
  });
});
