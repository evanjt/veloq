import { act, renderHook, waitFor } from '@testing-library/react-native';
import {
  useCustomSections,
  type CreateSectionParams,
} from '@/features/routes/hooks/useCustomSections';
import { getEngine } from '@/shared/native/engine';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { useCacheDays } from '@/shared/app/useCacheDays';
import type { Section as NativeSection } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
        decodeCoords: () => [],
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
        decodeCoords: () => [],
      }),
  ])
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('@/shared/native/useEngineSubscription', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/useEngineSubscription',
    [
      () => ({ useEngineSubscription: () => 0 }),
      () => jest.requireActual('@/shared/native/useEngineSubscription'),
    ]
  )
);

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQuery: () => ({ data: [], isLoading: false, error: null, refetch: jest.fn() }),
      useQueryClient: () => ({
        invalidateQueries: jest.fn().mockResolvedValue(undefined),
        setQueryData: jest.fn(),
      }),
    }),
    () => jest.requireActual('@tanstack/react-query'),
  ])
);

const mockedGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

function engine() {
  return {
    createSectionFromIndices: jest.fn(
      (_activityId: string, _start: number, _end: number, _sport: string, _name?: string) =>
        'custom_1'
    ),
    getSectionById: jest.fn(() => ({
      id: 'custom_1',
      name: 'Section 1',
      encodedPolyline: '',
      distanceMeters: 1200,
      createdAt: '2026-01-01T00:00:00Z',
    })),
    deleteSection: jest.fn(() => true),
    setSectionName: jest.fn(() => 'saved'),
  };
}

const INPUT = { sourceActivityId: 'a1', startIndex: 0, endIndex: 10, sportType: 'Ride' };

const AUTO_IDS = Array.from({ length: 40 }, (_, i) => `auto-${i}`);

