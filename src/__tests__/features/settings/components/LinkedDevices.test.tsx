import React from 'react';
import { act, fireEvent, render, within, waitFor } from '@testing-library/react-native';
import { useCameraPermissions } from 'expo-camera';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { LinkedDevices } from '@/features/settings/components/LinkedDevices';
import { LinkedDeviceScreen } from '@/features/settings/components/LinkedDeviceScreen';
import { PairingAskSheet } from '@/features/settings/components/PairingAskSheet';
import type { FfiPairingAsk } from 'veloqrs';
import * as Clipboard from 'expo-clipboard';
import { RemoteLinkSheet } from '@/features/settings/components/RemoteLinkSheet';
import { remoteLink } from '@/features/settings/lib/deviceLink/remoteLinkSession';
import { useRemoteLinkStatus } from '@/shared/app/remoteLinkStatus';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { AppState, type AppStateStatus } from 'react-native';
import { serviceAnnouncer } from '@/shared/native/serviceAnnouncer';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { useFocusEffect } from 'expo-router';

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));

jest.mock('expo-router', () => {
  function Stack() {
    return null;
  }
  Stack.Screen = function Screen() {
    return null;
  };
  return {
    ...jest.requireActual('expo-router'),
    Stack,
    useFocusEffect: jest.fn(),
  };
});

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app/sheetRequest', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/sheetRequest', [
    () => ({ useSheetOpener: () => mockOpenSheet }),
    () => jest.requireActual('@/shared/app/sheetRequest'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      ...jest.requireActual('@/shared/native/engine'),
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      ...jest.requireActual('@/shared/native/engine'),
      isEngineReady: () => true,
      getEngine: () => ({ subscribe: () => () => undefined }),
    }),
  ])
);

jest.mock('expo-camera', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-camera', [
    () => ({
      ...jest.requireActual('expo-camera'),
      CameraView: (props: CameraProps) => {
        camera.props = props;
        return null;
      },
      useCameraPermissions: jest.fn(),
    }),
    () => jest.requireActual('expo-camera'),
  ])
);

jest.mock('@/shared/app/permissions/notifications', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/permissions/notifications',
    [
      () => ({
        readNotificationPermission: async () => mockPermission.outcome,
        requestNotificationPermissionOutcome: () => mockRequestPermission(),
        useNotificationPermission: () => ({
          outcome: mockPermission.outcome,
          request: mockRequestPermission,
        }),
      }),
      () => jest.requireActual('@/shared/app/permissions/notifications'),
    ]
  )
);

jest.mock('@/shared/ui/dialog', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/dialog', [
    () => ({
      confirmAction: (args: unknown) => mockConfirmAction(args),
    }),
    () => ({ confirmAction: jest.fn() }),
    () => jest.requireActual('@/shared/ui/dialog'),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        remote: {
          linkedDevicesScreen: jest.fn(),
          setLinkEndpoints: jest.fn(),
          probeRelay: jest.fn(),
          removeLinkedDevice: jest.fn(),
          disconnectLinkedDevice: jest.fn(),
          disconnectLinkedConnection: jest.fn(),
          renameLinkedDevice: jest.fn(),
          disconnectAll: jest.fn(),
          beginPairing: jest.fn(),
          pairingAsk: jest.fn(),
          confirmPairingGranting: jest.fn(),
          cancelPairing: jest.fn(),
          directAddress: jest.fn(),
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        remote: {
          linkedDevicesScreen: jest.fn(() => ({ browsers: [], refusedToday: 0 })),
          removeLinkedDevice: jest.fn(),
          disconnectLinkedDevice: jest.fn(),
          renameLinkedDevice: jest.fn(),
          setLinkedDeviceScope: jest.fn(),
          directAddress: jest.fn(),
        },
        settings: { getSetting: jest.fn(), setSetting: jest.fn() },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        remote: {
          linkedDevicesScreen: jest.fn(() => ({ browsers: [], refusedToday: 0 })),
          directAddress: jest.fn(),
          directAnnouncement: jest.fn(),
        },
        settings: { getSetting: jest.fn(), setSetting: jest.fn() },
      }),
  ])
);

jest.mock('@/features/settings/lib/deviceLink/remoteLinkSession', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/deviceLink/remoteLinkSession',
    [
      () => ({
        remoteLink: { refresh: jest.fn(), join: jest.fn(), leave: jest.fn() },
      }),
      () => ({
        remoteLink: { refresh: jest.fn(), join: jest.fn(), leave: jest.fn() },
        disconnectRemoteLink: jest.fn(),
      }),
    ]
  )
);

