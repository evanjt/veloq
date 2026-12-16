/**
 * Scenario: the root layout imports the Health Connect read on every platform,
 * and an Android build that does not link the library has no native module
 * for it.
 * Expected behaviour: loading the read does not load the library, so the app
 * opens; a permission request on such a build answers false rather than throwing.
 */
import { Platform } from 'react-native';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

// Counts each evaluation of the library: a throwing factory is not cached, so every
// require of an unlinked build evaluates it again, as Metro does before reporting fatal.
let libraryEvaluations = 0;

jest.mock('react-native-health-connect', () => {
  libraryEvaluations += 1;
  throw new Error("TurboModuleRegistry.getEnforcing(...): 'HealthConnect' could not be found.");
});

function setPlatform(os: 'android' | 'ios') {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

describe('healthConnectRead without the library linked', () => {
  beforeEach(() => {
    libraryEvaluations = 0;
  });

  afterEach(() => {
    setPlatform('ios');
  });

  it('answers both checks false without evaluating the library', async () => {
    setPlatform('android');
    const { healthConnectInstalled, requestHealthConnectAccess } =
      require('@/features/health/lib/healthConnectRead') as typeof import('@/features/health/lib/healthConnectRead');
    await expect(healthConnectInstalled()).resolves.toBe(false);
    await expect(requestHealthConnectAccess()).resolves.toBe(false);
    expect(libraryEvaluations).toBe(0);
  });

  it('loads without loading the Health Connect library', () => {
    setPlatform('android');
    expect(() => require('@/features/health/lib/healthConnectRead')).not.toThrow();
  });

  it('answers false for a permission request when the library is missing', async () => {
    setPlatform('android');
    const { requestHealthConnectAccess } = require('@/features/health/lib/healthConnectRead');
    await expect(requestHealthConnectAccess()).resolves.toBe(false);
  });

  it('answers false for the installed check when the library is missing', async () => {
    setPlatform('android');
    const { healthConnectInstalled } = require('@/features/health/lib/healthConnectRead');
    await expect(healthConnectInstalled()).resolves.toBe(false);
  });
});

describe('healthConnectInstalled with the library linked', () => {
  const SDK_UNAVAILABLE = 1;
  const SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED = 2;
  const SDK_AVAILABLE = 3;

  // Loads the read fresh against a library that reports the given SDK status, on the given
  // platform, in a build that links its native module. The platform is read at load, so it is set on the fresh react-native before the
  // read is required.
  function loadWithLibrary(status: () => Promise<number>, os: 'android' | 'ios' = 'android') {
    const getSdkStatus = jest.fn(status);
    const openClient = jest.fn(async () => true);
    jest.resetModules();
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: {
        SDK_UNAVAILABLE,
        SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED,
        SDK_AVAILABLE,
      },
      getSdkStatus,
      initialize: () => {
        return openClient();
      },
    }));
    const fresh = require('react-native') as typeof import('react-native');
    Object.defineProperty(fresh.Platform, 'OS', { configurable: true, get: () => os });
    jest
      .spyOn(fresh.TurboModuleRegistry, 'get')
      .mockImplementation((name: string) => (name === 'HealthConnect' ? {} : null));
    const read =
      require('@/features/health/lib/healthConnectRead') as typeof import('@/features/health/lib/healthConnectRead');
    return { read, getSdkStatus, openClient };
  }

  it('answers true when the SDK is available, without opening its client', async () => {
    const { read, getSdkStatus, openClient } = loadWithLibrary(async () => SDK_AVAILABLE);
    await expect(read.healthConnectInstalled()).resolves.toBe(true);
    expect(getSdkStatus).toHaveBeenCalledTimes(1);
    expect(openClient).not.toHaveBeenCalled();
  });

  it('answers false when the SDK is unavailable, without opening its client', async () => {
    const { read, openClient } = loadWithLibrary(async () => SDK_UNAVAILABLE);
    await expect(read.healthConnectInstalled()).resolves.toBe(false);
    expect(openClient).not.toHaveBeenCalled();
  });

  it('answers false when the SDK needs a provider update, without opening its client', async () => {
    const { read, openClient } = loadWithLibrary(
      async () => SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED
    );
    await expect(read.healthConnectInstalled()).resolves.toBe(false);
    expect(openClient).not.toHaveBeenCalled();
  });

  it('answers false when the status read throws', async () => {
    const { read } = loadWithLibrary(async () => {
      throw new Error('provider query failed');
    });
    await expect(read.healthConnectInstalled()).resolves.toBe(false);
  });

  it('answers false on iOS without reading the library', async () => {
    const { read, getSdkStatus } = loadWithLibrary(async () => SDK_AVAILABLE, 'ios');
    await expect(read.healthConnectInstalled()).resolves.toBe(false);
    expect(getSdkStatus).not.toHaveBeenCalled();
  });
});

describe('asking for routes on a read the athlete did not start', () => {
  // Once every route is shared the platform answers the request with no dialog, while a
  // plain read still withholds the route.
  async function askedWith(allRoutesShared: boolean, askForRoutes?: boolean) {
    const sync = jest.fn(async (..._args: unknown[]) => undefined);
    jest.resetModules();
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: { SDK_AVAILABLE: 3 },
      getSdkStatus: async () => 3,
      initialize: async () => true,
      getGrantedPermissions: async () => [{ accessType: 'read', recordType: 'ExerciseSession' }],
      ExerciseType: {},
    }));
    jest.doMock('@/features/health/lib/healthConnectSync', () => ({
      syncHealthConnect: sync,
      syncHealthConnectWellness: async () => undefined,
    }));
    const fresh = require('react-native') as typeof import('react-native');
    Object.defineProperty(fresh.Platform, 'OS', { configurable: true, get: () => 'android' });
    jest.spyOn(fresh.TurboModuleRegistry, 'get').mockImplementation(() => ({}) as never);
    const check = jest.spyOn(fresh.PermissionsAndroid, 'check').mockResolvedValue(allRoutesShared);
    const { readHealthConnect } =
      require('@/features/health/lib/healthConnectRead') as typeof import('@/features/health/lib/healthConnectRead');
    await readHealthConnect(askForRoutes === undefined ? {} : { askForRoutes });
    if (!askForRoutes) {
      expect(check).toHaveBeenCalledWith('android.permission.health.READ_EXERCISE_ROUTES');
    }
    return sync.mock.calls[0]?.[3];
  }

  it('asks when every route is already shared', async () => {
    await expect(askedWith(true)).resolves.toEqual({ askForRoutes: true });
  });

  it('does not ask when routes are not shared', async () => {
    await expect(askedWith(false)).resolves.toEqual({ askForRoutes: false });
  });

  it('asks on a read the athlete started whatever is shared', async () => {
    await expect(askedWith(false, true)).resolves.toEqual({ askForRoutes: true });
  });
});