function createdSection() {
  return {
    id: 'custom-1',
    encodedPolyline: '',
    distanceMeters: 1200,
    sportTypes: ['Ride'],
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function engineSupersededIsOneEngineRead() {
  return {
    getSectionsByType: jest.fn((type: string) =>
      type === 'auto'
        ? AUTO_IDS.map((id) => ({ id, encodedPolyline: '', sportTypes: ['Ride'] }))
        : []
    ),
    createSectionFromIndices: jest.fn(() => 'custom-1'),
    getSectionById: jest.fn(() => createdSection()),
  };
}

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

async function createOne(mock: ReturnType<typeof engineSupersededIsOneEngineRead>) {
  mockedGetEngine.mockReturnValue(mock as never);
  const { result } = await renderHook(() => useCustomSections(), { wrapper });
  await act(async () => {
    await result.current.createSection({
      startIndex: 0,
      endIndex: 10,
      sourceActivityId: 'act-1',
      sportType: 'Ride',
    });
  });
}

const engineUseCustomSections = {
  getSectionsByType: jest.fn(() => []),
  getActivityCount: jest.fn(() => 0),
  subscribe: jest.fn(() => () => {}),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let client: QueryClient;

function wrapperUseCustomSections({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

const nativeSection = {
  id: 'custom-1',
  sectionType: 'custom',
  sportTypes: ['Ride'],
  encodedPolyline: new ArrayBuffer(0),
  representativeActivityId: 'act-1',
  activityIds: ['act-1'],
  visitCount: 1,
  distanceMeters: 1000,
  createdAt: '2026-01-01T00:00:00Z',
} as unknown as NativeSection;

function engineCustomSectionName() {
  return {
    getSectionsByType: jest.fn(() => []),
    createSectionFromIndices: jest.fn((..._args: unknown[]) => 'custom-1'),
    getSectionById: jest.fn(() => ({
      id: 'custom-1',
      encodedPolyline: '',
      distanceMeters: 1200,
      sportTypes: ['Ride'],
      createdAt: '2026-01-01T00:00:00Z',
    })),
    subscribe: jest.fn(() => jest.fn()),
  };
}

function wrapperCustomSectionName({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

async function nameSentToEngine(name?: string): Promise<unknown> {
  const mock = engineCustomSectionName();
  mockedGetEngine.mockReturnValue(mock as never);
  const { result } = await renderHook(() => useCustomSections(), {
    wrapper: wrapperCustomSectionName,
  });
  const params: CreateSectionParams = {
    startIndex: 0,
    endIndex: 10,
    sourceActivityId: 'act-1',
    sportType: 'Ride',
    ...(name === undefined ? {} : { name }),
  };
  await act(async () => {
    await result.current.createSection(params);
  });
  return mock.createSectionFromIndices.mock.calls[0][4];
}

afterAll(settleVariants);

describe('useCustomSectionsNames', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/useEngineSubscription', 0);
    useVariant('@tanstack/react-query', 0);
  });

  describe('custom section names', () => {
    it('saves an absent or blank name as no name, so the section is shown under its number', async () => {
      const mockEngine = engine();
      mockedGetEngine.mockReturnValue(mockEngine as never);
      const { result } = await renderHook(() => useCustomSections());

      await act(async () => {
        await result.current.createSection(INPUT);
        await result.current.createSection({ ...INPUT, name: '  ' });
      });

      const calls = mockEngine.createSectionFromIndices.mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0][4]).toBeUndefined();
      expect(calls[1][4]).toBeUndefined();
    });

    it('passes an explicit name unchanged', async () => {
      const mockEngine = engine();
      mockedGetEngine.mockReturnValue(mockEngine as never);
      const { result } = await renderHook(() => useCustomSections());

      await act(async () => {
        await result.current.createSection({ ...INPUT, name: 'Col de la Croix' });
      });

      expect(mockEngine.createSectionFromIndices).toHaveBeenCalledWith(
        'a1',
        0,
        10,
        'Ride',
        'Col de la Croix'
      );
    });

    it('rejects a rename the engine refused', async () => {
      const mockEngine = engine();
      mockEngine.setSectionName.mockReturnValue('failed');
      mockedGetEngine.mockReturnValue(mockEngine as never);
      const { result } = await renderHook(() => useCustomSections());

      await expect(result.current.renameSection('custom_1', 'Taken')).rejects.toMatchObject({
        reason: 'failed',
      });
    });

    vaultIt('rejects a rename to a taken name with the name-taken reason', async () => {
      const mockEngine = engine();
      mockEngine.setSectionName.mockReturnValue('nameTaken');
      mockedGetEngine.mockReturnValue(mockEngine as never);
      const { result } = await renderHook(() => useCustomSections());

      await expect(result.current.renameSection('custom_1', 'Taken')).rejects.toMatchObject({
        reason: 'nameTaken',
      });
    });

    vaultIt('keeps create and delete supersession inside each engine mutation', async () => {
      const mockEngine = engine();
      mockedGetEngine.mockReturnValue(mockEngine as never);
      const { result } = await renderHook(() => useCustomSections());

      await act(async () => {
        await result.current.createSection(INPUT);
        await result.current.removeSection('custom_1');
      });

      expect(mockEngine.createSectionFromIndices).toHaveBeenCalledTimes(1);
      expect(mockEngine.deleteSection).toHaveBeenCalledWith('custom_1');
    });
  });
});

describe('supersededIsOneEngineRead', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/useEngineSubscription', 1);
    useVariant('@tanstack/react-query', 1);
  });

  /**
   * Scenario: creating a custom section hides the auto sections it covers.
   * Expected behaviour: one engine mutation commits both the section and the
   * coverage decision, and a failed mutation leaves no partial result in JS.
   */

  describe('the superseded lookup after a custom section is created', () => {
    beforeEach(() => jest.clearAllMocks());

    it('makes one engine mutation without a follow-up supersession read', async () => {
      const mock = engineSupersededIsOneEngineRead();
      await createOne(mock);

      expect(mock.createSectionFromIndices).toHaveBeenCalledTimes(1);
    });

    vaultIt('never reads the auto section list into JavaScript', async () => {
      const mock = engineSupersededIsOneEngineRead();
      await createOne(mock);

      expect(mock.getSectionsByType).not.toHaveBeenCalledWith('auto');
    });

    it('propagates a failed atomic creation without reading a partial section', async () => {
      const mock = engineSupersededIsOneEngineRead();
      mock.createSectionFromIndices.mockImplementation(() => {
        throw new Error('create rolled back');
      });
      mockedGetEngine.mockReturnValue(mock as never);

      const { result } = await renderHook(() => useCustomSections(), { wrapper });
      await act(async () => {
        await expect(
          result.current.createSection({
            startIndex: 0,
            endIndex: 10,
            sourceActivityId: 'act-1',
            sportType: 'Ride',
          })
        ).rejects.toThrow('create rolled back');
      });

      expect(mock.getSectionById).not.toHaveBeenCalled();
    });

    vaultIt('makes one mutation on each call, including the second', async () => {
      const mock = engineSupersededIsOneEngineRead();
      mockedGetEngine.mockReturnValue(mock as never);
      const { result } = await renderHook(() => useCustomSections(), { wrapper });
      await act(async () => {
        await result.current.createSection({
          startIndex: 0,
          endIndex: 10,
          sourceActivityId: 'act-1',
          sportType: 'Ride',
        });
        await result.current.createSection({
          startIndex: 11,
          endIndex: 20,
          sourceActivityId: 'act-1',
          sportType: 'Ride',
        });
      });

      expect(mock.createSectionFromIndices).toHaveBeenCalledTimes(2);
    });
  });
});

