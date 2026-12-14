import { Alert } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useSectionCreation } from '@/features/maps/hooks/useSectionCreation';
import { useSectionTrim } from '@/features/routes/hooks/useSectionTrim';
import { getEngine } from '@/shared/native/engine';
import type { FrequentSection } from '@/types';
import { stubHardwareBack, type HardwareBack } from '@/__tests__/__shared__/hardwareBack';
import { submitSectionCreation } from '@/features/maps/lib/submitSectionCreation';
import { latLngsFromFlat, placeablePoints } from '@/shared/geo/polyline';
import * as haptics from '@/shared/ui/haptics';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ invalidateQueries: jest.fn() }),
    }),
    () => jest.requireActual('@tanstack/react-query'),
  ])
);

jest.mock('@/shared/ui/haptics', () => ({
  selection: jest.fn(),
  light: jest.fn(),
  medium: jest.fn(),
  success: jest.fn(),
}));

let back: HardwareBack;

const track = [
  { latitude: -33.87, longitude: 151.2 },
  { latitude: -33.871, longitude: 151.201 },
  { latitude: -33.872, longitude: 151.202 },
];

const mockedHaptics = haptics as jest.Mocked<typeof haptics>;

function renderCreation(creationMode = true) {
  return renderHook(() =>
    useSectionCreation({
      creationMode,
      externalCreationState: undefined,
      validCoordinates: track,
    })
  );
}

function expectNoHaptic() {
  expect(mockedHaptics.selection).not.toHaveBeenCalled();
  expect(mockedHaptics.light).not.toHaveBeenCalled();
  expect(mockedHaptics.medium).not.toHaveBeenCalled();
  expect(mockedHaptics.success).not.toHaveBeenCalled();
}

const ORIGIN_LAT = -33.87;

const ORIGIN_LNG = 151.2;

const METRES_PER_DEG_LAT = 111_195;

const METRES_PER_DEG_LNG = METRES_PER_DEG_LAT * Math.cos((ORIGIN_LAT * Math.PI) / 180);

const LEG_VERTICES = 100;

const SPACING_M = 10;

function at(northM: number, eastM: number) {
  return {
    latitude: ORIGIN_LAT + northM / METRES_PER_DEG_LAT,
    longitude: ORIGIN_LNG + eastM / METRES_PER_DEG_LNG,
  };
}

const outbound = Array.from({ length: LEG_VERTICES }, (_, i) => at(i * SPACING_M, 0));

const returnLeg = Array.from({ length: LEG_VERTICES }, (_, j) =>
  at((LEG_VERTICES - 1 - j) * SPACING_M, 1)
);

const outAndBack = [...outbound, ...returnLeg];

function returnIndexBeside(outboundIndex: number) {
  return LEG_VERTICES + (LEG_VERTICES - 1 - outboundIndex);
}

function renderCreationSectionCreationSnap(track: { latitude: number; longitude: number }[]) {
  return renderHook(() =>
    useSectionCreation({
      creationMode: true,
      externalCreationState: undefined,
      validCoordinates: track,
    })
  );
}

async function tap(
  result: { current: ReturnType<typeof useSectionCreation> },
  point: { latitude: number; longitude: number }
) {
  await act(() => {
    result.current.handleCreationTap(point.longitude, point.latitude);
  });
}

afterAll(settleVariants);

