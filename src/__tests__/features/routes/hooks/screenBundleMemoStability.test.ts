/**
 * Scenario: the activity and section screens hand their bundle to a hook as an
 * object literal built in the render body, so every render supplies a fresh
 * wrapper around the same fields.
 * Expected behaviour: the hooks key on the fields, not the wrapper, so a
 * re-render that changes nothing decodes nothing again and returns the same
 * references downstream.
 */

import { act, renderHook } from '@testing-library/react-native';

import { useSectionMatches } from '@/features/routes/hooks/useSectionMatches';
import { useSectionOverlays } from '@/features/activity/hooks/useSectionOverlays';
import { useSectionDetailData } from '@/features/routes/hooks/useSectionDetailData';
import { getEngine } from '@/shared/native/engine';
import { decodeCoords } from 'veloqrs';
import type { SectionEncounter, SectionWithPolyline } from 'veloqrs';
import type { FrequentSection, Section } from '@/types';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    ...require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ),
    decodeCoords: jest.fn(() => [
      { latitude: -37.8, longitude: 144.9 },
      { latitude: -37.81, longitude: 144.91 },
    ]),
  })
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

const mockDecodeCoords = decodeCoords as jest.MockedFunction<typeof decodeCoords>;

function nativeSection(id: string): SectionWithPolyline {
  return {
    id,
    sportTypes: ['Ride'],
    encodedPolyline: new ArrayBuffer(0),
    activityCount: 1,
    visitCount: 3,
    distanceMeters: 1200,
    isLift: false,
    isUserDefined: false,
    disabled: false,
  } as unknown as SectionWithPolyline;
}

beforeEach(() => {
  jest.clearAllMocks();
  (getEngine as jest.Mock).mockReturnValue({
    getSectionCount: jest.fn(() => 0),
    getMapSignaturesForIds: jest.fn(() => []),
    subscribe: jest.fn(() => () => {}),
  });
});

describe('useSectionMatches over a rebuilt bundle wrapper', () => {
  const sections = [nativeSection('s1'), nativeSection('s2')];

  vaultIt('decodes each matched section once across re-renders', async () => {
    const { result, rerender } = await renderHook(
      ({ count }: { count: number }) =>
        useSectionMatches('act-1', { sections, sectionCount: count }),
      { initialProps: { count: 2 } }
    );

    const first = result.current.sections;
    expect(first).toHaveLength(2);
    expect(mockDecodeCoords).toHaveBeenCalledTimes(2);

    await rerender({ count: 2 });
    await rerender({ count: 2 });

    expect(result.current.sections).toBe(first);
    expect(mockDecodeCoords).toHaveBeenCalledTimes(2);
  });

  vaultIt('recomputes when the matched sections themselves change', async () => {
    const { result, rerender } = await renderHook(
      ({ list }: { list: SectionWithPolyline[] }) =>
        useSectionMatches('act-1', { sections: list, sectionCount: list.length }),
      { initialProps: { list: sections } }
    );

    const first = result.current.sections;
    await rerender({ list: [...sections, nativeSection('s3')] });

    expect(result.current.sections).not.toBe(first);
    expect(result.current.sections).toHaveLength(3);
    expect(mockDecodeCoords).toHaveBeenCalledTimes(5);
  });

  vaultIt('holds an empty result stable and reports the bundle count', async () => {
    const empty: SectionWithPolyline[] = [];
    const { result, rerender } = await renderHook(() =>
      useSectionMatches('act-1', { sections: empty, sectionCount: 7 })
    );

    const first = result.current.sections;
    expect(first).toEqual([]);
    expect(result.current.count).toBe(0);

    await rerender(undefined);

    expect(result.current.sections).toBe(first);
    expect(mockDecodeCoords).not.toHaveBeenCalled();
  });
});