vaultDescribe('useCustomSections', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/shared/native/useEngineSubscription', 1);
    useVariant('@tanstack/react-query', 1);
  });

  describe('activityDetailFanOut', () => {
    beforeAll(() => {
      useVariant('veloqrs', 2);
    });

    /**
     * Scenario: the activity detail screen reads the engine once, through the
     * activity detail read.
     * Expected behaviour: every hook the screen mounts takes its slice of that
     * bundle as pre-computed input and makes no engine read of its own.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      mockGetEngine.mockReturnValue(
        engineUseCustomSections as unknown as ReturnType<typeof getEngine>
      );
    });

    afterEach(() => {
      client.clear();
    });

    describe('activity detail fan-out', () => {
      it('reads no custom sections when the bundle already carried them', async () => {
        const { result } = await renderHook(
          () => useCustomSections({ preComputedSections: [nativeSection] }),
          { wrapper: wrapperUseCustomSections }
        );

        await waitFor(() => expect(result.current.sections).toHaveLength(1));
        expect(engineUseCustomSections.getSectionsByType).not.toHaveBeenCalled();
      });

      it('reads no custom sections when the bundle carried an empty list', async () => {
        const { result } = await renderHook(() => useCustomSections({ preComputedSections: [] }), {
          wrapper: wrapperUseCustomSections,
        });

        expect(result.current.sections).toEqual([]);
        expect(engineUseCustomSections.getSectionsByType).not.toHaveBeenCalled();
      });

      it('reads no activity count when the bundle already carried it', async () => {
        await renderHook(() => useCacheDays(42), { wrapper: wrapperUseCustomSections });

        expect(engineUseCustomSections.getActivityCount).not.toHaveBeenCalled();
      });
    });
  });

  describe('customSectionName', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: a custom section is created with no name, an explicit name, or a
     * blank one.
     * Expected behaviour: the engine receives the explicit name unchanged and no
     * name otherwise, so the section is shown under the number the engine gives
     * it. It never receives an empty string or a generated name.
     */

    describe('the name a custom section is created with', () => {
      beforeEach(() => jest.clearAllMocks());

      it('is no name when none is given', async () => {
        expect(await nameSentToEngine()).toBeUndefined();
      });

      it('is the explicit name, unchanged', async () => {
        expect(await nameSentToEngine('Hill repeats')).toBe('Hill repeats');
      });

      it.each(['', '   '])('is no name for the blank name %j', async (blank) => {
        expect(await nameSentToEngine(blank)).toBeUndefined();
      });
    });
  });
});
