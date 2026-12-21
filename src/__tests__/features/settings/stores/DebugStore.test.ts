import {
  experimentalFromStored,
  initialiseDebugStore,
  useDebugStore,
} from '@/features/settings/stores/DebugStore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        EngineClient: {
          setMetricRecorder: jest.fn(),
          setDebugEnabled: (...args: unknown[]) => mockSetDebugEnabled(...args),
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        EngineClient: {
          setMetricRecorder: jest.fn(),
          setDebugEnabled: jest.fn(),
        },
      }),
  ])
);

jest.mock('@/shared/debug/renderTimer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/renderTimer',
    [
      () => jest.requireActual('@/shared/debug/renderTimer'),
      () => ({
        recordFFIMetric: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/shared/debug/debug', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/debug',
    [
      () => jest.requireActual('@/shared/debug/debug'),
      () => ({
        debug: { create: () => noop },
      }),
    ],
    1
  )
);

const mockSetDebugEnabled = jest.fn();

const noop = () => {};

afterAll(settleVariants);

describe('debugStoreInit', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('@/shared/debug/debug', 0);
  });

  /**
   * Scenario: the debug store is initialised at launch and again after every restore.
   * Expected behaviour: one store listener stays wired however often it is initialised,
   * so a toggle reaches the engine once.
   */

  describe('engine debug-level write from initialiseDebugStore', () => {
    beforeEach(() => {
      mockSetDebugEnabled.mockClear();
      useDebugStore.setState({ unlocked: false, enabled: false, isLoaded: false });
      return AsyncStorage.clear();
    });

    it('forwards a toggle once after repeated initialisation', async () => {
      await initialiseDebugStore();
      await initialiseDebugStore();
      await initialiseDebugStore();
      mockSetDebugEnabled.mockClear();

      await useDebugStore.getState().setEnabled(true);

      expect(mockSetDebugEnabled).toHaveBeenCalledTimes(1);
      expect(mockSetDebugEnabled).toHaveBeenCalledWith(true);
    });

    it('restores an enabled switch at launch and lowers the level when turned off', async () => {
      await AsyncStorage.setItem('veloq-debug-mode', JSON.stringify({ enabled: true }));

      await initialiseDebugStore();
      expect(mockSetDebugEnabled).toHaveBeenCalledWith(true);

      mockSetDebugEnabled.mockClear();
      await useDebugStore.getState().setEnabled(false);
      expect(mockSetDebugEnabled).toHaveBeenCalledTimes(1);
      expect(mockSetDebugEnabled).toHaveBeenCalledWith(false);
    });
  });
});

describe('experimentalFromStored', () => {
  it.each(['{not json', '{"features":', 'null', '7'])(
    'reads a stored row of %s as no choices, rewritten clean',
    (stored) => {
      expect(experimentalFromStored(stored)).toEqual({ features: {}, rewrite: true });
    }
  );

  it('drops a choice for a feature that has left the experimental page, and rewrites the row', () => {
    expect(experimentalFromStored('{"features":{"remoteLink":true}}')).toEqual({
      features: {},
      rewrite: true,
    });
  });
});
