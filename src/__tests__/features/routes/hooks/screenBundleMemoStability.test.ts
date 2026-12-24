/**
 * Scenario: the activity and section screens hand their bundle to a hook as an
 * object literal built in the render body, so every render supplies a fresh
 * wrapper around the same fields.
 * Expected behaviour: the hooks key on the fields, not the wrapper, so a
 * re-render that changes nothing decodes nothing again and returns the same
 * references downstream.
 */

import { act, renderHook } from '@testing-library/react-native';

import { useSectionOverlays } from '@/features/activity/hooks/useSectionOverlays';
import { useSectionDetailData } from '@/features/routes/hooks/useSectionDetailData';
import { getEngine } from '@/shared/native/engine';
import type { SectionEncounter } from 'veloqrs';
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

beforeEach(() => {
  jest.clearAllMocks();
  (getEngine as jest.Mock).mockReturnValue({
    getSectionCount: jest.fn(() => 0),
    getMapSignaturesForIds: jest.fn(() => []),
    subscribe: jest.fn(() => () => {}),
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
      isRecentPr: false,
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
        isRecentPr: false,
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
        isRecentPr: false,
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