describe('useSectionOverlays over a rebuilt bundle wrapper', () => {
  const match = {
    section: {
      id: 's1',
      visitCount: 3,
      activityIds: ['act-1'],
      distanceMeters: 1200,
      polyline: [
        { lat: -37.8, lng: 144.9 },
        { lat: -37.81, lng: 144.91 },
      ],
    } as unknown as FrequentSection,
    direction: 'same' as const,
    distance: 1200,
  };
  const matches = [match];
  const noCustom: Section[] = [];
  const coordinates = [
    { latitude: -37.8, longitude: 144.9 },
    { latitude: -37.81, longitude: 144.91 },
  ];
  const sectionTraces = { s1: coordinates };
  const prSectionIds = new Set(['s1']);

  vaultIt('returns the same overlays across re-renders that rebuild the wrapper', async () => {
    const { result, rerender } = await renderHook(() =>
      useSectionOverlays('act-1', matches, noCustom, coordinates, {
        sectionTraces,
        prSectionIds,
      })
    );

    const first = result.current.sectionOverlays;
    expect(first).toHaveLength(1);
    expect(first?.[0].isPR).toBe(true);

    await rerender(undefined);
    await rerender(undefined);

    expect(result.current.sectionOverlays).toBe(first);
  });

  it('orders overlays by the engine encounter order, not by where their polylines sit on the track', async () => {
    const sectionAt = (id: string, point: { latitude: number; longitude: number }) => ({
      section: {
        id,
        visitCount: 1,
        activityIds: ['act-1'],
        distanceMeters: 500,
        polyline: [{ lat: point.latitude, lng: point.longitude }],
      } as unknown as FrequentSection,
      direction: 'same' as const,
      distance: 500,
    });
    // `late` starts nearest the first track point, yet the engine met it second.
    const twoMatches = [sectionAt('late', coordinates[0]), sectionAt('early', coordinates[1])];
    const encounterFor = (sectionId: string, startIndex: number): SectionEncounter => ({
      sectionId,
      sectionType: 'auto',
      sectionName: sectionId,
      direction: 'same',
      distanceMeters: 500,
      startIndex,
      lapTime: 100,
      lapPace: 5,
      isPr: false,
      isComplete: true,
      visitCount: 1,
      historyTimes: [],
      historyPaceMetricTexts: [],
      historyPaceImperialTexts: [],
      historyActivityIds: [],
      historyDates: [],
    });

    const { result } = await renderHook(() =>
      useSectionOverlays(
        'act-1',
        twoMatches,
        noCustom,
        coordinates,
        { sectionTraces: {}, prSectionIds: new Set<string>() },
        [encounterFor('early', 0), encounterFor('late', 1)]
      )
    );

    expect(result.current.sectionOverlays?.map((o) => o.id)).toEqual(['early', 'late']);
  });

  it('recomputes when the record holders change', async () => {
    const { result, rerender } = await renderHook(
      ({ prs }: { prs: Set<string> }) =>
        useSectionOverlays('act-1', matches, noCustom, coordinates, {
          sectionTraces,
          prSectionIds: prs,
        }),
      { initialProps: { prs: prSectionIds } }
    );

    const first = result.current.sectionOverlays;
    await rerender({ prs: new Set<string>() });

    expect(result.current.sectionOverlays).not.toBe(first);
    expect(result.current.sectionOverlays?.[0].isPR).toBe(false);
  });

  it('splits one section into direction-specific overlays when encounters contain both directions', async () => {
    const directionalEncounters: SectionEncounter[] = [
      {
        sectionId: 's1',
        sectionType: 'auto',
        sectionName: 'Section 1',
        direction: 'same',
        distanceMeters: 1200,
        startIndex: 0,
        lapTime: 600,
        lapPace: 3.5,
        isPr: true,
        isComplete: true,
        visitCount: 10,
        historyTimes: [],
        historyPaceMetricTexts: [],
        historyPaceImperialTexts: [],
        historyActivityIds: [],
        historyDates: [],
      },
      {
        sectionId: 's1',
        sectionType: 'auto',
        sectionName: 'Section 1',
        direction: 'reverse',
        distanceMeters: 900,
        startIndex: 0,
        lapTime: 700,
        lapPace: 3.8,
        isPr: false,
        isComplete: true,
        visitCount: 2,
        historyTimes: [],
        historyPaceMetricTexts: [],
        historyPaceImperialTexts: [],
        historyActivityIds: [],
        historyDates: [],
      },
    ] as SectionEncounter[];

    const { result } = await renderHook(() =>
      useSectionOverlays(
        'act-1',
        matches,
        noCustom,
        coordinates,
        {
          sectionTraces,
          prSectionIds,
        },
        directionalEncounters
      )
    );

    expect(result.current.sectionOverlays).toHaveLength(2);
    expect(result.current.sectionOverlays?.map((overlay) => overlay.overlayKey)).toEqual([
      's1|same',
      's1|reverse',
    ]);
    expect(result.current.sectionOverlays?.[0].sortOrder).toBe(0);
    expect(result.current.sectionOverlays?.[1].sortOrder).toBe(1);
    expect(result.current.sectionOverlays?.map((overlay) => overlay.isPR)).toEqual([true, false]);
  });
});

