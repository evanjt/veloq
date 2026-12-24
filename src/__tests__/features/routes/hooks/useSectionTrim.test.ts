import { Alert } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useSectionTrim } from '@/features/routes/hooks/useSectionTrim';
import { getEngine } from '@/shared/native/engine';
import type { FrequentSection } from '@/types';
import { encodeTrack } from '@/__tests__/__shared__/trackBytes';

const mockInvalidateQueries = jest.fn();
// `t` appends the ride's name and date when it is given them, rather than answering the key alone.
let mockNamesRide = false;

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).sections,
    decodeCoords: jest.requireActual('../../../../../modules/veloqrs/src/coords').decodeCoords,
  })
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, string>) =>
      mockNamesRide && options ? `${key} ${options.name} ${options.date}` : key,
  }),
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));

beforeEach(() => {
  mockNamesRide = false;
});

describe('useSectionTrim departed rides', () => {
  const polyline = Array.from({ length: 20 }, (_, i) => ({ lat: 46 + i * 0.0001, lng: 7 }));
  const section = {
    id: 'sec1',
    polyline,
    distanceMeters: 200,
    representativeActivityId: 'rep',
  } as unknown as FrequentSection;
  const track = polyline.map((p) => ({ latitude: p.lat, longitude: p.lng }));
  const ride = { activityId: 'a1', name: 'Morning ride', date: 1_710_200_000 };

  async function trimWith(departed: Promise<unknown[] | null>) {
    const engine = {
      getSectionExtensionTrack: jest.fn(() => ({
        activityId: 'rep',
        encodedTrack: encodeTrack(track),
        sectionStartIdx: 0,
        sectionEndIdx: track.length - 1,
      })),
      runSectionBoundsEdit: jest.fn(() => departed),
    };
    (getEngine as jest.Mock).mockReturnValue(engine);
    const onRefresh = jest.fn();
    const hook = await renderHook(() => useSectionTrim(section, onRefresh, true));
    await act(() => hook.result.current.startTrim());
    await act(() => hook.result.current.setTrimStart(2));
    await act(() => hook.result.current.setTrimEnd(15));
    return { hook, engine, onRefresh };
  }

  beforeEach(() => {
    mockNamesRide = true;
    mockInvalidateQueries.mockClear();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('names the ride the trim took out of the section', async () => {
    const { hook, engine, onRefresh } = await trimWith(Promise.resolve([ride]));

    await act(() => hook.result.current.confirmTrim());

    expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
      kind: 'expand',
      sectionId: 'sec1',
      activityId: 'rep',
      startIndex: 2,
      endIndex: 15,
    });
    expect(onRefresh).toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).toContain('Morning ride');
  });

  it('shows the failure and no ride when the trim failed', async () => {
    const { hook, onRefresh } = await trimWith(Promise.resolve(null));

    await act(() => hook.result.current.confirmTrim());

    expect(onRefresh).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).not.toContain('Morning ride');
  });

  it('returns to the caller while the edit is still running', async () => {
    const { hook, engine, onRefresh } = await trimWith(new Promise(() => {}));
    let returned = false;

    await act(() => {
      void hook.result.current.confirmTrim();
      returned = true;
    });

    expect(returned).toBe(true);
    expect(engine.runSectionBoundsEdit).toHaveBeenCalledTimes(1);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('holds the sheet busy during reset and reports a failed edit', async () => {
    let settle!: (value: unknown[] | null) => void;
    const pending = new Promise<unknown[] | null>((resolve) => {
      settle = resolve;
    });
    const { hook, engine, onRefresh } = await trimWith(pending);
    await act(() => hook.result.current.resetBounds());
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { onPress?: () => unknown }[];
    (Alert.alert as jest.Mock).mockClear();

    await act(() => {
      void buttons[1].onPress?.();
      void hook.result.current.confirmTrim();
    });

    expect(hook.result.current.isSaving).toBe(true);
    expect(engine.runSectionBoundsEdit).toHaveBeenCalledTimes(1);
    expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({ kind: 'reset', sectionId: 'sec1' });

    await act(async () => settle(null));

    expect(hook.result.current.isSaving).toBe(false);
    expect(hook.result.current.isTrimming).toBe(true);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe('sections.trimFailedTitle');
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).toContain('sections.trimFailed');
  });

  it('refuses reset while a trim is pending', async () => {
    const { hook, engine } = await trimWith(new Promise(() => {}));
    await act(() => {
      void hook.result.current.confirmTrim();
      hook.result.current.resetBounds();
    });

    expect(engine.runSectionBoundsEdit).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('invalidates and announces a completed edit after unmount without refreshing', async () => {
    let settle!: (value: unknown[] | null) => void;
    const pending = new Promise<unknown[] | null>((resolve) => {
      settle = resolve;
    });
    const { hook, onRefresh } = await trimWith(pending);
    await act(() => hook.result.current.resetBounds());
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { onPress?: () => unknown }[];
    (Alert.alert as jest.Mock).mockClear();
    await act(() => {
      void buttons[1].onPress?.();
    });
    await hook.unmount();

    await act(async () => settle([ride]));

    expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ['sections'] });
    expect(onRefresh).not.toHaveBeenCalled();
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).toContain('Morning ride');
  });
});

