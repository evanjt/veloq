import {
  useRouteSettings,
  isRouteMatchingEnabled,
  initialiseRouteSettings,
} from '@/features/routes/stores/RouteSettingsStore';
import { getSetting } from '@/shared/storage';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(
          () => mockEngineRouteSettingsKeepsCatalogue
        ).settings,
      }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineRouteSettingsEngineOwnsSwitch,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineRouteSettingsKeepsCatalogue,
    }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(async () => null),
      setSetting: jest.fn(async () => undefined),
    }),
    () => ({
      getSetting: jest.fn(async (key: string) => mockDevice.stored[key] ?? null),
      setSetting: jest.fn(async (key: string, value: string) => {
        mockDevice.stored[key] = value;
      }),
    }),
  ])
);

const mockEngine = {
  setSetting: jest.fn(),
  getSetting: jest.fn<string | undefined, [string]>(() => undefined),
  triggerRefresh: jest.fn(),
};

const DETECTION_KEY = '__detection_enabled';

const STORE_KEY = 'veloq-route-settings';

const mockDevice = {
  stored: {} as Record<string, string>,
  engine: {} as Record<string, string>,
};

const mockEngineRouteSettingsEngineOwnsSwitch = {
  setSetting: jest.fn((key: string, value: string) => {
    mockDevice.engine[key] = value;
  }),
  getSetting: jest.fn((key: string): string | undefined => mockDevice.engine[key]),
  triggerRefresh: jest.fn(),
};

function storedEnabled(): boolean {
  return JSON.parse(mockDevice.stored[STORE_KEY]).enabled;
}

function relaunch() {
  useRouteSettings.setState({ settings: { enabled: true }, isLoaded: false });
}

const mockEngineRouteSettingsKeepsCatalogue = {
  setSetting: jest.fn(),
  getSetting: jest.fn(() => undefined),
  runClearDerived: jest.fn(),
  triggerRefresh: jest.fn(),
};

afterAll(settleVariants);

describe('routeSettingsDetectionSwitch', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: the athlete turns section detection off.
   *
   * Expected behaviour: the engine hears about it. The switch used to live in
   * TypeScript alone, so Rust kept starting a conditioning detect at the end of
   * every stored batch and the screens merely looked away. This switch is the
   * honest opt-out, so it has to reach the engine.
   */

  describe('the detection switch reaches the engine', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockEngine.getSetting.mockReturnValue(undefined);
      jest.mocked(getSetting).mockResolvedValue(null);
      useRouteSettings.setState({
        settings: {
          enabled: true,
        },
        isLoaded: true,
      });
    });

    it('writes the switch off to the engine', async () => {
      await useRouteSettings.getState().setEnabled(false);

      expect(mockEngine.setSetting).toHaveBeenCalledWith(DETECTION_KEY, '0');
    });

    vaultIt('writes the switch back on', async () => {
      await useRouteSettings.getState().setEnabled(true);

      expect(mockEngine.setSetting).toHaveBeenCalledWith(DETECTION_KEY, '1');
    });

    it('tells the engine before it asks for a refresh, so no detect slips through', async () => {
      await useRouteSettings.getState().setEnabled(true);

      expect(mockEngine.setSetting.mock.invocationCallOrder[0]).toBeLessThan(
        mockEngine.triggerRefresh.mock.invocationCallOrder[0]
      );
    });

    it('keeps the local read in step with what it wrote', async () => {
      await useRouteSettings.getState().setEnabled(false);
      expect(isRouteMatchingEnabled()).toBe(false);

      await useRouteSettings.getState().setEnabled(true);
      expect(isRouteMatchingEnabled()).toBe(true);
    });
  });

  describe('loading the saved detection switch', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockEngine.getSetting.mockReturnValue(undefined);
      useRouteSettings.setState({
        settings: { enabled: true },
        isLoaded: false,
      });
    });

    it.each([
      [false, undefined, '0'],
      [true, undefined, '1'],
    ])('reconciles enabled=%s with engine value %s', async (enabled, stored, expected) => {
      jest.mocked(getSetting).mockResolvedValue(JSON.stringify({ enabled }));
      mockEngine.getSetting.mockReturnValue(stored);

      await initialiseRouteSettings();

      expect(mockEngine.setSetting).toHaveBeenCalledWith(DETECTION_KEY, expected);
      expect(isRouteMatchingEnabled()).toBe(enabled);
      expect(mockEngine.triggerRefresh).not.toHaveBeenCalled();
    });

    it('adopts an engine value that disagrees with the stored copy instead of overwriting it', async () => {
      jest.mocked(getSetting).mockResolvedValue(JSON.stringify({ enabled: true }));
      mockEngine.getSetting.mockReturnValue('0');

      await initialiseRouteSettings();

      expect(mockEngine.setSetting).not.toHaveBeenCalled();
      expect(isRouteMatchingEnabled()).toBe(false);
    });

    vaultIt('does not rewrite an engine value already in agreement on repeated loads', async () => {
      jest.mocked(getSetting).mockResolvedValue(JSON.stringify({ enabled: false }));
      mockEngine.getSetting.mockReturnValue('0');

      await initialiseRouteSettings();
      await initialiseRouteSettings();

      expect(mockEngine.setSetting).not.toHaveBeenCalled();
    });

    it.each([null, '{}', 'invalid json'])('seeds the default for %s', async (stored) => {
      jest.mocked(getSetting).mockResolvedValue(stored);

      await initialiseRouteSettings();

      expect(mockEngine.setSetting).toHaveBeenCalledWith(DETECTION_KEY, '1');
    });

    it('still loads the preference when the engine write throws', async () => {
      jest.mocked(getSetting).mockResolvedValue(JSON.stringify({ enabled: false }));
      mockEngine.setSetting.mockImplementationOnce(() => {
        throw new Error('unavailable');
      });

      await initialiseRouteSettings();

      expect(isRouteMatchingEnabled()).toBe(false);
      expect(useRouteSettings.getState().isLoaded).toBe(true);
    });
  });
});