jest.mock('expo-clipboard', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-clipboard',
    [
      () => jest.requireActual('expo-clipboard'),
      () => ({
        ...jest.requireActual('expo-clipboard'),
        setStringAsync: jest.fn(() => Promise.resolve(true)),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/serviceAnnouncer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/serviceAnnouncer',
    [
      () => jest.requireActual('@/shared/native/serviceAnnouncer'),
      () => ({
        serviceAnnouncer: { advertise: jest.fn(), stop: jest.fn() },
      }),
    ],
    1
  )
);

const mockOpened: { route: string; input: unknown; settle: (result: unknown) => void }[] = [];

const mockOpenSheet = (route: string, input: unknown) =>
  new Promise((settle) => mockOpened.push({ route, input, settle }));

const listeners = new Map<string, Set<() => void>>();

const mockEngine = {
  subscribe: (event: string, callback: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    listeners.set(event, set.add(callback));
    return () => set.delete(callback);
  },
};

const emit = (event: string) => listeners.get(event)?.forEach((callback) => callback());

type CameraProps = { onBarcodeScanned?: (result: { data: string }) => void };

const camera: { props: CameraProps } = { props: {} };

const mockPermission: { outcome: 'granted' | 'askable' | 'blocked' } = { outcome: 'granted' };

const mockRequestPermission = jest.fn(async () => mockPermission.outcome);

const mockConfirmAction = jest.fn();

// Read through the selected variant of the engine stand-in on every use.
const mockRemote = new Proxy({} as Record<string, jest.Mock>, {
  get: (_target, member: string) =>
    (jest.requireMock('veloqrs').remote as Record<string, jest.Mock>)[member],
});

const mockLink = jest.requireMock('@/features/settings/lib/deviceLink/remoteLinkSession')
  .remoteLink as Record<string, jest.Mock>;

const LAPTOP = {
  id: '7',
  name: 'Firefox on Linux',
  createdAt: 1_700_000_000,
  lastSeenAt: null,
  kind: 'browser',
  scope: ['read', 'edit', 'import', 'delete'],
};

const TABLET = {
  id: '8',
  name: 'Chrome on Android',
  createdAt: 1_700_000_001,
  lastSeenAt: null,
  kind: 'browser',
  scope: ['read'],
};

const ASK = { name: 'Chrome on Windows', kind: 'browser', scope: ['read', 'edit', 'import'] };

const NEWEST = {
  deviceId: '7',
  method: 'section.rename',
  targetId: 's_a',
  summary: 'Renamed section Climb 1 to Col',
  at: 1_700_000_200,
};

const OLDER = {
  deviceId: '7',
  method: 'section.rename',
  targetId: 's_b',
  summary: 'Renamed section Climb 2 to Ridge',
  at: 1_700_000_100,
};

const held: {
  devices: unknown[];
  writes: (id: string) => unknown[];
  connections: (id: string) => unknown[];
  live: (id: string) => unknown[];
  refusedToday: number;
  relay: string | undefined;
  stun: string | undefined;
} = {
  devices: [],
  writes: () => [],
  connections: () => [],
  live: () => [],
  refusedToday: 0,
  relay: undefined,
  stun: undefined,
};

const ROOM = 'room-0123456789abcdefghij';

const GOOD_CODE = '{"v":1,"room":"room-0123456789abcdefghij"}';

type Confirm = { onConfirm: () => void; onCancel?: () => void };

const lastConfirm = (): Confirm => mockConfirmAction.mock.calls.at(-1)[0] as Confirm;

async function askSheet() {
  const opened = mockOpened.at(-1);
  expect(opened?.route).toBe('sheets/pairing-ask');
  return render(
    <PairingAskSheet
      ask={opened?.input as FfiPairingAsk}
      onAnswer={(value) => opened?.settle({ kind: 'selected', value })}
    />
  );
}

/** Open the collapsed Advanced section, where the typed code and the tuning controls sit. */
async function openAdvanced(tree: Pick<Awaited<ReturnType<typeof render>>, 'getByTestId'>) {
  await act(async () => fireEvent.press(tree.getByTestId('remote-link-advanced')));
}

async function scan(tree: Awaited<ReturnType<typeof render>>, data: string) {
  await act(async () => fireEvent.press(tree.getByTestId('remote-link-link')));
  const handler = camera.props.onBarcodeScanned;
  expect(handler).toBeDefined();
  await act(async () => handler?.({ data }));
}

// Read through the selected variant of the engine stand-in on every use.
const mockSettings = new Proxy({} as Record<string, jest.Mock>, {
  get: (_target, member: string) =>
    (jest.requireMock('veloqrs').settings as Record<string, jest.Mock>)[member],
});

const initialLinkStatus = useRemoteLinkStatus.getState();

const LIVE = {
  id: '7',
  name: 'Firefox on Linux',
  createdAt: 1_699_000_000,
  lastSeenAt: 1_700_000_000,
  connectedSince: 1_700_000_000,
  kind: 'browser',
  scope: ['read', 'edit'],
};

const IDLE = {
  id: '9',
  name: 'Chrome on Android',
  createdAt: 1_698_000_000,
  lastSeenAt: null,
  kind: 'browser',
  scope: ['read'],
};

const mocks = jest.requireMock('veloqrs') as {
  remote: Record<string, jest.Mock>;
  settings: Record<string, jest.Mock>;
};

const announcer = serviceAnnouncer as unknown as { advertise: jest.Mock; stop: jest.Mock };

const ANNOUNCED = {
  serviceType: '_veloq._udp',
  name: 'Veloq 1a2b',
  port: 49152,
  txt: [
    { key: 'v', value: '4' },
    { key: 'fp', value: '1a2b3c4d5e6f7081' },
  ],
};

const SERVICE = {
  type: '_veloq._udp',
  name: 'Veloq 1a2b',
  port: 49152,
  txt: { v: '4', fp: '1a2b3c4d5e6f7081' },
};

const changeListeners: ((state: AppStateStatus) => void)[] = [];

function appState(state: AppStateStatus) {
  act(() => {
    for (const listener of changeListeners) listener(state);
  });
}

afterAll(settleVariants);

describe('LinkedDevices', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/sheetRequest', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-camera', 0);
    useVariant('@/shared/app/permissions/notifications', 0);
    useVariant('@/shared/ui/dialog', 0);
    useVariant('veloqrs', 0);
    useVariant('@/features/settings/lib/deviceLink/remoteLinkSession', 0);
    useVariant('expo-clipboard', 0);
    useVariant('@/shared/native/serviceAnnouncer', 0);
  });

  /**
   * Scenario: the athlete manages the browsers linked to the library, and links
   * a new one by scanning the code its page shows.
   *
   * Expected behaviour: removing asks first, then unlinks the browser and closes
   * its room. A code the engine refuses joins no room. A good code waits in the
   * browser's room; once the browser proves the secret the athlete is asked, and
   * only an accept links it. Either answer leaves the pairing room.
   */

  /** The sheets the screen opened, each with the settle its route would call. */

  /** What the engine's one screen read holds, set per test. */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockOpened.length = 0;
    camera.props = {};
    (useCameraPermissions as jest.Mock).mockReturnValue([
      { status: 'granted', granted: true, canAskAgain: true },
      jest.fn(),
      jest.fn().mockResolvedValue(undefined),
    ]);
    mockPermission.outcome = 'granted';
    held.devices = [LAPTOP];
    held.writes = () => [];
    held.connections = () => [];
    held.live = () => [];
    held.refusedToday = 0;
    held.relay = undefined;
    held.stun = undefined;
    mockRemote.linkedDevicesScreen.mockImplementation(() => ({
      browsers: (held.devices as { id: string }[]).map((device) => ({
        device,
        writes: held.writes(device.id),
        connections: held.connections(device.id),
        live: held.live(device.id),
      })),
      refusedToday: held.refusedToday,
      relay: held.relay,
      stun: held.stun,
    }));
    mockRemote.setLinkEndpoints.mockImplementation((relay?: string, stun?: string) => ({
      relay,
      stun,
    }));
    mockRemote.probeRelay.mockResolvedValue(true);
    mockRemote.pairingAsk.mockReturnValue(null);
    mockRemote.beginPairing.mockImplementation((qr: string) => {
      if (qr !== GOOD_CODE) throw new Error('pairing refused: Malformed');
      return { room: ROOM, kind: 'browser' };
    });
  });

  afterEach(() => jest.useRealTimers());

  /** The pairing ask sheet the screen opened, rendered as its route renders it. */

  describe('linked devices', () => {
    it("shows the phone's relay and STUN as the engine holds them", async () => {
      held.relay = 'wss://relay.example.test/rooms/';
      held.stun = '203.0.113.9:3478';
      const tree = await render(<LinkedDevices />);
      await openAdvanced(tree);
      expect(tree.getByTestId('remote-link-relay').props.value).toBe(
        'wss://relay.example.test/rooms/'
      );
      expect(tree.getByTestId('remote-link-stun').props.value).toBe('203.0.113.9:3478');
    });

    it('sets the relay and STUN through the engine, a blank one meaning the default', async () => {
      const tree = await render(<LinkedDevices />);
      await openAdvanced(tree);
      await act(async () =>
        fireEvent.changeText(
          tree.getByTestId('remote-link-relay'),
          ' wss://relay.example.test/rooms/ '
        )
      );
      await act(async () => fireEvent.press(tree.getByTestId('remote-link-endpoints-save')));
      expect(mockRemote.setLinkEndpoints).toHaveBeenCalledWith(
        'wss://relay.example.test/rooms/',
        undefined
      );
      expect(mockLink.refresh).toHaveBeenCalled();
    });

    it("shows a refusal in the engine's words and keeps what was typed", async () => {
      mockRemote.setLinkEndpoints.mockImplementation(() => {
        throw { tag: 'ParseError', inner: { msg: 'relay must start with wss://' } };
      });
      const tree = await render(<LinkedDevices />);
      await openAdvanced(tree);
      await act(async () =>
        fireEvent.changeText(tree.getByTestId('remote-link-relay'), 'ftp://x/')
      );
      await act(async () => fireEvent.press(tree.getByTestId('remote-link-endpoints-save')));
      expect(tree.getByText('relay must start with wss://')).toBeTruthy();
      expect(tree.getByTestId('remote-link-relay').props.value).toBe('ftp://x/');
    });

    const saveRelay = async (tree: Awaited<ReturnType<typeof render>>, relay: string) => {
      await act(async () => fireEvent.changeText(tree.getByTestId('remote-link-relay'), relay));
      await act(async () => fireEvent.press(tree.getByTestId('remote-link-endpoints-save')));
    };

    it('says a saved relay did not answer', async () => {
      mockRemote.probeRelay.mockResolvedValue(false);
      const tree = await render(<LinkedDevices />);
      await openAdvanced(tree);
      await saveRelay(tree, 'wss://relay.example.test/rooms/');
      expect(tree.getByText('remoteLink.relayNoAnswer')).toBeTruthy();
    });

    vaultIt('says a saved relay answered, until the address is edited', async () => {
      const tree = await render(<LinkedDevices />);
      await openAdvanced(tree);
      await saveRelay(tree, 'wss://relay.example.test/rooms/');
      expect(tree.getByText('remoteLink.relayAnswered')).toBeTruthy();
      await act(async () =>
        fireEvent.changeText(tree.getByTestId('remote-link-relay'), 'wss://other.example.test/')
      );
      expect(tree.queryByTestId('remote-link-relay-probe')).toBeNull();
    });

    vaultIt('asks nothing when the default relay is saved', async () => {
      const tree = await render(<LinkedDevices />);
      await openAdvanced(tree);
      await saveRelay(tree, ' ');
      expect(mockRemote.probeRelay).not.toHaveBeenCalled();
      expect(tree.queryByTestId('remote-link-relay-probe')).toBeNull();
    });

    vaultIt('drops the answer for an address replaced while it was awaited', async () => {
      let answerFirst: (answered: boolean) => void = () => undefined;
      mockRemote.probeRelay.mockImplementationOnce(
        () => new Promise<boolean>((resolve) => (answerFirst = resolve))
      );
      const tree = await render(<LinkedDevices />);
      await openAdvanced(tree);
      await saveRelay(tree, 'wss://relay.example.test/rooms/');
      expect(tree.getByText('remoteLink.relayChecking')).toBeTruthy();
      await saveRelay(tree, 'wss://other.example.test/');
      await act(async () => answerFirst(false));
      expect(tree.getByText('remoteLink.relayAnswered')).toBeTruthy();
    });

    it('lists a paired watch as a read-only reader the platform owns, with no remove', async () => {
      held.devices = [
        { id: 'watch-ios', name: 'Apple Watch', kind: 'watch', createdAt: 1, lastSeenAt: 2 },
      ];
      const tree = await render(<LinkedDeviceScreen id="watch-ios" />);
      expect(tree.getByText('Apple Watch')).toBeTruthy();
      expect(tree.getByText('remoteLink.watchScope')).toBeTruthy();
      expect(tree.getByTestId('linked-watch-owned')).toBeTruthy();
      expect(tree.queryByTestId('linked-device-remove')).toBeNull();
      expect(tree.queryByTestId('linked-device-rename-watch-ios')).toBeNull();
    });

    it('removes a browser only once the athlete confirms, and closes its room', async () => {
      const tree = await render(<LinkedDeviceScreen id="7" />);
      await act(async () => fireEvent.press(tree.getByTestId('linked-device-remove')));
      expect(mockRemote.removeLinkedDevice).not.toHaveBeenCalled();

      held.devices = [];
      await act(async () => lastConfirm().onConfirm());

      expect(mockRemote.removeLinkedDevice).toHaveBeenCalledWith('7');
      expect(mockLink.refresh).toHaveBeenCalled();
      expect(goBack).toHaveBeenCalledTimes(1);
    });

    it('opens a browser detail listing each stored connection with its network', async () => {
      held.connections = () => [
        {
          deviceId: '7',
          startedAt: 1_700_000_300,
          endedAt: undefined,
          endReason: undefined,
          remoteAddress: '198.51.100.20',
          thisNetwork: true,
          country: undefined,
          client: { kind: 'browser', browser: 'Firefox', os: 'Linux' },
        },
        {
          deviceId: '7',
          startedAt: 1_700_000_000,
          endedAt: 1_700_000_100,
          endReason: 'backgrounded',
          remoteAddress: '203.0.113.9',
          thisNetwork: false,
          country: 'CH',
          client: { kind: 'browser', browser: 'Firefox', os: 'Linux' },
        },
      ];
      const tree = await render(<LinkedDeviceScreen id="7" />);

      expect(mockRemote.linkedDevicesScreen).toHaveBeenCalledTimes(1);
      const rows = tree.getAllByTestId(/^linked-connection-/);
      expect(rows).toHaveLength(2);
      expect(within(rows[0]!).getByText(/remoteLink\.thisNetwork/)).toBeTruthy();
      expect(within(rows[0]!).getByText(/198\.51\.100\.20/)).toBeTruthy();
      expect(within(rows[1]!).getByText(/remoteLink\.internet/)).toBeTruthy();
      expect(within(rows[1]!).getByText(/203\.0\.113\.9/)).toBeTruthy();
      expect(within(rows[1]!).getByText(/remoteLink\.endReason\.backgrounded/)).toBeTruthy();
    });

    it('keeps the direct switch and the relay and STUN fields under a collapsed Advanced', async () => {
      const tree = await render(<LinkedDevices />);
      expect(tree.queryByTestId('remote-link-direct')).toBeNull();
      expect(tree.queryByTestId('remote-link-relay')).toBeNull();
      expect(tree.queryByTestId('remote-link-stun')).toBeNull();
      expect(tree.getByTestId('remote-link-advanced').props.accessibilityState).toMatchObject({
        expanded: false,
      });

      await openAdvanced(tree);
      expect(tree.getByTestId('remote-link-direct')).toBeTruthy();
      expect(tree.getByTestId('remote-link-relay')).toBeTruthy();
      expect(tree.getByTestId('remote-link-stun')).toBeTruthy();
    });

    it('says how each device last reached the phone and from which address', async () => {
      held.devices = [LAPTOP, TABLET, IDLE];
      const lastConnection: Record<string, unknown> = {
        '7': {
          deviceId: '7',
          startedAt: 1_700_000_300,
          endedAt: undefined,
          endReason: undefined,
          remoteAddress: '203.0.113.9',
          thisNetwork: false,
          country: undefined,
          route: 'relay',
          client: undefined,
        },
        '8': {
          deviceId: '8',
          startedAt: 1_700_000_200,
          endedAt: 1_700_000_250,
          endReason: 'closed',
          remoteAddress: '198.51.100.20',
          thisNetwork: true,
          country: undefined,
          route: 'direct',
          client: undefined,
        },
      };
      held.connections = (id) => (lastConnection[id] ? [lastConnection[id]] : []);

      const list = await render(<LinkedDevices />);
      expect(
        within(list.getByTestId('linked-device-7')).getByText('remoteLink.routeRelay · 203.0.113.9')
      ).toBeTruthy();
      expect(
        within(list.getByTestId('linked-device-8')).getByText(
          'remoteLink.routeDirect · 198.51.100.20'
        )
      ).toBeTruthy();
      expect(
        within(list.getByTestId('linked-device-9')).queryByText(/remoteLink\.route/)
      ).toBeNull();
      list.unmount();

      const relayed = await render(<LinkedDeviceScreen id="7" />);
      expect(relayed.getByTestId('linked-device-route-7').props.children).toBe(
        'remoteLink.routeRelay · 203.0.113.9'
      );
      relayed.unmount();
      const direct = await render(<LinkedDeviceScreen id="8" />);
      expect(direct.getByTestId('linked-device-route-8').props.children).toBe(
        'remoteLink.routeDirect · 198.51.100.20'
      );
      direct.unmount();
      const never = await render(<LinkedDeviceScreen id="9" />);
      expect(never.queryByTestId('linked-device-route-9')).toBeNull();
    });

    it('gives only the address for a connection kept before its route was', async () => {
      held.connections = () => [
        {
          deviceId: '7',
          startedAt: 1_700_000_000,
          endedAt: 1_700_000_100,
          endReason: 'closed',
          remoteAddress: '203.0.113.9',
          thisNetwork: false,
          country: undefined,
          route: undefined,
          client: undefined,
        },
      ];
      const tree = await render(<LinkedDeviceScreen id="7" />);
      expect(tree.getByTestId('linked-device-route-7').props.children).toBe('203.0.113.9');
    });

    it('states when a link lapses and that a connection renews it, and nothing for a watch', async () => {
      held.devices = [
        { ...LAPTOP, expiresAt: 1_702_592_000 },
        { id: 'watch-ios', name: 'Apple Watch', kind: 'watch', createdAt: 1, lastSeenAt: 2 },
      ];
      const laptop = await render(<LinkedDeviceScreen id="7" />);
      expect(laptop.getByTestId('linked-device-expires-7')).toBeTruthy();
      expect(laptop.getByText(/remoteLink\.linkedUntil/)).toBeTruthy();
      laptop.unmount();

      const watch = await render(<LinkedDeviceScreen id="watch-ios" />);
      expect(watch.queryByTestId('linked-device-expires-watch-ios')).toBeNull();
    });

    it('names the country of an internet connection, and never beside this network', async () => {
      held.connections = () => [
        {
          deviceId: '7',
          startedAt: 1_700_000_300,
          endedAt: undefined,
          endReason: undefined,
          remoteAddress: '198.51.100.20',
          thisNetwork: true,
          country: 'CH',
          client: undefined,
        },
        {
          deviceId: '7',
          startedAt: 1_700_000_000,
          endedAt: 1_700_000_100,
          endReason: 'closed',
          remoteAddress: '203.0.113.9',
          thisNetwork: false,
          country: 'CH',
          client: undefined,
        },
        {
          deviceId: '7',
          startedAt: 1_699_000_000,
          endedAt: 1_699_000_100,
          endReason: 'closed',
          remoteAddress: '192.0.2.4',
          thisNetwork: false,
          country: undefined,
          client: undefined,
        },
      ];
      const tree = await render(<LinkedDeviceScreen id="7" />);

      const rows = tree.getAllByTestId(/^linked-connection-/);
      expect(within(rows[0]!).getByText('remoteLink.thisNetwork · 198.51.100.20')).toBeTruthy();
      expect(
        within(rows[1]!).getByText('remoteLink.internet · Switzerland · 203.0.113.9')
      ).toBeTruthy();
      expect(within(rows[2]!).getByText('remoteLink.internet · 192.0.2.4')).toBeTruthy();
    });

    it('explains how Connect works from the screen', async () => {
      const tree = await render(<LinkedDevices />);
      expect(tree.queryByText('remoteLink.howRelay')).toBeNull();
      await act(async () => fireEvent.press(tree.getByTestId('remote-link-how')));
      expect(tree.getByText('remoteLink.howRelay')).toBeTruthy();
    });

    vaultIt('draws a line for the wake when How Connect works is opened', async () => {
      const tree = await render(<LinkedDevices />);
      await act(async () => fireEvent.press(tree.getByTestId('remote-link-how')));
      expect(tree.getByText('remoteLink.howWake')).toBeTruthy();
    });

    it('joins no room for a code the engine refuses', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, 'WIFI:T:WPA;S:Orchard Shed;;');

      expect(mockLink.join).not.toHaveBeenCalled();
      expect(tree.getByText('remoteLink.invalidCode')).toBeTruthy();
    });

    it('links a proved browser only after the athlete accepts', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      expect(mockLink.join).toHaveBeenCalledWith(ROOM);
      expect(tree.getByTestId('remote-link-waiting')).toBeTruthy();

      await act(async () => jest.advanceTimersByTime(1_000));
      expect(mockConfirmAction).not.toHaveBeenCalled();

      expect(mockOpened).toHaveLength(0);

      mockRemote.pairingAsk.mockReturnValue(ASK);
      await act(async () => jest.advanceTimersByTime(1_000));
      expect(mockOpened).toHaveLength(1);
      const sheet = await askSheet();
      expect(sheet.getByText('remoteLink.askKindBrowser')).toBeTruthy();
      expect(mockRemote.confirmPairingGranting).not.toHaveBeenCalled();

      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(true, ['edit', 'import']);
      expect(mockLink.leave).toHaveBeenCalledWith(ROOM);
      expect(mockLink.refresh).toHaveBeenCalled();
    });

    async function linkProvedBrowser() {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue(ASK);
      await act(async () => jest.advanceTimersByTime(1_000));
      const sheet = await askSheet();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      return tree;
    }

    it('asks for notifications once a browser is linked, with one sentence, while the system will ask', async () => {
      mockPermission.outcome = 'askable';
      await linkProvedBrowser();

      const asked = mockConfirmAction.mock.calls.at(-1)[0] as { message: string } & Confirm;
      expect(asked.message).toBe('remoteLink.notifyAsk');
      expect(mockRequestPermission).not.toHaveBeenCalled();
      await act(async () => asked.onConfirm());
      expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    });

    it('raises no system dialog when the athlete declines the sentence', async () => {
      mockPermission.outcome = 'askable';
      await linkProvedBrowser();

      await act(async () => lastConfirm().onCancel?.());
      expect(mockRequestPermission).not.toHaveBeenCalled();
    });

    it('asks nothing when notifications are already allowed or blocked', async () => {
      for (const outcome of ['granted', 'blocked'] as const) {
        mockConfirmAction.mockClear();
        mockPermission.outcome = outcome;
        await linkProvedBrowser();
        expect(mockConfirmAction).not.toHaveBeenCalled();
      }
    });

    it('says in one line that notifications are off while a browser is linked, and not otherwise', async () => {
      mockPermission.outcome = 'blocked';
      const off = await render(<LinkedDevices />);
      expect(off.getByText('remoteLink.notificationsOff')).toBeTruthy();
      expect(off.getByTestId('linked-devices-notifications-off-settings')).toBeTruthy();

      mockPermission.outcome = 'granted';
      const on = await render(<LinkedDevices />);
      expect(on.queryByText('remoteLink.notificationsOff')).toBeNull();

      mockPermission.outcome = 'blocked';
      held.devices = [];
      const none = await render(<LinkedDevices />);
      expect(none.queryByText('remoteLink.notificationsOff')).toBeNull();
    });

    it('grants only the rights the athlete leaves on', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue(ASK);
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-allow-import')));
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(true, ['edit']);
    });

    it('shows a delete switch off when the client asked delete, and grants none untouched', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({
        ...ASK,
        scope: ['read', 'edit', 'import', 'delete'],
      });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      expect(sheet.getByTestId('pairing-allow-delete').props.accessibilityState.checked).toBe(
        false
      );
      expect(sheet.getByText('remoteLink.allowDeleteDetail')).toBeTruthy();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(true, ['edit', 'import']);
    });

    it('grants delete only once the athlete switches it on', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({
        ...ASK,
        scope: ['read', 'edit', 'import', 'delete'],
      });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-allow-delete')));
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(true, [
        'edit',
        'import',
        'delete',
      ]);
    });

    it('offers a switch only for a right the client asked', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({
        name: 'Notes tool',
        kind: 'computer',
        scope: ['read'],
      });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      expect(sheet.getByText('remoteLink.askKindComputer')).toBeTruthy();
      expect(sheet.queryByTestId('pairing-allow-edit')).toBeNull();
      expect(sheet.queryByTestId('pairing-allow-import')).toBeNull();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(true, []);
    });

    vaultIt('asks a browser linking again as a renewal of the device it replaces', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, renews: 'Studio laptop' });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      expect(sheet.getByText('remoteLink.renewTitle')).toBeTruthy();
      expect(sheet.queryByText('remoteLink.confirmTitle')).toBeNull();
      expect(sheet.getByTestId('pairing-ask-renews')).toBeTruthy();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(true, ['edit', 'import']);
    });

    it('tells the athlete a linked browser keeps a copy, and a computer tool does not', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, kind: 'browser' });
      await act(async () => jest.advanceTimersByTime(1_000));
      const sheet = await askSheet();
      expect(sheet.getByText('remoteLink.copyConfirm')).toBeTruthy();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-decline')));

      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, kind: 'computer' });
      await act(async () => jest.advanceTimersByTime(1_000));
      const second = await askSheet();
      expect(second.queryByText('remoteLink.copyConfirm')).toBeNull();
    });

    it('declines a proved browser without linking it', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue(ASK);
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-decline')));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(false, []);
      expect(mockLink.leave).toHaveBeenCalledWith(ROOM);
      expect(mockLink.refresh).not.toHaveBeenCalled();
    });

    it('declines when the ask sheet is dismissed', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue(ASK);
      await act(async () => jest.advanceTimersByTime(1_000));

      await act(async () => mockOpened.at(-1)?.settle({ kind: 'cancelled' }));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(false, []);
      expect(mockLink.leave).toHaveBeenCalledWith(ROOM);
    });

    it('gives up on a browser that never proves, and leaves its room', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      await act(async () => jest.advanceTimersByTime(131_000));

      expect(mockRemote.cancelPairing).toHaveBeenCalled();
      expect(mockLink.leave).toHaveBeenCalledWith(ROOM);
      expect(tree.getByText('remoteLink.expired')).toBeTruthy();
    });
  });

  describe('a typed pairing code', () => {
    const TYPED = 'k7m2-q9xd-4tpa';

    async function type(tree: Awaited<ReturnType<typeof render>>, text: string) {
      await openAdvanced(tree);
      await act(async () => fireEvent.changeText(tree.getByTestId('remote-link-code'), text));
      await act(async () => fireEvent.press(tree.getByTestId('remote-link-code-submit')));
    }

    it('keeps the code field under a collapsed Advanced section', async () => {
      const tree = await render(<LinkedDevices />);
      expect(tree.queryByTestId('remote-link-code')).toBeNull();
      expect(tree.queryByTestId('remote-link-code-submit')).toBeNull();

      await openAdvanced(tree);
      expect(tree.getByTestId('remote-link-code')).toBeTruthy();
      expect(tree.getByTestId('remote-link-code-submit')).toBeTruthy();
    });

    it('hands the typed text to beginPairing, waits in the room and shows the code on the ask', async () => {
      mockRemote.beginPairing.mockReturnValue({ room: ROOM, kind: 'browser' });
      const tree = await render(<LinkedDevices />);
      await type(tree, `  ${TYPED}  `);

      expect(mockRemote.beginPairing).toHaveBeenCalledWith(TYPED);
      expect(mockLink.join).toHaveBeenCalledWith(ROOM);
      expect(tree.getByTestId('remote-link-waiting')).toBeTruthy();

      mockRemote.pairingAsk.mockReturnValue(ASK);
      await act(async () => jest.advanceTimersByTime(1_000));
      const sheet = await askSheet();
      expect(sheet.getByTestId('pairing-ask-code')).toBeTruthy();
      expect(sheet.getByText(TYPED)).toBeTruthy();
    });

    it.each([
      ['computer', 'remoteLink.waitingComputer', 'remoteLink.waiting'],
      ['browser', 'remoteLink.waiting', 'remoteLink.waitingComputer'],
    ])('words the wait for a scanned %s invitation', async (kind, shown, absent) => {
      mockRemote.beginPairing.mockReturnValue({ room: ROOM, kind });
      const tree = await render(<LinkedDevices />);
      await type(tree, TYPED);

      expect(tree.getByText(shown)).toBeTruthy();
      expect(tree.queryByText(absent)).toBeNull();
    });

    it('shows the refusal a bad scan shows, and goes no further', async () => {
      const tree = await render(<LinkedDevices />);
      await type(tree, 'not a code');

      expect(mockRemote.beginPairing).toHaveBeenCalledTimes(1);
      expect(mockLink.join).not.toHaveBeenCalled();
      expect(tree.getByText('remoteLink.invalidCode')).toBeTruthy();
      expect(tree.queryByTestId('remote-link-waiting')).toBeNull();
    });

    it('calls nothing for an empty field', async () => {
      const tree = await render(<LinkedDevices />);
      await type(tree, '   ');

      expect(mockRemote.beginPairing).not.toHaveBeenCalled();
    });

    it('shows no code on the ask for a scanned invitation', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue(ASK);
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      expect(sheet.queryByTestId('pairing-ask-code')).toBeNull();
    });
  });

  describe('an invitation carried by the opening link', () => {
    it('begins pairing once, and a re-render does not read it again', async () => {
      const tree = await render(<LinkedDevices inviteCode={GOOD_CODE} />);
      expect(mockRemote.beginPairing).toHaveBeenCalledTimes(1);
      expect(mockRemote.beginPairing).toHaveBeenCalledWith(GOOD_CODE);
      expect(mockLink.join).toHaveBeenCalledWith(ROOM);
      expect(tree.getByTestId('remote-link-waiting')).toBeTruthy();

      await tree.rerender(<LinkedDevices inviteCode={GOOD_CODE} />);
      expect(mockRemote.beginPairing).toHaveBeenCalledTimes(1);
    });

    it('asks the athlete before pinning the browser', async () => {
      mockRemote.pairingAsk.mockReturnValue(ASK);
      await render(<LinkedDevices inviteCode={GOOD_CODE} />);
      await act(async () => jest.advanceTimersByTime(600));
      expect(mockOpened.map((opened) => opened.route)).toEqual(['sheets/pairing-ask']);
      expect(mockRemote.confirmPairingGranting).not.toHaveBeenCalled();
    });

    it('reads nothing without a code', async () => {
      await render(<LinkedDevices />);
      await render(<LinkedDevices inviteCode="" />);
      expect(mockRemote.beginPairing).not.toHaveBeenCalled();
    });

    it('leaves the screen idle for a code the engine refuses', async () => {
      const tree = await render(<LinkedDevices inviteCode="not an invitation" />);
      expect(mockRemote.beginPairing).toHaveBeenCalledTimes(1);
      expect(mockLink.join).not.toHaveBeenCalled();
      expect(tree.queryByTestId('remote-link-waiting')).toBeNull();
      expect(tree.getByTestId('remote-link-link')).toBeTruthy();
    });
  });

  describe('what a linked device may do', () => {
    it('says a read-only device cannot make changes', async () => {
      held.devices = [TABLET];
      const tree = await render(<LinkedDeviceScreen id="8" />);

      expect(tree.getByText('remoteLink.scopeRead')).toBeTruthy();
      expect(tree.queryByText('remoteLink.scopeEdit')).toBeNull();
      expect(tree.queryByText('remoteLink.scopeImport')).toBeNull();
      expect(tree.queryByText('remoteLink.scopeDelete')).toBeNull();
    });

    it('names delete for a device linked before scopes existed', async () => {
      const tree = await render(<LinkedDeviceScreen id="7" />);

      expect(tree.getByText('remoteLink.scopeEdit')).toBeTruthy();
      expect(tree.getByText('remoteLink.scopeImport')).toBeTruthy();
      expect(tree.getByText('remoteLink.scopeDelete')).toBeTruthy();
    });

    it('shows each device its own scope in the list', async () => {
      held.devices = [LAPTOP, TABLET];
      const tree = await render(<LinkedDevices />);

      expect(
        within(tree.getByTestId('linked-device-8')).getByText('remoteLink.scopeReadOnly')
      ).toBeTruthy();
      expect(
        within(tree.getByTestId('linked-device-7')).queryByText('remoteLink.scopeReadOnly')
      ).toBeNull();
    });
  });

  describe('one screen read', () => {
    it('reads every browser, its history and the refused count in one engine call', async () => {
      held.devices = [LAPTOP, TABLET];
      held.refusedToday = 3;
      await render(<LinkedDeviceScreen id="7" />);

      expect(mockRemote.linkedDevicesScreen).toHaveBeenCalledTimes(1);
      expect(Object.keys(mockRemote)).not.toContain('recentConnections');
      expect(Object.keys(mockRemote)).not.toContain('listLinkedDevices');
    });

    it('says how many offers were refused today, and nothing when none were', async () => {
      held.refusedToday = 2;
      const tree = await render(<LinkedDevices />);
      expect(tree.getByTestId('remote-link-refused-today')).toBeTruthy();
      expect(tree.getByText('remoteLink.refusedToday')).toBeTruthy();
      tree.unmount();

      held.refusedToday = 0;
      const quiet = await render(<LinkedDevices />);
      expect(quiet.queryByTestId('remote-link-refused-today')).toBeNull();
    });
  });

  describe('the list after a change on a device page', () => {
    let focusCallback: (() => void) | null = null;

    const regainFocus = () => {
      expect(focusCallback).not.toBeNull();
      act(() => focusCallback?.());
    };

    beforeEach(() => {
      focusCallback = null;
      (useFocusEffect as jest.Mock).mockImplementation((callback: () => void) => {
        focusCallback = callback;
      });
    });

    it('drops a browser removed on its own page when the list regains focus', async () => {
      held.devices = [LAPTOP];
      const tree = await render(<LinkedDevices />);
      expect(tree.getByTestId(`linked-device-${LAPTOP.id}`)).toBeTruthy();

      held.devices = [];
      regainFocus();

      expect(tree.queryByTestId(`linked-device-${LAPTOP.id}`)).toBeNull();
      expect(tree.getByTestId('linked-devices-empty')).toBeTruthy();
    });

    it('shows a browser renamed on its own page under the new name when the list regains focus', async () => {
      held.devices = [LAPTOP];
      const tree = await render(<LinkedDevices />);
      expect(tree.getByText(LAPTOP.name)).toBeTruthy();

      held.devices = [{ ...LAPTOP, name: 'Firefox on the desk' }];
      regainFocus();

      expect(tree.queryByText(LAPTOP.name)).toBeNull();
      expect(tree.getByText('Firefox on the desk')).toBeTruthy();
    });

    it('shows a right switched off on its own page when the list regains focus', async () => {
      held.devices = [LAPTOP];
      const tree = await render(<LinkedDevices />);
      expect(tree.queryByText('remoteLink.scopeReadOnly')).toBeNull();

      held.devices = [{ ...LAPTOP, scope: ['read'] }];
      regainFocus();

      expect(tree.getByText('remoteLink.scopeReadOnly')).toBeTruthy();
    });
  });

  describe('live connections', () => {
    const first = {
      id: 11,
      since: 1_700_000_000,
      remoteAddress: '192.0.2.4',
      route: 'direct',
    };
    const second = {
      id: 12,
      since: 1_700_000_060,
      remoteAddress: '198.51.100.20',
      route: 'relay',
    };

    it('draws a row for each connection of a device, and ends only the one pressed', async () => {
      let up = [first, second];
      held.live = () => up;
      mockRemote.disconnectLinkedConnection.mockImplementation((id: number) => {
        up = up.filter((connection) => connection.id !== id);
        return true;
      });
      const tree = await render(<LinkedDevices />);
      expect(tree.getByTestId('live-connection-11')).toBeTruthy();
      expect(
        within(tree.getByTestId('live-connection-12')).getByText(
          'remoteLink.routeRelay · 198.51.100.20'
        )
      ).toBeTruthy();
      expect(tree.getByTestId('live-connections-disconnect-7')).toBeTruthy();

      await act(async () => fireEvent.press(tree.getByTestId('live-connection-disconnect-11')));

      expect(mockRemote.disconnectLinkedConnection.mock.calls).toEqual([[11]]);
      expect(mockRemote.disconnectLinkedDevice).not.toHaveBeenCalled();
      expect(tree.queryByTestId('live-connection-11')).toBeNull();
      expect(tree.getByTestId('live-connection-12')).toBeTruthy();
      expect(tree.queryByTestId('live-connections-disconnect-7')).toBeNull();
    });

    it('ends every connection of a device that holds several', async () => {
      held.live = () => [first, second];
      const tree = await render(<LinkedDevices />);
      await act(async () => fireEvent.press(tree.getByTestId('live-connections-disconnect-7')));
      expect(mockRemote.disconnectLinkedDevice.mock.calls).toEqual([['7']]);
    });

    it('shows a connection that comes up, and drops one that ends, while open', async () => {
      const tree = await render(<LinkedDevices />);
      expect(tree.queryByTestId('live-connection-11')).toBeNull();

      held.live = () => [first];
      await act(async () => emit('remoteConnections'));
      expect(tree.getByTestId('live-connection-11')).toBeTruthy();

      held.live = () => [];
      await act(async () => emit('remoteConnections'));
      expect(tree.queryByTestId('live-connection-11')).toBeNull();
    });
  });

  describe('recent changes', () => {
    beforeEach(() => {
      held.devices = [LAPTOP, TABLET];
      held.writes = (id) => (id === LAPTOP.id ? [NEWEST, OLDER] : []);
    });

    vaultIt('lists each browser changes under its own row, newest first', async () => {
      const tree = await render(<LinkedDeviceScreen id={LAPTOP.id} />);
      const laptop = within(tree.getByTestId(`linked-device-writes-${LAPTOP.id}`));

      expect(laptop.getAllByText(/^Renamed section/).map((node) => node.props.children)).toEqual([
        NEWEST.summary,
        OLDER.summary,
      ]);
      expect(laptop.queryByText('remoteLink.noChanges')).toBeNull();
    });

    vaultIt('says there are no changes under a browser that has made none', async () => {
      const tree = await render(<LinkedDeviceScreen id={TABLET.id} />);
      const tablet = within(tree.getByTestId(`linked-device-writes-${TABLET.id}`));

      expect(tablet.getByText('remoteLink.noChanges')).toBeTruthy();
      expect(tablet.queryByText(NEWEST.summary)).toBeNull();
    });

    it('reads the changes again when a linked browser writes while the screen is open', async () => {
      held.writes = () => [];
      const tree = await render(<LinkedDeviceScreen id={LAPTOP.id} />);
      expect(tree.queryByText(NEWEST.summary)).toBeNull();

      held.writes = (id) => (id === LAPTOP.id ? [NEWEST] : []);
      await act(async () => emit('remoteWrote'));

      expect(tree.getByText(NEWEST.summary)).toBeTruthy();
    });
  });
});

