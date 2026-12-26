import { act, renderHook, waitFor } from '@testing-library/react-native';
import {
  useRoutesScreenData,
  useRetiredSectionCount,
} from '@/features/routes/hooks/useRoutesScreenData';
import { getEngine } from '@/shared/native/engine';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { routes } from 'veloqrs';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('@/features/routes/hooks/useEngine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/hooks/useEngine', [
    () => ({
      useEngineSubscription: () => 0,
    }),
    () => ({
      useEngineSubscription: () => mockTrigger,
    }),
    () => jest.requireActual('@/features/routes/hooks/useEngine'),
  ])
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useTheme', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => jest.requireActual('@/shared/app/useTheme'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/features/routes/hooks/useCustomSections', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useCustomSections',
    [
      () => ({
        useCustomSections: () => ({ sections: [], isLoading: false, error: null }),
      }),
      () => jest.requireActual('@/features/routes/hooks/useCustomSections'),
    ]
  )
);

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: (callback: () => void) => {
    mockFocus = callback;
  },
}));

jest.mock('@/shared/async/runWhenIdle', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/async/runWhenIdle',
    [
      () => jest.requireActual('@/shared/async/runWhenIdle'),
      () => ({
        runWhenIdle: (task: () => void) => {
          let cancelled = false;
          mockIdle.push(() => {
            if (!cancelled) task();
          });
          return () => {
            cancelled = true;
          };
        },
      }),
    ],
    1
  )
);

const mockedGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const PAGE = {
  groups: [],
  sections: [],
  hasMoreGroups: false,
  hasMoreSections: false,
  groupCount: 0,
  sectionCount: 0,
};

function engine(overrides: Record<string, unknown> = {}) {
  return {
    getRoutesScreenData: jest.fn(() => PAGE),
    ...overrides,
  } as never;
}

const PAGERoutesSportQuery = {
  groups: [],
  sections: [],
  hasMoreGroups: false,
  hasMoreSections: false,
  groupCount: 0,
  sectionCount: 0,
  availableSportTypes: ['Ride', 'Run'],
};

let mockTrigger = 0;
let mockFocus: () => void = () => {};

const mockIdle: (() => void)[] = [];

interface Query {
  groupOffset: number;
  groupLimit: number;
  sectionOffset: number;
  sectionLimit: number;
}

function library(groups: number, sections: number) {
  return jest.fn((q: Query) => {
    const groupPage = Array.from(
      { length: Math.max(0, Math.min(q.groupLimit, groups - q.groupOffset)) },
      (_, i) => ({ groupId: `g${q.groupOffset + i}` })
    );
    const sectionPage = Array.from(
      { length: Math.max(0, Math.min(q.sectionLimit, sections - q.sectionOffset)) },
      (_, i) => ({ id: `s${q.sectionOffset + i}` })
    );
    return {
      groups: groupPage,
      sections: sectionPage,
      hasMoreGroups: groups > q.groupOffset + groupPage.length,
      hasMoreSections: sections > q.sectionOffset + sectionPage.length,
      groupCount: groups,
      sectionCount: sections,
    };
  });
}

async function flushIdle() {
  await act(() => {
    while (mockIdle.length > 0) mockIdle.shift()!();
  });
}

let mockedRead = routes.getRoutesScreenData as unknown as jest.Mock;
let mockedCounts = routes.getRetiredCounts as unknown as jest.Mock;

afterAll(settleVariants);