describe('routeSettingsEngineOwnsSwitch', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/storage', 1);
  });

  /**
   * Scenario: a linked browser switches route matching off by writing the engine
   * row alone, so the stored copy still says on. The phone then reloads or
   * relaunches.
   *
   * Expected behaviour: the engine row owns the switch. The stored copy follows
   * it, and a relaunch never writes the stale stored value back to the engine.
   */

  describe('the engine row owns the route matching switch', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockDevice.stored = { [STORE_KEY]: JSON.stringify({ enabled: true }) };
      mockDevice.engine = { [DETECTION_KEY]: '0' };
      relaunch();
    });

    it('reload persists the engine value into the stored copy', async () => {
      await useRouteSettings.getState().reload();

      expect(storedEnabled()).toBe(false);
    });

    it('initialise adopts the engine value and leaves the switch off', async () => {
      await useRouteSettings.getState().initialise();

      expect(mockDevice.engine[DETECTION_KEY]).toBe('0');
      expect(useRouteSettings.getState().settings.enabled).toBe(false);
      expect(storedEnabled()).toBe(false);
    });

    it('a reload then a relaunch keeps the switch off', async () => {
      await useRouteSettings.getState().reload();
      relaunch();
      await useRouteSettings.getState().initialise();

      expect(mockDevice.engine[DETECTION_KEY]).toBe('0');
    });

    it('an engine value of on beats a stored off', async () => {
      mockDevice.stored[STORE_KEY] = JSON.stringify({ enabled: false });
      mockDevice.engine[DETECTION_KEY] = '1';

      await useRouteSettings.getState().initialise();

      expect(useRouteSettings.getState().settings.enabled).toBe(true);
      expect(storedEnabled()).toBe(true);
    });

    it('seeds the engine from the stored copy when the engine holds nothing', async () => {
      mockDevice.stored[STORE_KEY] = JSON.stringify({ enabled: false });
      mockDevice.engine = {};

      await useRouteSettings.getState().initialise();

      expect(mockDevice.engine[DETECTION_KEY]).toBe('0');
    });

    it('setEnabled writes both copies', async () => {
      await useRouteSettings.getState().setEnabled(false);

      expect(mockDevice.engine[DETECTION_KEY]).toBe('0');
      expect(storedEnabled()).toBe(false);
    });
  });
});

describe('routeSettingsKeepsCatalogue', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: the athlete turns route matching off for a while, then on again.
   *
   * Expected behaviour: off stops detection and refreshes the screens, and wipes
   * nothing. The auto-detected sections keep their ids and lap history, so the
   * switch coming back on resumes over the same catalogue. Removing them is
   * Clear cache's job.
   */

  describe('turning route matching off keeps the catalogue', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      useRouteSettings.setState({
        settings: { enabled: true },
        isLoaded: true,
      });
    });

    it('starts no wipe when the switch goes off', async () => {
      await useRouteSettings.getState().setEnabled(false);

      expect(mockEngineRouteSettingsKeepsCatalogue.runClearDerived).not.toHaveBeenCalled();
    });

    vaultIt('still tells the engine and refreshes the screens', async () => {
      await useRouteSettings.getState().setEnabled(false);

      expect(mockEngineRouteSettingsKeepsCatalogue.setSetting).toHaveBeenCalledWith(
        '__detection_enabled',
        '0'
      );
      expect(mockEngineRouteSettingsKeepsCatalogue.triggerRefresh).toHaveBeenCalledWith('sections');
      expect(mockEngineRouteSettingsKeepsCatalogue.triggerRefresh).toHaveBeenCalledWith('groups');
    });

    it('starts no wipe over an off and on cycle', async () => {
      await useRouteSettings.getState().setEnabled(false);
      await useRouteSettings.getState().setEnabled(true);

      expect(mockEngineRouteSettingsKeepsCatalogue.triggerRefresh).toHaveBeenCalledWith(
        'activities'
      );
    });
  });
});