describe('backEndsEditModes', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-i18next', 0);
    useVariant('@tanstack/react-query', 0);
  });

  /**
   * Scenario: the athlete is drawing a section on an activity map, trimming a
   * section's bounds or renaming a section or route in its hero, and presses
   * back.
   *
   * Expected behaviour: back does what the mode's own Cancel does and the screen
   * stays. Back is left alone outside the mode, and a trim whose save is in
   * flight, where Cancel is disabled, is not ended by back either.
   */

  beforeEach(() => {
    back = stubHardwareBack();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    back.restore();
    jest.restoreAllMocks();
  });

  describe('section creation', () => {
    async function renderCreation(creationMode: boolean) {
      const onCreationCancelled = jest.fn();
      const hook = await renderHook(() =>
        useSectionCreation({
          creationMode,
          externalCreationState: undefined,
          validCoordinates: track,
          onCreationCancelled,
        })
      );
      return { hook, onCreationCancelled };
    }

    it('cancels creation and drops the picks on back', async () => {
      const { hook, onCreationCancelled } = await renderCreation(true);
      await act(() => {
        hook.result.current.handleCreationTap(151.2, -33.87);
      });
      expect(hook.result.current.startIndex).toBe(0);

      await act(() => {
        expect(back.press()).toBe(true);
      });

      expect(onCreationCancelled).toHaveBeenCalledTimes(1);
      expect(hook.result.current.startIndex).toBeNull();
    });

    vaultIt('leaves back alone outside creation', async () => {
      const { onCreationCancelled } = await renderCreation(false);

      expect(back.press()).toBe(false);
      expect(onCreationCancelled).not.toHaveBeenCalled();
    });
  });

  describe('section trim', () => {
    const section = {
      id: 'ridge',
      polyline: Array.from({ length: 20 }, (_, i) => ({
        lat: 46 + i * 0.0001,
        lng: 7,
      })),
      distanceMeters: 400,
    } as unknown as FrequentSection;

    function renderTrim() {
      return renderHook(() => useSectionTrim(section, jest.fn(), false));
    }

    it('ends trim mode on back, the way Cancel does', async () => {
      const hook = await renderTrim();
      expect(back.press()).toBe(false);

      await act(() => hook.result.current.startTrim());
      await act(() => {
        expect(back.press()).toBe(true);
      });

      expect(hook.result.current.isTrimming).toBe(false);
      expect(back.press()).toBe(false);
    });

    it('holds trim mode on back while the save is in flight', async () => {
      let finish: (departed: unknown[]) => void = () => {};
      (getEngine as jest.Mock).mockReturnValue({
        runSectionBoundsEdit: jest.fn(() => new Promise((resolve) => (finish = resolve))),
      });
      const hook = await renderTrim();
      await act(() => hook.result.current.startTrim());
      await act(() => hook.result.current.setTrimEnd(10));
      await act(() => {
        void hook.result.current.confirmTrim();
      });
      expect(hook.result.current.isSaving).toBe(true);

      await act(() => {
        expect(back.press()).toBe(true);
      });
      expect(hook.result.current.isTrimming).toBe(true);

      await act(async () => {
        finish([]);
      });
      expect(hook.result.current.isTrimming).toBe(false);
    });
  });
});