describe('useRoutesScreenData', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/hooks/useEngine', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/shared/async/runWhenIdle', 0);
  });

  describe('routesFirstPageSync', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useTheme', 0);
      useVariant('@/shared/app', 0);
      useVariant('react-i18next', 0);
      useVariant('@/features/routes/hooks/useCustomSections', 0);
    });

    /**
     * Scenario: the sections page was read after the mount interactions, so frame
     * one had no page at all. The list filled the gap from a summary read and every
     * mounted row then fetched its own polyline, 8 to 20 synchronous reads for a
     * page the engine answers in about a millisecond.
     *
     * Expected behaviour: the first page is read while rendering, so there is no gap
     * to fill, and a row draws the polyline its page carries without a read of its
     * own.
     */

    beforeEach(() => jest.clearAllMocks());

    describe('a failed routes page read', () => {
      const failing = () =>
        jest.fn(() => {
          throw new Error('database is locked');
        });

      it('is an error state with no data, not an empty page', async () => {
        mockedGetEngine.mockReturnValue(engine({ getRoutesScreenData: failing() }));

        const { result } = await renderHook(() => useRoutesScreenData());

        expect(result.current.data).toBeNull();
        expect(result.current.error?.message).toBe('database is locked');
        expect(result.current.status).toBe('error');
      });

      it('recovers when retry reads the page', async () => {
        const read = jest
          .fn()
          .mockImplementationOnce(() => {
            throw new Error('database is locked');
          })
          .mockImplementation(() => PAGE);
        mockedGetEngine.mockReturnValue(engine({ getRoutesScreenData: read }));

        const { result } = await renderHook(() => useRoutesScreenData());
        expect(result.current.status).toBe('error');

        await act(async () => {
          result.current.retry();
        });

        await waitFor(() => expect(result.current.status).toBe('loaded'));
        expect(result.current.error).toBeNull();
        expect(result.current.data).not.toBeNull();
      });

      it('keeps the last page and reports the error when a later read fails', async () => {
        const read = jest
          .fn()
          .mockImplementationOnce(() => PAGE)
          .mockImplementation(() => {
            throw new Error('database is locked');
          });
        mockedGetEngine.mockReturnValue(engine({ getRoutesScreenData: read }));

        const { result } = await renderHook(() => useRoutesScreenData());
        expect(result.current.status).toBe('loaded');

        await act(async () => {
          result.current.retry();
        });

        await waitFor(() => expect(result.current.error).not.toBeNull());
        expect(result.current.data).not.toBeNull();
      });
    });
  });

  describe('routesSportQuery', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useTheme', 1);
      useVariant('@/shared/app', 1);
      useVariant('react-i18next', 1);
      useVariant('@/features/routes/hooks/useCustomSections', 1);
    });

    /**
     * Scenario: a runner who also rides narrows the routes list to runs.
     *
     * Expected behaviour: the engine query carries the chosen sport for groups and
     * sections, and changing it re-reads from the first page.
     */

    beforeEach(() => jest.clearAllMocks());

    describe('the routes screen sport filter', () => {
      it('sends the chosen sport to the engine for groups and sections', async () => {
        const getRoutesScreenData = jest.fn(() => PAGERoutesSportQuery);
        mockedGetEngine.mockReturnValue({ getRoutesScreenData } as never);

        const { result } = await renderHook(() =>
          useRoutesScreenData({ groupSportType: 'Run', sectionSportType: 'Run' })
        );

        expect(getRoutesScreenData).toHaveBeenCalledWith(
          expect.objectContaining({ groupSportType: 'Run', sectionSportType: 'Run' })
        );
        expect(result.current.data?.availableSportTypes).toEqual(['Ride', 'Run']);
      });
    });
  });
});

