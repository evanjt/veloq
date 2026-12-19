/**
 * Stand-ins for the screens whose iOS header and inset chrome one suite renders side by side. Each
 * family of routes needs a different set of modules stood in for: the settings screens that pad
 * their own bottom, the large-title list and form screens, and the recordings list. A module
 * mocked through `chromeMock` is a proxy that reads `screenChrome.family` on every access, so the
 * family set by `resetScreenChrome` in a `beforeEach` picks its stand-in, and a family with none
 * gets the real module.
 *
 *     jest.mock('@/shared/app', () =>
 *       require('../__shared__/screenChromeHarness').chromeMock('@/shared/app')
 *     );
 *
 * `expo-router` and `react-native-safe-area-context` already carry the setup's default mocks,
 * which a family with no stand-in of its own must keep. They are not mocked again: the family's
 * stand-in is laid over the setup's module object and taken off when the family changes.
 */

export type ChromeFamily = 'selfPadded' | 'largeTitle' | 'recordings';

interface ScreenChromeState {
  family: ChromeFamily;
  /** What `useSegments` reports for a family that stands it in. */
  segments: string[];
}

export const screenChrome: ScreenChromeState = { family: 'selfPadded', segments: [] };

type ModuleShape = Record<PropertyKey, unknown>;
type StandIns = Partial<Record<ChromeFamily, () => object>>;

/** A component that renders nothing for every export, so only the screen's own views are drawn. */
function rendersNothing(): object {
  const stub = () => null;
  return new Proxy(
    {},
    { get: (_t, key) => (key === '__esModule' || typeof key !== 'string' ? undefined : stub) }
  );
}

/**
 * The settings barrel's components that own a screen's scroll view, kept real so the scroll view a
 * route draws through them is the one looked at. Every other component of the barrel renders
 * nothing.
 */
function settingsScrollOwners(): Record<string, unknown> {
  return {
    AccountScreen: jest.requireActual('@/features/settings/components/AccountScreen').AccountScreen,
    SettingsScreen: jest.requireActual('@/features/settings/components/SettingsScreen')
      .SettingsScreen,
    LicensesScreen: jest.requireActual('@/features/settings/components/LicensesScreen')
      .LicensesScreen,
  };
}

const SECTION_CONFIG = {
  proximityThreshold: 50,
  minSectionLength: 500,
  minActivities: 3,
  divergenceThreshold: 0.2,
};

const bottomInset = () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
});

const segmentsFromState = () => ({
  ...jest.requireActual('expo-router'),
  useSegments: () => screenChrome.segments,
});

const OVERLAYS: Record<string, StandIns> = {
  'expo-router': { selfPadded: segmentsFromState, recordings: segmentsFromState },
  'react-native-safe-area-context': { selfPadded: bottomInset, recordings: bottomInset },
};

const STAND_INS: Record<string, StandIns> = {
  '@/shared/app': {
    selfPadded: () => ({
      useTheme: () => ({ isDark: false, colors: { textSecondary: '#888' } }),
      useMetricSystem: () => true,
    }),
    recordings: () => ({
      useTheme: () => ({ isDark: false, colors: { text: '#000', textSecondary: '#888' } }),
      useMetricSystem: () => true,
    }),
  },
  '@/shared/app/navigation': { selfPadded: () => ({ navigateTo: jest.fn() }) },
  '@/shared/native/engine': {
    selfPadded: () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getSectionConfig: () => ({ ...SECTION_CONFIG }),
        setSectionConfig: jest.fn(),
        subscribe: () => () => {},
      }),
      UNIFIED_CONFIG: { ...SECTION_CONFIG },
    }),
    largeTitle: () => ({
      getEngine: () => ({
        subscribe: () => () => undefined,
      }),
      isEngineReady: () => true,
    }),
  },
  '@/features/routes/hooks/useSectionRescan': {
    selfPadded: () => ({
      useSectionRescan: () => ({
        forceRescan: jest.fn(),
        isScanning: false,
        stillRunning: false,
        result: null,
        failed: false,
        clearResult: jest.fn(),
      }),
    }),
  },
  // The settings barrels render nothing but the components that own a screen's scroll view, so the
  // screen under test is the only thing whose scroll view is looked at. The large-title screens
  // also read the barrel's hooks.
  '@/features/settings': {
    selfPadded: () => {
      const owners = settingsScrollOwners();
      const stub = () => null;
      return new Proxy(
        {},
        {
          get: (_t, key) => {
            if (key === '__esModule' || typeof key !== 'string') return undefined;
            return key in owners ? owners[key] : stub;
          },
        }
      );
    },
    largeTitle: () => {
      const owners = settingsScrollOwners();
      const stub = () => null;
      return new Proxy(
        {},
        {
          get: (_target, key) => {
            if (key === '__esModule') return false;
            if (typeof key !== 'string') return undefined;
            if (key in owners) return owners[key];
            if (key.startsWith('use'))
              return () => ({
                preferences: { defaultStyle: 'outdoors', terrain3DMode: 'off' },
                data: null,
              });
            return stub;
          },
        }
      );
    },
  },
  '@/features/settings/components': { largeTitle: rendersNothing },
  '@/features/sensors': {
    selfPadded: () => ({
      ...jest.requireActual('@/features/sensors/lib/sensorRows'),
      useSensorStore: (selector: (state: object) => unknown) =>
        selector({
          scanning: false,
          discovered: [],
          knownSensors: [],
          connections: {},
          isLoaded: true,
          initialise: jest.fn(),
        }),
      startScan: jest.fn(),
      stopScan: jest.fn(),
      connectPairedSensor: jest.fn(),
      releasePairingConnections: jest.fn(),
      disconnectSensor: jest.fn(),
      requestBlePermissions: jest.fn(),
      isBleAvailable: () => true,
    }),
  },
  '@/shared/app/useAthlete': {
    largeTitle: () => ({ useAthlete: () => ({ athlete: null, data: null }) }),
  },
  '@/shared/storage/librarySize': {
    largeTitle: () => ({ getAppStorageSize: jest.fn().mockResolvedValue(0) }),
  },
  '@/features/routes/hooks/useNamedCorridors': {
    largeTitle: () => ({ useNamedCorridors: () => ({ corridors: [], remove: jest.fn() }) }),
  },
  '@/features/routes/lib/sectionDisplayNames': {
    largeTitle: () => ({ getAllSectionDisplayNames: () => ({}) }),
  },
  '@/features/recording/components/PermissionUpgradeBanner': {
    recordings: () => ({ PermissionUpgradeBanner: () => null }),
  },
  '@/features/recording/hooks/useRecordingLibrary': {
    recordings: () => ({
      useRecordingLibrary: () => ({
        entries: [],
        isLoading: false,
        uploadingId: null,
        uploadNow: jest.fn(),
        remove: jest.fn(),
        refresh: jest.fn(),
      }),
    }),
  },
};