describe('sectionCreationHaptics', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('react-i18next', 1);
    useVariant('@tanstack/react-query', 1);
  });

  /**
   * Scenario: an athlete places the start and end anchors on the activity map and confirms.
   * Expected behaviour: each placed anchor is one medium impact, nothing else in the hook
   * vibrates, and a create that committed is the only thing that fires success.
   */

  beforeEach(() => jest.clearAllMocks());

  describe('useSectionCreation haptics', () => {
    vaultIt('fires one medium impact per anchor and none for a tap after complete', async () => {
      const { result } = await renderCreation();

      await act(() => {
        result.current.handleCreationTap(151.2, -33.87);
      });
      expect(mockedHaptics.medium).toHaveBeenCalledTimes(1);

      await act(() => {
        result.current.handleCreationTap(151.202, -33.872);
      });
      expect(mockedHaptics.medium).toHaveBeenCalledTimes(2);
      expect(result.current.creationState).toBe('complete');

      await act(() => {
        expect(result.current.handleCreationTap(151.201, -33.871)).toBe(false);
      });
      expect(mockedHaptics.medium).toHaveBeenCalledTimes(2);
      expect(mockedHaptics.success).not.toHaveBeenCalled();
    });

    vaultIt('fires the end anchor impact when the end lands before the start', async () => {
      const { result } = await renderCreation();

      await act(() => {
        result.current.handleCreationTap(151.202, -33.872);
      });
      await act(() => {
        result.current.handleCreationTap(151.2, -33.87);
      });

      expect(result.current.startIndex).toBe(0);
      expect(mockedHaptics.medium).toHaveBeenCalledTimes(2);
    });

    vaultIt('fires nothing for a tap outside creation mode', async () => {
      const { result } = await renderCreation(false);

      await act(() => {
        expect(result.current.handleCreationTap(151.2, -33.87)).toBe(false);
      });

      expectNoHaptic();
    });

    vaultIt('fires nothing for a tap with no route coordinates', async () => {
      const { result } = await renderHook(() =>
        useSectionCreation({
          creationMode: true,
          externalCreationState: undefined,
          validCoordinates: [],
        })
      );

      await act(() => {
        expect(result.current.handleCreationTap(151.2, -33.87)).toBe(false);
      });

      expectNoHaptic();
    });

    vaultIt('fires nothing on cancel or reset', async () => {
      const onCreationCancelled = jest.fn();
      const { result } = await renderHook(() =>
        useSectionCreation({
          creationMode: true,
          externalCreationState: undefined,
          validCoordinates: track,
          onCreationCancelled,
        })
      );

      await act(() => {
        result.current.handleCreationReset();
      });
      await act(() => {
        result.current.handleCreationCancel();
      });

      expect(onCreationCancelled).toHaveBeenCalledTimes(1);
      expectNoHaptic();
    });
  });

  describe('submitSectionCreation', () => {
    const selected = { startIndex: 2, endIndex: 9 };
    const activity = { id: 'a1', sportType: 'Ride' };

    function setup(createSection: jest.Mock) {
      const calls: string[] = [];
      const setters = {
        setMode: jest.fn((on: boolean) => calls.push(`mode:${on}`)),
        setState: jest.fn((state: string | undefined) => calls.push(`state:${state}`)),
        setError: jest.fn((error: unknown) =>
          calls.push(`error:${error === null ? 'null' : 'set'}`)
        ),
      };
      mockedHaptics.success.mockImplementation(() => {
        calls.push('success');
      });
      return { calls, setters, createSection };
    }

    it('fires success once, after the create resolved, and leaves creation mode', async () => {
      const { calls, setters, createSection } = setup(
        jest.fn(async () => {
          calls.push('created');
        })
      );

      await submitSectionCreation({
        result: selected,
        activity,
        createSection,
        translate: (key) => key,
        ...setters,
      });

      expect(createSection).toHaveBeenCalledWith({
        startIndex: 2,
        endIndex: 9,
        sourceActivityId: 'a1',
        sportType: 'Ride',
      });
      expect(mockedHaptics.success).toHaveBeenCalledTimes(1);
      expect(calls.indexOf('created')).toBeLessThan(calls.indexOf('success'));
      expect(setters.setMode).toHaveBeenCalledWith(false);
      expect(setters.setState).toHaveBeenLastCalledWith(undefined);
    });

    it('fires nothing and sets the error state when the create rejects', async () => {
      const failure = new Error('engine said no');
      const { setters, createSection } = setup(jest.fn().mockRejectedValue(failure));

      await submitSectionCreation({
        result: selected,
        activity,
        createSection,
        translate: (key) => `t:${key}`,
        ...setters,
      });

      expectNoHaptic();
      expect(setters.setMode).not.toHaveBeenCalled();
      expect(setters.setState).toHaveBeenLastCalledWith('error');
      expect(setters.setError).toHaveBeenLastCalledWith({
        message: 't:routes.sectionCreationFailed',
        technicalDetails: 'engine said no',
        activityId: 'a1',
        indices: { start: 2, end: 9 },
      });
    });

    vaultIt('creates nothing and fires nothing without an activity', async () => {
      const { setters, createSection } = setup(jest.fn());

      await submitSectionCreation({
        result: selected,
        activity: undefined,
        createSection,
        translate: (key) => key,
        ...setters,
      });

      expect(createSection).not.toHaveBeenCalled();
      expectNoHaptic();
    });
  });
});