describe('section detail traces', () => {
  const firstSignature = { activityId: 'act-1', encodedCoords: new ArrayBuffer(0) };
  const firstBundle = {
    activityCount: 1,
    section: { id: 's1' },
    mapSignatures: [firstSignature],
  };

  vaultIt('decodes signatures once across re-renders of the same detail read', async () => {
    (getEngine as jest.Mock).mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => firstBundle,
    });
    const { result, rerender } = await renderHook(() => useSectionDetailData('s1'));
    const first = result.current.allActivityTraces;
    expect(first?.['act-1']).toHaveLength(2);
    expect(mockDecodeCoords).toHaveBeenCalledTimes(1);

    await rerender({});
    expect(result.current.allActivityTraces).toBe(first);
    expect(mockDecodeCoords).toHaveBeenCalledTimes(1);
  });

  vaultIt('re-decodes when a refreshed detail read carries new signatures', async () => {
    let bundle = firstBundle;
    (getEngine as jest.Mock).mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => bundle,
    });
    const { result, rerender } = await renderHook(
      ({ refreshKey }: { refreshKey: number }) => useSectionDetailData('s1', refreshKey),
      { initialProps: { refreshKey: 0 } }
    );
    const first = result.current.allActivityTraces;
    bundle = {
      ...firstBundle,
      mapSignatures: [firstSignature, { activityId: 'act-2', encodedCoords: new ArrayBuffer(0) }],
    };
    await rerender({ refreshKey: 1 });

    expect(result.current.allActivityTraces).not.toBe(first);
    expect(result.current.allActivityTraces?.['act-2']).toHaveLength(2);
    expect(mockDecodeCoords).toHaveBeenCalledTimes(3);
  });
});

describe('section detail read shared across mounted readers', () => {
  function emitterEngine(read: jest.Mock) {
    const listeners = new Map<string, Set<() => void>>();
    return {
      emit: (event: string) => listeners.get(event)?.forEach((cb) => cb()),
      engine: {
        getSectionDetailData: read,
        subscribe: (event: string, cb: () => void) => {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)?.add(cb);
          return () => listeners.get(event)?.delete(cb);
        },
      },
    };
  }

  const bundle = (n: number) => ({
    activityCount: n,
    section: { id: 's1' },
    mapSignatures: [],
    history: [{ id: n }],
    geometryVersions: [],
    pinnedVersion: null,
  });

  it('reads the engine once per sections event however many readers are mounted', async () => {
    let n = 0;
    const read = jest.fn(() => bundle(++n));
    const { emit, engine } = emitterEngine(read);
    (getEngine as jest.Mock).mockReturnValue(engine);

    const first = await renderHook(() => useSectionDetailData('s1', 0));
    const second = await renderHook(() => useSectionDetailData('s1', 0));
    const third = await renderHook(() => useSectionDetailData('s1', 0));
    expect(read).toHaveBeenCalledTimes(1);

    await act(async () => emit('sections'));
    expect(read).toHaveBeenCalledTimes(2);
    expect(first.result.current.data?.activityCount).toBe(2);
    expect(second.result.current.data).toBe(first.result.current.data);
    expect(third.result.current.data).toBe(first.result.current.data);
  });

  it('reads again for a reader whose own refresh key moved', async () => {
    const read = jest.fn(() => bundle(1));
    const { engine } = emitterEngine(read);
    (getEngine as jest.Mock).mockReturnValue(engine);

    await renderHook(() => useSectionDetailData('s1', 0));
    await renderHook(() => useSectionDetailData('s1', 1));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('hands every reader the ledger slice of the bundle as one memoised value', async () => {
    const read = jest.fn(() => bundle(1));
    const { engine } = emitterEngine(read);
    (getEngine as jest.Mock).mockReturnValue(engine);

    const { result, rerender } = await renderHook(() => useSectionDetailData('s1', 0));
    const ledger = result.current.ledger;
    expect(ledger).toEqual({ history: [{ id: 1 }], geometryVersions: [], pinnedVersion: null });
    await rerender({});
    expect(result.current.ledger).toBe(ledger);
  });
});