/**
 * The real package. The self-padded settings screens render with no provider above them, so they
 * read one client of their own.
 */
export function reactQueryMock(): object {
  const realQuery = jest.requireActual('@tanstack/react-query');
  const ownClient = new realQuery.QueryClient();
  return {
    ...jest.requireActual('@tanstack/react-query'),
    useQueryClient: (...args: unknown[]) =>
      screenChrome.family === 'selfPadded' ? ownClient : realQuery.useQueryClient(...args),
  };
}

/**
 * The module at `path` as the current family sees it: its stand-in, built once, or the real
 * module when the family has none. Every trap reads the family at the time of the access.
 */
export function chromeMock(path: string): object {
  const standIns = STAND_INS[path];
  if (!standIns) throw new Error(`no screen chrome stand-ins for ${path}`);
  const built = new Map<ChromeFamily | 'actual', ModuleShape>();
  const current = (): ModuleShape => {
    const family = screenChrome.family;
    const build = standIns[family];
    const slot = build ? family : 'actual';
    let shape = built.get(slot);
    if (!shape) {
      shape = (build ? build() : jest.requireActual(path)) as ModuleShape;
      built.set(slot, shape);
    }
    return shape;
  };
  return new Proxy(
    {},
    {
      get: (_t, key) => current()[key],
      has: (_t, key) => key in current(),
      ownKeys: () => Reflect.ownKeys(current()),
      getOwnPropertyDescriptor: (_t, key) => {
        const descriptor = Reflect.getOwnPropertyDescriptor(current(), key);
        return descriptor && { ...descriptor, configurable: true };
      },
    }
  );
}

const builtOverlays = new Map<string, ModuleShape>();
const overlaid = new Map<ModuleShape, Map<PropertyKey, PropertyDescriptor | undefined>>();

/** Lays the family's stand-in over each setup-mocked module, after taking the last one off. */
function applyOverlays(family: ChromeFamily) {
  for (const [path, standIns] of Object.entries(OVERLAYS)) {
    const target = require(path) as ModuleShape;
    const saved = overlaid.get(target);
    if (saved) {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(target, key, descriptor);
        else delete target[key];
      }
      overlaid.delete(target);
    }
    const build = standIns[family];
    if (!build) continue;
    const slot = `${path} ${family}`;
    let layer = builtOverlays.get(slot);
    if (!layer) {
      layer = build() as ModuleShape;
      builtOverlays.set(slot, layer);
    }
    const keep = new Map<PropertyKey, PropertyDescriptor | undefined>();
    for (const key of Reflect.ownKeys(layer)) {
      keep.set(key, Reflect.getOwnPropertyDescriptor(target, key));
      Object.defineProperty(target, key, {
        value: layer[key],
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
    overlaid.set(target, keep);
  }
}

export function resetScreenChrome(family: ChromeFamily) {
  screenChrome.family = family;
  screenChrome.segments = [];
  applyOverlays(family);
}