describe('routesPageReads', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 1);
    useVariant('@/features/routes/hooks/useCustomSections', 1);
    useVariant('@/shared/async/runWhenIdle', 1);
  });

  /**
   * Scenario: the routes screen mounts with its first page read while rendering,
   * then pages each list as it scrolls.
   *
   * Expected behaviour: the mount reads the page once, a load-more reads rows of
   * the list being paged and none of the other, and the other list keeps its rows
   * and its own answer to whether it has more.
   */

  /** A library of `groups` groups and `sections` sections, paged as the engine pages it. */

  beforeEach(() => {
    jest.clearAllMocks();
    mockIdle.length = 0;
    mockTrigger = 0;
  });

  describe('the routes screen mount', () => {
    it('reads again when a filter field the old key left out changes', async () => {
      const read = library(3, 3);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);
      const base = {
        hideCustom: false,
        hideAuto: false,
        hideDisabled: false,
        hideUnaccepted: false,
        onlyUnaccepted: false,
        recentRecordDays: 0,
        recentRecordMinOutings: 0,
        onlyWellnessLinks: false,
        markWellnessLinks: false,
        trendFilter: 0,
      };
      let sectionFilters = base;
      const { rerender } = await renderHook(() => useRoutesScreenData({ sectionFilters }));
      expect(read).toHaveBeenCalledTimes(1);

      sectionFilters = { ...base, onlyUnaccepted: true };
      await rerender({});
      await flushIdle();
      expect(read).toHaveBeenCalledTimes(2);

      sectionFilters = { ...sectionFilters, recentRecordDays: 30 };
      await rerender({});
      await flushIdle();
      expect(read).toHaveBeenCalledTimes(3);

      sectionFilters = { ...sectionFilters, recentRecordMinOutings: 2 };
      await rerender({});
      await flushIdle();
      expect(read).toHaveBeenCalledTimes(4);
    });

    it('reads again once idle when the engine was not ready at render', async () => {
      const read = library(3, 3);
      mockedGetEngine
        .mockReturnValueOnce(null)
        .mockReturnValue({ getRoutesScreenData: read } as never);

      const { result } = await renderHook(() => useRoutesScreenData());
      expect(result.current.data).toBeNull();
      await flushIdle();

      expect(read).toHaveBeenCalledTimes(1);
      expect(result.current.data?.groups).toHaveLength(3);
    });
  });

  describe('a load-more', () => {
    it('reads no sections while paging groups and keeps the sections it has', async () => {
      const read = library(5, 3);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);

      const { result } = await renderHook(() =>
        useRoutesScreenData({ groupLimit: 2, sectionLimit: 5 })
      );
      await flushIdle();
      await act(() => result.current.loadMoreGroups());
      await flushIdle();

      const query = read.mock.calls.at(-1)![0];
      expect(query).toMatchObject({ groupOffset: 2, groupLimit: 2, sectionLimit: 0 });
      expect(result.current.data?.groups.map((g) => g.groupId)).toEqual(['g0', 'g1', 'g2', 'g3']);
      expect(result.current.data?.sections.map((s) => s.id)).toEqual(['s0', 's1', 's2']);
      expect(result.current.hasMoreSections).toBe(false);
      expect(result.current.hasMoreGroups).toBe(true);
    });

    it('reads no groups while paging sections and keeps the groups it has', async () => {
      const read = library(3, 5);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);

      const { result } = await renderHook(() =>
        useRoutesScreenData({ groupLimit: 5, sectionLimit: 2 })
      );
      await flushIdle();
      await act(() => result.current.loadMoreSections());
      await flushIdle();

      const query = read.mock.calls.at(-1)![0];
      expect(query).toMatchObject({ sectionOffset: 2, sectionLimit: 2, groupLimit: 0 });
      expect(result.current.data?.sections.map((s) => s.id)).toEqual(['s0', 's1', 's2', 's3']);
      expect(result.current.data?.groups.map((g) => g.groupId)).toEqual(['g0', 'g1', 'g2']);
      expect(result.current.hasMoreGroups).toBe(false);
    });
  });

  describe('an announcement after paging', () => {
    it('keeps the rows already loaded', async () => {
      const read = library(200, 3);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);
      const { result, rerender } = await renderHook(() =>
        useRoutesScreenData({ groupLimit: 50, sectionLimit: 50 })
      );
      await flushIdle();
      await act(() => result.current.loadMoreGroups());
      await flushIdle();
      expect(result.current.data?.groups).toHaveLength(100);

      mockTrigger = 1;
      await rerender({});
      await flushIdle();

      expect(result.current.data?.groups).toHaveLength(100);
      expect(read.mock.calls.at(-1)![0]).toMatchObject({ groupOffset: 0, groupLimit: 100 });
      await act(() => result.current.loadMoreGroups());
      await flushIdle();
      expect(result.current.data?.groups).toHaveLength(150);
    });

    it('does not reset on the next focus once a read answered it', async () => {
      const read = library(200, 3);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);
      const { result, rerender } = await renderHook(() =>
        useRoutesScreenData({ groupLimit: 50, sectionLimit: 50 })
      );
      await flushIdle();

      mockTrigger = 1;
      await rerender({});
      await flushIdle();
      await act(() => result.current.loadMoreGroups());
      await flushIdle();
      expect(result.current.data?.groups).toHaveLength(100);
      const reads = read.mock.calls.length;

      await act(() => mockFocus());
      await flushIdle();

      expect(read).toHaveBeenCalledTimes(reads);
      expect(result.current.data?.groups).toHaveLength(100);
    });

    it('reads a load-more that overtakes the re-read', async () => {
      const read = library(200, 3);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);
      const { result, rerender } = await renderHook(() =>
        useRoutesScreenData({ groupLimit: 50, sectionLimit: 50 })
      );
      await flushIdle();

      mockTrigger = 1;
      await rerender({});
      await act(() => result.current.loadMoreGroups());
      await flushIdle();

      expect(result.current.data?.groups).toHaveLength(100);
    });

    it('still resets to the first page for a change of query', async () => {
      const read = library(200, 3);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);
      let groupSearch = '';
      const { result, rerender } = await renderHook(() =>
        useRoutesScreenData({ groupLimit: 50, sectionLimit: 50, groupSearch })
      );
      await flushIdle();
      await act(() => result.current.loadMoreGroups());
      await flushIdle();

      groupSearch = 'x';
      await rerender({});
      await flushIdle();

      expect(result.current.data?.groups).toHaveLength(50);
    });
  });

  describe('a load-more of each list before the read lands', () => {
    it('reads both pages in one read and loses neither', async () => {
      const read = library(5, 5);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);

      const { result } = await renderHook(() =>
        useRoutesScreenData({ groupLimit: 2, sectionLimit: 2 })
      );
      await flushIdle();
      await act(() => {
        result.current.loadMoreGroups();
        result.current.loadMoreSections();
      });
      await flushIdle();

      expect(read.mock.calls.at(-1)![0]).toMatchObject({
        groupOffset: 2,
        groupLimit: 2,
        sectionOffset: 2,
        sectionLimit: 2,
      });
      expect(result.current.data?.groups.map((g) => g.groupId)).toEqual(['g0', 'g1', 'g2', 'g3']);
      expect(result.current.data?.sections.map((s) => s.id)).toEqual(['s0', 's1', 's2', 's3']);
    });
  });

  describe('a load-more before the head of a reset list is read', () => {
    /**
     * Scenario: a sync announces while the list is on screen, and the athlete
     * reaches the end before the idle head read lands.
     *
     * Expected behaviour: an announcement keeps the list, so the load-more is read
     * with the re-read and the other list keeps its rows. A change of query or a
     * retry resets the list, so a load-more is refused until the head is read again.
     */

    it('reads a group load-more after an announcement and keeps the first page', async () => {
      const read = library(120, 120);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);

      const { result, rerender } = await renderHook(() => useRoutesScreenData());
      await flushIdle();
      expect(result.current.data?.groups).toHaveLength(50);

      mockTrigger = 1;
      await rerender({});
      await act(() => result.current.loadMoreGroups());
      await flushIdle();

      expect(result.current.data?.groups[0]?.groupId).toBe('g0');
      expect(result.current.data?.groups).toHaveLength(100);
      expect(result.current.data?.sections).toHaveLength(50);
    });

    it('reads a section load-more after an announcement and keeps the first page', async () => {
      const read = library(120, 120);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);

      const { result, rerender } = await renderHook(() => useRoutesScreenData());
      await flushIdle();
      expect(result.current.data?.sections).toHaveLength(50);

      mockTrigger = 1;
      await rerender({});
      await act(() => result.current.loadMoreSections());
      await flushIdle();

      expect(result.current.data?.sections[0]?.id).toBe('s0');
      expect(result.current.data?.sections).toHaveLength(100);
      expect(result.current.data?.groups).toHaveLength(50);
    });

    it('refuses a group load-more after a change of query and keeps the first page', async () => {
      const read = library(120, 120);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);
      let groupSearch = '';

      const { result, rerender } = await renderHook(() => useRoutesScreenData({ groupSearch }));
      await flushIdle();

      groupSearch = 'x';
      await rerender({});
      await act(() => result.current.loadMoreGroups());
      await flushIdle();

      expect(result.current.data?.groups[0]?.groupId).toBe('g0');
      expect(result.current.data?.groups).toHaveLength(50);
    });

    it('refuses a group load-more after a retry and keeps the first page', async () => {
      const read = library(120, 120);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);

      const { result } = await renderHook(() => useRoutesScreenData());
      await flushIdle();

      await act(() => result.current.retry());
      await act(() => result.current.loadMoreGroups());
      await flushIdle();

      expect(result.current.data?.groups[0]?.groupId).toBe('g0');
      expect(result.current.data?.groups).toHaveLength(50);
      expect(result.current.data?.sections).toHaveLength(50);
    });

    it('pages on once the head has been read again', async () => {
      const read = library(120, 120);
      mockedGetEngine.mockReturnValue({ getRoutesScreenData: read } as never);

      const { result, rerender } = await renderHook(() => useRoutesScreenData());
      await flushIdle();

      mockTrigger = 1;
      await rerender({});
      await flushIdle();
      await act(() => result.current.loadMoreGroups());
      await flushIdle();

      expect(result.current.data?.groups).toHaveLength(100);
      expect(result.current.data?.groups[99]?.groupId).toBe('g99');
      expect(result.current.data?.sections).toHaveLength(50);
    });
  });
});

