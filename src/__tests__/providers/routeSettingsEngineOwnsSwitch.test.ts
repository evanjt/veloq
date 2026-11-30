/**
 * Scenario: a linked browser switches route matching off by writing the engine
 * row alone, so the stored copy still says on. The phone then reloads or
 * relaunches.
 *
 * Expected behaviour: the engine row owns the switch. The stored copy follows
 * it, and a relaunch never writes the stale stored value back to the engine.
 */

import { useRouteSettings } from '@/features/routes/stores/RouteSettingsStore';

const STORE_KEY = 'veloq-route-settings';
const DETECTION_KEY = '__detection_enabled';

const device = {
  stored: {} as Record<string, string>,
  engine: {} as Record<string, string>,
};

const mockEngine = {
  setSetting: jest.fn((key: string, value: string) => {
    device.engine[key] = value;
  }),
  getSetting: jest.fn((key: string): string | undefined => device.engine[key]),
  triggerRefresh: jest.fn(),
};

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => mockEngine,
}));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async (key: string) => device.stored[key] ?? null),
  setSetting: jest.fn(async (key: string, value: string) => {
    device.stored[key] = value;
  }),
}));

function storedEnabled(): boolean {
  return JSON.parse(device.stored[STORE_KEY]).enabled;
}

function relaunch() {
  useRouteSettings.setState({ settings: { enabled: true }, isLoaded: false });
}

describe('the engine row owns the route matching switch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    device.stored = { [STORE_KEY]: JSON.stringify({ enabled: true }) };
    device.engine = { [DETECTION_KEY]: '0' };
    relaunch();
  });

  it('reload persists the engine value into the stored copy', async () => {
    await useRouteSettings.getState().reload();

    expect(storedEnabled()).toBe(false);
  });

  it('initialise adopts the engine value and leaves the switch off', async () => {
    await useRouteSettings.getState().initialise();

    expect(device.engine[DETECTION_KEY]).toBe('0');
    expect(useRouteSettings.getState().settings.enabled).toBe(false);
    expect(storedEnabled()).toBe(false);
  });

  it('a reload then a relaunch keeps the switch off', async () => {
    await useRouteSettings.getState().reload();
    relaunch();
    await useRouteSettings.getState().initialise();

    expect(device.engine[DETECTION_KEY]).toBe('0');
  });

  it('an engine value of on beats a stored off', async () => {
    device.stored[STORE_KEY] = JSON.stringify({ enabled: false });
    device.engine[DETECTION_KEY] = '1';

    await useRouteSettings.getState().initialise();

    expect(useRouteSettings.getState().settings.enabled).toBe(true);
    expect(storedEnabled()).toBe(true);
  });

  it('seeds the engine from the stored copy when the engine holds nothing', async () => {
    device.stored[STORE_KEY] = JSON.stringify({ enabled: false });
    device.engine = {};

    await useRouteSettings.getState().initialise();

    expect(device.engine[DETECTION_KEY]).toBe('0');
  });

  it('setEnabled writes both copies', async () => {
    await useRouteSettings.getState().setEnabled(false);

    expect(device.engine[DETECTION_KEY]).toBe('0');
    expect(storedEnabled()).toBe(false);
  });
});