describe('sectionCreationSnap', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('react-i18next', 1);
    useVariant('@tanstack/react-query', 1);
  });

  /**
   * Scenario: an athlete taps two anchors on a track that retraces its own ground, so each tap
   * sits within GPS noise of both the outbound and the return pass.
   * Expected behaviour: the start snaps to the nearest vertex, and the end snaps to whichever
   * pass keeps the section shortest, so the section never runs over the turnaround and back.
   */

  describe('useSectionCreation snap on a retraced track', () => {
    it('keeps the end on the outbound pass when the tap sits nearer the return pass', async () => {
      const { result } = await renderCreationSectionCreationSnap(outAndBack);

      await tap(result, at(20 * SPACING_M, 0));
      await tap(result, at(40 * SPACING_M, 0.6));

      expect(result.current.startIndex).toBe(20);
      expect(result.current.endIndex).toBe(40);
      expect(result.current.sectionDistance).toBeCloseTo(200, 0);
    });

    it('keeps the section on the return pass when the start is tapped there', async () => {
      const { result } = await renderCreationSectionCreationSnap(outAndBack);

      await tap(result, at(60 * SPACING_M, 0.6));
      expect(result.current.startIndex).toBe(returnIndexBeside(60));

      await tap(result, at(80 * SPACING_M, 0.4));

      expect(result.current.startIndex).toBe(returnIndexBeside(80));
      expect(result.current.endIndex).toBe(returnIndexBeside(60));
      expect(result.current.sectionDistance).toBeCloseTo(200, 0);
    });

    it('still swaps when the end is tapped before the start on the same pass', async () => {
      const { result } = await renderCreationSectionCreationSnap(outAndBack);

      await tap(result, at(50 * SPACING_M, 0));
      await tap(result, at(30 * SPACING_M, 0.6));

      expect(result.current.startIndex).toBe(30);
      expect(result.current.endIndex).toBe(50);
    });

    it('snaps to the nearest vertex on a track that never retraces', async () => {
      const { result } = await renderCreationSectionCreationSnap(outbound);

      await tap(result, at(60 * SPACING_M + 3, 4));
      await tap(result, at(30 * SPACING_M - 2, -5));

      expect(result.current.startIndex).toBe(30);
      expect(result.current.endIndex).toBe(60);
      expect(result.current.sectionDistance).toBeCloseTo(300, 0);
    });

    it('takes the nearest pass for the end when the other pass is beyond the tolerance', async () => {
      const farReturn = Array.from({ length: LEG_VERTICES }, (_, j) =>
        at((LEG_VERTICES - 1 - j) * SPACING_M, 200)
      );
      const { result } = await renderCreationSectionCreationSnap([...outbound, ...farReturn]);

      await tap(result, at(20 * SPACING_M, 0));
      await tap(result, at(40 * SPACING_M, 199));

      expect(result.current.startIndex).toBe(20);
      expect(result.current.endIndex).toBe(returnIndexBeside(40));
    });
  });

  describe('useSectionCreation on a stream with unplaceable pairs', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('react-i18next', 1);
      useVariant('@tanstack/react-query', 1);
    });

    /**
     * Scenario: the stream of an activity holds a NaN pair at decoder index 2 and a latitude of
     * 91 at index 4. The map draws only the placeable points, so an athlete taps the vertex at
     * decoder index 3 and the one at index 6.
     * Expected behaviour: the section's indices are positions in the placeable track, so the
     * start is 2 and the end is 4, and the confirmed section carries those same indices.
     */
    it('sends the indices of the placeable track, not the decoder index', async () => {
      const onSectionCreated = jest.fn();
      const streamPairs = [0, 1, 2, 3, 4, 5, 6].flatMap((i) => {
        if (i === 2) return [NaN, NaN];
        if (i === 4) return [91, at(i * SPACING_M, 0).longitude];
        const point = at(i * SPACING_M, 0);
        return [point.latitude, point.longitude];
      });
      const validCoordinates = placeablePoints(latLngsFromFlat(streamPairs));
      const { result } = renderHook(() =>
        useSectionCreation({
          creationMode: true,
          externalCreationState: undefined,
          validCoordinates,
          onSectionCreated,
        })
      );

      await tap(result, at(3 * SPACING_M, 0));
      await tap(result, at(6 * SPACING_M, 0));

      expect(result.current.startIndex).toBe(2);
      expect(result.current.endIndex).toBe(4);

      await act(() => {
        result.current.handleCreationConfirm();
      });

      expect(onSectionCreated).toHaveBeenCalledWith({ startIndex: 2, endIndex: 4 });
    });
  });

  describe('useSectionCreation end tap on the start', () => {
    it('stays at selecting the end when the end tap lands on the start vertex', async () => {
      const { result } = await renderCreationSectionCreationSnap(outbound);

      await tap(result, at(20 * SPACING_M, 0));
      await tap(result, at(20 * SPACING_M + 2, 1));

      expect(result.current.creationState).toBe('selectingEnd');
      expect(result.current.startIndex).toBe(20);
      expect(result.current.endIndex).toBeNull();
      expect(result.current.sectionDistance).toBeNull();
    });

    it('completes on the next tap that lands past the start', async () => {
      const { result } = await renderCreationSectionCreationSnap(outbound);

      await tap(result, at(20 * SPACING_M, 0));
      await tap(result, at(20 * SPACING_M, 0));
      await tap(result, at(40 * SPACING_M, 0));

      expect(result.current.creationState).toBe('complete');
      expect(result.current.startIndex).toBe(20);
      expect(result.current.endIndex).toBe(40);
    });
  });

  describe('useSectionCreation confirm', () => {
    it('hands the chosen indices on and nothing else, then clears the picks', async () => {
      const onSectionCreated = jest.fn();
      const { result } = await renderHook(() =>
        useSectionCreation({
          creationMode: true,
          externalCreationState: undefined,
          validCoordinates: outbound,
          onSectionCreated,
        })
      );

      await tap(result, at(20 * SPACING_M, 0));
      await tap(result, at(40 * SPACING_M, 0));
      await act(() => result.current.handleCreationConfirm());

      expect(onSectionCreated).toHaveBeenCalledTimes(1);
      expect(onSectionCreated).toHaveBeenCalledWith({ startIndex: 20, endIndex: 40 });
      expect(result.current.startIndex).toBeNull();
      expect(result.current.creationState).toBe('selectingStart');
    });
  });
});