// Scenario: the stored line is a 200-point consensus line, while the
// representative track matches it over a 100-point span, so track offsets
// are not stored-line indices.
// Expected behaviour: a shrink in expand mode addresses the representative
// track, never the stored line.
describe('useSectionTrim shrink in expand mode', () => {
  const TRACK_START = 100;
  const TRACK_END = 199;
  const track = Array.from({ length: 300 }, (_, i) => ({
    latitude: 46 + i * 0.0001,
    longitude: 7,
  }));
  const polyline = Array.from({ length: 200 }, (_, i) => ({ lat: 46.01 + i * 0.00005, lng: 7 }));
  const section = {
    id: 'hill',
    polyline,
    distanceMeters: 1100,
    representativeActivityId: 'rep',
  } as unknown as FrequentSection;

  async function expandedHook(target: FrequentSection = section) {
    const engine = {
      getSectionExtensionTrack: jest.fn(() => ({
        activityId: 'rep',
        encodedTrack: encodeTrack(track),
        sectionStartIdx: TRACK_START,
        sectionEndIdx: TRACK_END,
      })),
      runSectionBoundsEdit: jest.fn(() => Promise.resolve([])),
    };
    (getEngine as jest.Mock).mockReturnValue(engine);
    const hook = await renderHook(() => useSectionTrim(target, jest.fn(), true));
    await act(() => hook.result.current.startTrim());
    return { hook, engine };
  }

  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('sends track indices on the representative activity when both handles move in', async () => {
    const { hook, engine } = await expandedHook();
    const storedStart = hook.result.current.storedStartIndex!;
    const storedEnd = hook.result.current.storedEndIndex!;
    expect(storedEnd - storedStart).toBe(TRACK_END - TRACK_START);

    await act(() => hook.result.current.setTrimStart(storedStart + 10));
    await act(() => hook.result.current.setTrimEnd(storedEnd - 10));
    await act(() => hook.result.current.confirmTrim());

    expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
      kind: 'expand',
      sectionId: 'hill',
      activityId: 'rep',
      startIndex: TRACK_START + 10,
      endIndex: TRACK_END - 10,
    });
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('reaches both ends of the track in one save, however far the section lies from them', async () => {
    const { hook, engine } = await expandedHook();
    expect(hook.result.current.effectivePointCount).toBe(track.length);

    await act(() => hook.result.current.setTrimStart(0));
    await act(() => hook.result.current.setTrimEnd(track.length - 1));
    await act(() => hook.result.current.confirmTrim());

    expect(engine.runSectionBoundsEdit).toHaveBeenCalledTimes(1);
    expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
      kind: 'expand',
      sectionId: 'hill',
      activityId: 'rep',
      startIndex: 0,
      endIndex: track.length - 1,
    });
  });

  it('falls back to trimming the stored line, with a notice, when no track is available', async () => {
    const engine = {
      getSectionExtensionTrack: jest.fn(() => null),
      getLineVersion: jest.fn(() => 4),
      runSectionBoundsEdit: jest.fn(() => Promise.resolve([])),
    };
    (getEngine as jest.Mock).mockReturnValue(engine);
    const hook = await renderHook(() => useSectionTrim(section, jest.fn(), true));
    await act(() => hook.result.current.startTrim());

    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(hook.result.current.isTrimming).toBe(true);
    expect(hook.result.current.effectivePointCount).toBe(polyline.length);

    await act(() => hook.result.current.setTrimStart(5));
    await act(() => hook.result.current.confirmTrim());
    expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
      kind: 'trim',
      sectionId: 'hill',
      startIndex: 5,
      endIndex: polyline.length - 1,
      lineVersion: 4,
    });
  });

  it('sends nothing when a detection replaces the stored line during a fallback trim', async () => {
    let lineVersion = 4;
    const engine = {
      getSectionExtensionTrack: jest.fn(() => null),
      getLineVersion: jest.fn(() => lineVersion),
      runSectionBoundsEdit: jest.fn(() => Promise.resolve([])),
    };
    (getEngine as jest.Mock).mockReturnValue(engine);
    const hook = await renderHook(() => useSectionTrim(section, jest.fn(), true));
    await act(() => hook.result.current.startTrim());
    jest.mocked(Alert.alert).mockClear();
    await act(() => hook.result.current.setTrimStart(5));

    lineVersion = 5;
    await act(() => hook.result.current.confirmTrim());

    expect(engine.runSectionBoundsEdit).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'sections.trimFailedTitle',
      'sections.trimLineChanged',
      undefined,
      expect.anything()
    );
    expect(hook.result.current.isTrimming).toBe(false);
  });

  it('sends track indices when only the end handle moves in', async () => {
    const { hook, engine } = await expandedHook();
    const storedEnd = hook.result.current.storedEndIndex!;

    await act(() => hook.result.current.setTrimEnd(storedEnd - 9));
    await act(() => hook.result.current.confirmTrim());

    expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
      kind: 'expand',
      sectionId: 'hill',
      activityId: 'rep',
      startIndex: TRACK_START,
      endIndex: TRACK_END - 9,
    });
  });

  it('saves against the activity the track was read from, when the representative changes mid-edit', async () => {
    const engine = {
      getSectionExtensionTrack: jest.fn(() => ({
        activityId: 'a',
        encodedTrack: encodeTrack(track),
        sectionStartIdx: TRACK_START,
        sectionEndIdx: TRACK_END,
      })),
      runSectionBoundsEdit: jest.fn(() => Promise.resolve([])),
    };
    (getEngine as jest.Mock).mockReturnValue(engine);
    const hook = await renderHook(
      (target: FrequentSection) => useSectionTrim(target, jest.fn(), true),
      { initialProps: section }
    );
    await act(() => hook.result.current.startTrim());

    hook.rerender({ ...section, representativeActivityId: 'b' } as FrequentSection);
    await act(() => hook.result.current.confirmTrim());

    expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
      kind: 'expand',
      sectionId: 'hill',
      activityId: 'a',
      startIndex: TRACK_START,
      endIndex: TRACK_END,
    });
  });
});
