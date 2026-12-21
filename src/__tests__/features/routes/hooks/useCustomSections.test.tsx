import { act, renderHook } from '@testing-library/react-native';
import { useCustomSections } from '@/features/routes/hooks/useCustomSections';
import { getEngine } from '@/shared/native/engine';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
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
  });
});
