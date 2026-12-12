/**
 * Scenario: the root layout imports the Health Connect read on every platform,
 * and an Android build that does not link the library has no native module
 * for it.
 * Expected behaviour: loading the read does not load the library, so the app
 * opens; a permission request on such a build answers false rather than throwing.
 */
import { Platform } from 'react-native';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('react-native-health-connect', () => {
  throw new Error("TurboModuleRegistry.getEnforcing(...): 'HealthConnect' could not be found.");
});

function setPlatform(os: 'android' | 'ios') {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

describe('healthConnectRead without the library linked', () => {
  afterEach(() => {
    setPlatform('ios');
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
});
