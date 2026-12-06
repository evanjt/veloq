import { Alert } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useSectionTrim } from '@/features/routes/hooks/useSectionTrim';
import { getEngine } from '@/shared/native/engine';
import type { FrequentSection } from '@/types';
import { encodeTrack } from '../__shared__/trackBytes';

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides({
    sections: require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).sections,
    decodeCoords: jest.requireActual('../../../modules/veloqrs/src/coords').decodeCoords,
  })
);
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

// Scenario: the stored line is a 200-point consensus line, while the
// representative track matches it over a 100-point span, so track offsets
// are not stored-line indices.
// Expected behaviour: a shrink in expand mode addresses the representative
// track, never the stored line.
const TRACK_START = 100;
const TRACK_END = 199;
const track = Array.from({ length: 300 }, (_, i) => ({ latitude: 46 + i * 0.0001, longitude: 7 }));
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

describe('useSectionTrim shrink in expand mode', () => {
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
    });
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

  it('refuses the shrink and sends nothing when the section has no representative', async () => {
    const unowned = { ...section, representativeActivityId: undefined } as FrequentSection;
    const { hook, engine } = await expandedHook(unowned);
    const storedStart = hook.result.current.storedStartIndex!;

    await act(() => hook.result.current.setTrimStart(storedStart + 10));
    await act(() => hook.result.current.confirmTrim());

    expect(engine.runSectionBoundsEdit).not.toHaveBeenCalled();
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).toBe('sections.trimFailed');
  });
});