describe('LinkedDevicesCopy', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/sheetRequest', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-camera', 1);
    useVariant('@/shared/app/permissions/notifications', 1);
    useVariant('@/shared/ui/dialog', 1);
    useVariant('veloqrs', 1);
    useVariant('@/features/settings/lib/deviceLink/remoteLinkSession', 1);
    useVariant('expo-clipboard', 1);
    useVariant('@/shared/native/serviceAnnouncer', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('LinkedDevicesCopy', () => {
    beforeAll(() => {
      useVariant('expo-clipboard', 1);
      useVariant('@/shared/ui/dialog', 1);
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/serviceAnnouncer', 0);
    });

    // Mock split: react-i18next is the real instance, where the main file returns keys
    /**
     * Scenario: the athlete manages linked devices from the list, the device screen and the Settings
     * sheet, and turns on connecting directly on this network from the Linked devices screen.
     *
     * Expected behaviour: list rows only navigate, the device screen holds Rename, Disconnect (while
     * connected) and Remove with no in-page Back, and the sheet and the list word one device's state
     * the same way. The direct-connection switch is off on a fresh install and the address row is
     * absent; turning it on keeps the setting in the engine's store, asks the controller to
     * reconcile, and shows the address the engine bound.
     */

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    vaultDescribe('linked device management', () => {
      beforeEach(async () => {
        await changeLanguage('en-GB');
        jest.clearAllMocks();
        mockRemote.linkedDevicesScreen.mockReturnValue({
          browsers: [LIVE, IDLE].map((device) => ({
            device,
            writes: [],
            connections: [],
            live: [],
          })),
          refusedToday: 0,
        });
        useRemoteLinkStatus.setState({ connected: 1, linked: 2, rooms: 2 });
      });

      vaultDescribe('linked devices list', () => {
        vaultIt(
          'renders no per-row rename or disconnect, and a row opens the device route',
          async () => {
            const tree = await render(<LinkedDevices />);
            expect(tree.queryByTestId('linked-device-rename-7')).toBeNull();
            expect(tree.queryByTestId('linked-device-disconnect-7')).toBeNull();

            await act(async () => fireEvent.press(tree.getByTestId('linked-device-7')));
            expect(navigateTo).toHaveBeenCalledWith('/linked-devices/7');
          }
        );
      });

      vaultDescribe('linked device screen', () => {
        vaultIt(
          'holds rename, disconnect for a connected device and remove, and no back button',
          async () => {
            const tree = await render(<LinkedDeviceScreen id="7" />);
            expect(tree.getByTestId('linked-device-rename-7')).toBeTruthy();
            expect(tree.getByTestId('linked-device-disconnect-7')).toBeTruthy();
            expect(tree.getByTestId('linked-device-remove')).toBeTruthy();
            expect(tree.queryByTestId('linked-device-back')).toBeNull();

            await act(async () => fireEvent.press(tree.getByTestId('linked-device-disconnect-7')));
            expect(mockRemote.disconnectLinkedDevice).toHaveBeenCalledWith('7');
          }
        );

        vaultIt(
          "widens and narrows a device's scope from its own page, keeping read and delete",
          async () => {
            const tree = await render(<LinkedDeviceScreen id="7" />);
            await act(async () =>
              fireEvent(tree.getByTestId('linked-device-allow-import-7'), 'valueChange', true)
            );
            expect(mockRemote.setLinkedDeviceScope).toHaveBeenLastCalledWith('7', [
              'read',
              'edit',
              'import',
            ]);
            await act(async () =>
              fireEvent(tree.getByTestId('linked-device-allow-edit-7'), 'valueChange', false)
            );
            expect(mockRemote.setLinkedDeviceScope).toHaveBeenLastCalledWith('7', ['read']);
          }
        );

        it("switches delete on and off from a device's own page", async () => {
          mockRemote.linkedDevicesScreen.mockReturnValue({
            browsers: [{ device: TABLET, writes: [], connections: [], live: [] }],
            refusedToday: 0,
          });
          const tree = await render(<LinkedDeviceScreen id="8" />);
          await act(async () =>
            fireEvent(tree.getByTestId('linked-device-allow-delete-8'), 'valueChange', true)
          );
          expect(tree.getByText(/^Removes sections, strength workouts/)).toBeTruthy();
          expect(mockRemote.setLinkedDeviceScope).toHaveBeenLastCalledWith('8', ['read', 'delete']);
        });

        vaultIt('offers no disconnect for a device that is not connected', async () => {
          const tree = await render(<LinkedDeviceScreen id="9" />);
          expect(tree.queryByTestId('linked-device-disconnect-9')).toBeNull();
          expect(tree.getByTestId('linked-device-rename-9')).toBeTruthy();
        });

        vaultIt('saves a trimmed name, and cancel leaves the name alone', async () => {
          const tree = await render(<LinkedDeviceScreen id="7" />);
          await act(async () => fireEvent.press(tree.getByTestId('linked-device-rename-7')));
          await act(async () =>
            fireEvent.changeText(tree.getByTestId('linked-device-rename-field-7'), '  Desk  ')
          );
          await act(async () => fireEvent.press(tree.getByTestId('linked-device-rename-cancel-7')));
          expect(mockRemote.renameLinkedDevice).not.toHaveBeenCalled();
          expect(tree.queryByTestId('linked-device-rename-field-7')).toBeNull();

          await act(async () => fireEvent.press(tree.getByTestId('linked-device-rename-7')));
          await act(async () =>
            fireEvent.changeText(tree.getByTestId('linked-device-rename-field-7'), '  Desk  ')
          );
          await act(async () => fireEvent.press(tree.getByTestId('linked-device-rename-save-7')));
          expect(mockRemote.renameLinkedDevice).toHaveBeenCalledWith('7', 'Desk');
        });
      });

      vaultDescribe('linked devices sheet', () => {
        vaultIt(
          'words a device state as the list does, and a row opens the device route',
          async () => {
            const list = await render(<LinkedDevices />);
            const listLabel = list.getByTestId('linked-device-7').props.accessibilityLabel;
            list.unmount();

            const sheet = await render(<RemoteLinkSheet />);
            expect(sheet.getByTestId('linked-browser-7').props.accessibilityLabel).toBe(listLabel);
            expect(mockRemote.linkedDevicesScreen).toHaveBeenCalled();

            await act(async () => fireEvent.press(sheet.getByTestId('linked-browser-7')));
            expect(goBack).toHaveBeenCalled();
            expect(navigateTo).toHaveBeenCalledWith('/linked-devices/7');
          }
        );

        vaultIt('labels the all-connections action as disconnect all', async () => {
          const sheet = await render(<RemoteLinkSheet />);
          expect(sheet.getByText('Disconnect all')).toBeTruthy();
        });
      });
    });

    vaultDescribe('connect directly setting', () => {
      beforeEach(async () => {
        await changeLanguage('en-GB');
        jest.clearAllMocks();
        useRemoteLinkStatus.setState(initialLinkStatus);
        mockRemote.linkedDevicesScreen.mockReturnValue({ browsers: [], refusedToday: 0 });
        mockSettings.getSetting.mockReturnValue(undefined);
        mockRemote.directAddress.mockReturnValue({ address: '192.0.2.7', port: 49152 });
      });

      vaultIt('is on on a fresh install', async () => {
        const { getByTestId } = render(<LinkedDevices />);
        await openAdvanced({ getByTestId });
        expect(getByTestId('remote-link-direct').props.accessibilityState?.checked).toBe(true);
      });

      vaultIt('stays off when the athlete turned it off', async () => {
        mockSettings.getSetting.mockReturnValue('0');
        const { getByTestId } = render(<LinkedDevices />);
        await openAdvanced({ getByTestId });
        expect(getByTestId('remote-link-direct').props.accessibilityState?.checked).toBe(false);
      });

      vaultIt(
        'keeps the setting, reconciles and shows the bound address when turned on',
        async () => {
          mockSettings.getSetting.mockReturnValue('0');
          const { getByTestId, getByText } = render(<LinkedDevices />);
          await openAdvanced({ getByTestId });
          fireEvent.press(getByTestId('remote-link-direct'));
          expect(mockSettings.setSetting).toHaveBeenCalledWith('link_direct', '1');
          expect(remoteLink.refresh).toHaveBeenCalled();
          expect(getByText('192.0.2.7:49152')).toBeTruthy();
        }
      );

      vaultIt('shows nothing while the listener is closed', () => {
        mockSettings.getSetting.mockReturnValue('1');
        mockRemote.directAddress.mockReturnValue(undefined);
        const { queryByTestId } = render(<LinkedDevices />);
        expect(queryByTestId('remote-link-direct-address')).toBeNull();
      });

      vaultIt('copies the address the listener bound, as shown', async () => {
        mockSettings.getSetting.mockReturnValue('1');
        const { getByTestId } = render(<LinkedDevices />);
        fireEvent.press(getByTestId('remote-link-direct-copy'));
        await waitFor(() =>
          expect(Clipboard.setStringAsync).toHaveBeenCalledWith('192.0.2.7:49152')
        );
      });
    });
  });

  describe('linkAnnouncement', () => {
    beforeAll(() => {
      useVariant('expo-clipboard', 0);
      useVariant('@/shared/ui/dialog', 2);
      useVariant('veloqrs', 2);
      useVariant('@/shared/native/serviceAnnouncer', 1);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: the athlete opens Link a device with the direct listener open, so a
     * computer on the same network can find the phone.
     *
     * Expected behaviour: the phone announces the engine's service while the screen
     * is mounted and the app is in front, and stops when the screen closes or the
     * app leaves the front.
     */

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    beforeEach(() => {
      jest.clearAllMocks();
      jest.useFakeTimers();
      changeListeners.length = 0;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((
        event: string,
        listener: (state: AppStateStatus) => void
      ) => {
        if (event === 'change') changeListeners.push(listener);
        return { remove: () => undefined };
      }) as never);
      mocks.settings.getSetting.mockReturnValue('1');
      mocks.remote.directAddress.mockReturnValue({ address: '192.0.2.7', port: 49152 });
      mocks.remote.directAnnouncement.mockReturnValue(ANNOUNCED);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    describe('the link screen announces the phone', () => {
      it('advertises the engine service while open and stops when it closes', () => {
        const { unmount } = render(<LinkedDevices />);

        expect(announcer.advertise).toHaveBeenCalledTimes(1);
        expect(announcer.advertise).toHaveBeenCalledWith(SERVICE);
        expect(announcer.stop).not.toHaveBeenCalled();

        act(() => {
          jest.advanceTimersByTime(10_000);
        });
        expect(announcer.advertise).toHaveBeenCalledTimes(1);

        unmount();
        expect(announcer.stop).toHaveBeenCalledTimes(1);
      });

      it('stops when the app leaves the front and announces again on return', () => {
        render(<LinkedDevices />);
        expect(announcer.advertise).toHaveBeenCalledTimes(1);

        appState('background');
        expect(announcer.stop).toHaveBeenCalledTimes(1);

        appState('active');
        expect(announcer.advertise).toHaveBeenCalledTimes(2);
      });

      it('announces once the listener opens and follows a new port', () => {
        mocks.remote.directAnnouncement.mockReturnValue(undefined);
        render(<LinkedDevices />);
        expect(announcer.advertise).not.toHaveBeenCalled();

        mocks.remote.directAnnouncement.mockReturnValue(ANNOUNCED);
        act(() => {
          jest.advanceTimersByTime(2_000);
        });
        expect(announcer.advertise).toHaveBeenLastCalledWith(SERVICE);

        mocks.remote.directAnnouncement.mockReturnValue({ ...ANNOUNCED, port: 49153 });
        act(() => {
          jest.advanceTimersByTime(2_000);
        });
        expect(announcer.advertise).toHaveBeenLastCalledWith({ ...SERVICE, port: 49153 });

        mocks.remote.directAnnouncement.mockReturnValue(undefined);
        act(() => {
          jest.advanceTimersByTime(2_000);
        });
        expect(announcer.stop).toHaveBeenCalledTimes(2);
      });
    });
  });
});