describe('useRetiredSectionCount', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/features/routes/hooks/useEngine', 2);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 1);
    useVariant('@/features/routes/hooks/useCustomSections', 1);
    useVariant('@/shared/async/runWhenIdle', 0);
    mockedRead = routes.getRoutesScreenData as unknown as jest.Mock;
    mockedCounts = routes.getRetiredCounts as unknown as jest.Mock;
  });

  /**
   * Scenario: the retired screen has three entry points, and each gates on one count, the
   * ledger's retired figure from the routes screen read.
   *
   * Expected behaviour: the count is that figure, read with no rows since an entry point needs
   * only the number. It is zero for a library that retired nothing, zero while the engine is not
   * open, zero when the read cannot answer, and it moves when the engine announces a section
   * change.
   */

  describe('useRetiredSectionCount', () => {
    beforeEach(() => {
      mockedRead.mockReset();
      mockedCounts.mockReset();
      mockedGetEngine.mockReturnValue({ subscribe: () => () => {} } as never);
    });

    it('reads the ledger count the count read carries', () => {
      mockedCounts.mockReturnValue({ ledger: 2, archived: 1 });
      const { result } = renderHook(() => useRetiredSectionCount());
      expect(result.current).toBe(2);
    });

    it('builds no page of the routes screen read, since an entry point needs only the number', () => {
      mockedCounts.mockReturnValue({ ledger: 2, archived: 0 });
      renderHook(() => useRetiredSectionCount());
      expect(mockedRead).not.toHaveBeenCalled();
    });

    it('is zero and reads nothing while the engine is not open', () => {
      mockedGetEngine.mockReturnValue(null);
      mockedCounts.mockReturnValue(undefined);
      const { result } = renderHook(() => useRetiredSectionCount());
      expect(result.current).toBe(0);
    });

    it('is zero when the read cannot answer, so the entry points stay hidden', () => {
      mockedCounts.mockImplementation(() => {
        throw new Error('engine unavailable');
      });
      const { result } = renderHook(() => useRetiredSectionCount());
      expect(result.current).toBe(0);
    });

    it('reads again when the engine announces a section change', () => {
      const listeners = new Map<string, () => void>();
      mockedGetEngine.mockReturnValue({
        subscribe: (event: string, listener: () => void) => {
          listeners.set(event, listener);
          return () => listeners.delete(event);
        },
      } as never);
      mockedCounts.mockReturnValue({ ledger: 0, archived: 0 });

      const { result } = renderHook(() => useRetiredSectionCount());
      expect(result.current).toBe(0);

      mockedCounts.mockReturnValue({ ledger: 2, archived: 0 });
      act(() => listeners.get('sections')?.());
      expect(result.current).toBe(2);
    });
  });
});
