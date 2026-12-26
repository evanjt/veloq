import { act, fireEvent, render, within } from '@testing-library/react-native';
import { useCameraPermissions } from 'expo-camera';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { useRemoteLinkStatus } from '@/shared/app/remoteLinkStatus';
import { LinkedDevices } from '@/features/settings/components/LinkedDevices';
import { LinkedDeviceScreen } from '@/features/settings/components/LinkedDeviceScreen';
import { PairingAskSheet } from '@/features/settings/components/PairingAskSheet';
import type { FfiPairingAsk } from 'veloqrs';
import { initialiseI18n } from '@/i18n';
import { AppState, type AppStateStatus } from 'react-native';
import { serviceAnnouncer } from '@/shared/native/serviceAnnouncer';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { linkedDeviceRoute } from '@/features/settings/lib/deviceLink/linkedDeviceRoute';
import { onSettingRefused } from '@/shared/storage/settingsStorage';

const mockScheduleLinkNotice = jest.fn();
const mockCancelLinkNotice = jest.fn();
const mockKeepLinkNotices = jest.fn();

jest.mock('@/features/settings/lib/notifications/notificationService', () => ({
  ...jest.requireActual('@/features/settings/lib/notifications/notificationService'),
  scheduleLinkNotice: (...args: unknown[]) => mockScheduleLinkNotice(...args),
  cancelLinkNotice: (...args: unknown[]) => mockCancelLinkNotice(...args),
  keepLinkNotices: (...args: unknown[]) => mockKeepLinkNotices(...args),
}));

jest.mock('@/features/settings/lib/deviceApproval', () => ({
  requestDeviceApproval: jest.fn(async () => ({})),
}));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));

const mockWatch = { built: true };

jest.mock('@/shared/native/garminWatch', () => ({ watchModuleBuilt: () => mockWatch.built }));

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

const mockShowNotice = jest.fn();

jest.mock('@/shared/ui/Notice', () => ({
  ...jest.requireActual('@/shared/ui/Notice'),
  showNotice: (args: unknown) => mockShowNotice(args),
}));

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
          setLinkOnlyDirect: jest.fn(),
          setLinkHelperServer: jest.fn(),
          clearRemovedLinks: jest.fn(),
          probeRelay: jest.fn(),
          removeLinkedDevice: jest.fn(),
          putBackRemoteWrite: jest.fn(),
          disconnectLinkedDevice: jest.fn(),
          disconnectLinkedConnection: jest.fn(),
          renameLinkedDevice: jest.fn(),
          disconnectAll: jest.fn(),
          beginPairing: jest.fn(),
          pairingAsk: jest.fn(),
          confirmPairingGranting: jest.fn(),
          confirmPairingOnce: jest.fn(),
          confirmPairingAsNew: jest.fn(),
          cancelPairing: jest.fn(),
          directAddresses: jest.fn(() => []),
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        remote: {
          linkedDevicesScreen: jest.fn(() => ({
            browsers: [],
            refusedToday: 0,
            removed: [],
            needsRelink: false,
          })),
          removeLinkedDevice: jest.fn(),
          disconnectLinkedDevice: jest.fn(),
          renameLinkedDevice: jest.fn(),
          setLinkedDeviceScope: jest.fn(),
          directAddresses: jest.fn(() => []),
        },
        settings: { getSetting: jest.fn(), setSetting: jest.fn() },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        remote: {
          linkedDevicesScreen: jest.fn(() => ({
            browsers: [],
            refusedToday: 0,
            removed: [],
            needsRelink: false,
          })),
          directAddresses: jest.fn(() => []),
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
        serviceAnnouncer: { advertise: jest.fn(), stop: jest.fn(), syncNames: jest.fn() },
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
  notify: jest.fn(),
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
  onlyDirect: false,
};

const TABLET = {
  id: '8',
  name: 'Chrome on Android',
  createdAt: 1_700_000_001,
  lastSeenAt: null,
  kind: 'browser',
  scope: ['read'],
  onlyDirect: false,
};

const ASK = { name: 'Chrome on Windows', kind: 'browser', scope: ['read', 'edit', 'import'] };

const NEWEST = {
  id: '41',
  deviceId: '7',
  method: 'section.rename',
  targetId: 's_a',
  summary: 'Renamed section Climb 1 to Col',
  at: 1_700_000_200,
  canPutBack: true,
  putBackAt: undefined,
};

const OLDER = {
  id: '40',
  deviceId: '7',
  method: 'section.rename',
  targetId: 's_b',
  summary: 'Renamed section Climb 2 to Ridge',
  at: 1_700_000_100,
  canPutBack: false,
  putBackAt: 1_700_000_150,
};

const held: {
  devices: unknown[];
  writes: (id: string) => unknown[];
  connections: (id: string) => unknown[];
  live: (id: string) => unknown[];
  refusedToday: number;
  relay: string | undefined;
  stun: string | undefined;
  helperServer: boolean;
  removed: unknown[];
  needsRelink: boolean;
} = {
  devices: [],
  writes: () => [],
  connections: () => [],
  live: () => [],
  refusedToday: 0,
  relay: undefined,
  stun: undefined,
  helperServer: true,
  removed: [],
  needsRelink: false,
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
  await act(async () => jest.advanceTimersByTime(1_000));
  // The accessibility click, since a second responder press is not delivered once a lock prompt has awaited.
  await act(async () => tree.getByTestId('remote-link-link').props.onClick?.({}));
  await act(async () => undefined);
  const handler = camera.props.onBarcodeScanned;
  expect(handler).toBeDefined();
  await act(async () => handler?.({ data }));
}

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

const announcer = serviceAnnouncer as unknown as {
  advertise: jest.Mock;
  stop: jest.Mock;
  syncNames: jest.Mock;
};

const ANNOUNCED = {
  serviceType: '_veloq._udp',
  name: 'Veloq 1a2b',
  port: 49152,
  txt: [
    { key: 'v', value: '4' },
    { key: 'fp', value: '1a2b3c4d5e6f7081' },
  ],
  names: [] as { name: string; address: string }[],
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
    held.needsRelink = false;
    held.writes = () => [];
    held.connections = () => [];
    held.live = () => [];
    held.refusedToday = 0;
    held.relay = undefined;
    held.stun = undefined;
    held.helperServer = true;
    held.removed = [];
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
      helperServer: held.helperServer,
      removed: held.removed,
      needsRelink: held.needsRelink,
    }));
    mockRemote.setLinkEndpoints.mockImplementation((relay?: string, stun?: string) => ({
      relay,
      stun,
    }));
    mockRemote.probeRelay.mockResolvedValue(true);
    mockRemote.pairingAsk.mockReturnValue(null);
    mockRemote.beginPairing.mockImplementation(async (qr: string) => {
      if (qr !== GOOD_CODE) throw new Error('pairing refused: Malformed');
      return { room: ROOM, kind: 'browser', direct: false, onlyDirect: false };
    });
  });

  afterEach(() => jest.useRealTimers());

  /** The pairing ask sheet the screen opened, rendered as its route renders it. */

  describe('the two groups', () => {
    it('holds the Garmin watch under Watches, apart from the Web page and API group', async () => {
      mockWatch.built = true;
      const tree = await render(<LinkedDevices />);
      expect(tree.getByTestId('linked-devices-group-web')).toHaveTextContent('remoteLink.groupWeb');
      expect(tree.getByTestId('linked-devices-group-watches')).toHaveTextContent(
        'remoteLink.groupWatches'
      );
      await act(async () => fireEvent.press(tree.getByTestId('linked-devices-garmin-watch')));
      expect(navigateTo).toHaveBeenCalledWith('/garmin-watch');
    });

    it('offers no Watches group in a build that cannot reach a watch', async () => {
      mockWatch.built = false;
      const tree = await render(<LinkedDevices />);
      expect(tree.queryByTestId('linked-devices-group-watches')).toBeNull();
      expect(tree.queryByTestId('linked-devices-garmin-watch')).toBeNull();
      expect(tree.getByTestId('linked-devices-group-web')).toBeTruthy();
      mockWatch.built = true;
    });
  });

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
      expect(mockCancelLinkNotice).toHaveBeenCalledWith('7');
      expect(mockLink.refresh).toHaveBeenCalled();
      expect(goBack).toHaveBeenCalledTimes(1);
    });

    it('keeps the link notices of the devices the list still shows', async () => {
      held.devices = [LAPTOP, TABLET];
      await render(<LinkedDevices />);

      expect(mockKeepLinkNotices).toHaveBeenLastCalledWith(['7', '8']);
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

    it("lists a link's only-direct flag and clears it through the engine", async () => {
      held.devices = [{ ...LAPTOP, onlyDirect: true }, TABLET];
      const tree = await render(<LinkedDevices />);
      expect(tree.getByTestId('linked-device-only-direct-7')).toBeTruthy();
      expect(tree.queryByTestId('linked-device-only-direct-8')).toBeNull();

      held.devices = [{ ...LAPTOP, onlyDirect: false }, TABLET];
      await act(async () => fireEvent.press(tree.getByTestId('linked-device-only-direct-clear-7')));
      expect(mockRemote.setLinkOnlyDirect).toHaveBeenCalledWith('7', false);
      expect(tree.queryByTestId('linked-device-only-direct-7')).toBeNull();
    });

    it("switches the phone's helper server through the engine", async () => {
      const tree = await render(<LinkedDevices />);
      await openAdvanced(tree);
      const checked = () =>
        tree.getByTestId('remote-link-helper-server').props.accessibilityState.checked;
      expect(checked()).toBe(true);

      held.helperServer = false;
      await act(async () => fireEvent.press(tree.getByTestId('remote-link-helper-server')));
      expect(mockRemote.setLinkHelperServer).toHaveBeenCalledWith(false);
      expect(checked()).toBe(false);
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
        within(list.getByTestId('linked-device-7')).getByText(
          'connectPage.connection.pathInternet · connectPage.connection.setUpRelay · 203.0.113.9'
        )
      ).toBeTruthy();
      expect(
        within(list.getByTestId('linked-device-8')).getByText(
          'connectPage.connection.pathDirect · connectPage.connection.setUpDirect · 198.51.100.20'
        )
      ).toBeTruthy();
      expect(
        within(list.getByTestId('linked-device-9')).queryByText(/remoteLink\.route/)
      ).toBeNull();
      list.unmount();

      const relayed = await render(<LinkedDeviceScreen id="7" />);
      expect(relayed.getByTestId('linked-device-route-7').props.children).toBe(
        'connectPage.connection.pathInternet · connectPage.connection.setUpRelay · 203.0.113.9'
      );
      relayed.unmount();
      const direct = await render(<LinkedDeviceScreen id="8" />);
      expect(direct.getByTestId('linked-device-route-8').props.children).toBe(
        'connectPage.connection.pathDirect · connectPage.connection.setUpDirect · 198.51.100.20'
      );
      direct.unmount();
      const never = await render(<LinkedDeviceScreen id="9" />);
      expect(never.queryByTestId('linked-device-route-9')).toBeNull();
    });

    it('gives the path and the address for a connection kept before its route was', async () => {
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
      expect(tree.getByTestId('linked-device-route-7').props.children).toBe(
        'connectPage.connection.pathInternet · 203.0.113.9'
      );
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

    it('joins no room for a code the engine refuses', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, 'WIFI:T:WPA;S:Orchard Shed;;');

      expect(mockLink.join).not.toHaveBeenCalled();
      expect(tree.getByText('remoteLink.invalidCode')).toBeTruthy();
    });

    it('hands the link how the scanned client reaches the phone, so the room waits for its dial', async () => {
      mockRemote.beginPairing.mockResolvedValue({
        room: ROOM,
        kind: 'browser',
        direct: true,
        onlyDirect: true,
      });
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      expect(mockLink.join).toHaveBeenCalledWith(ROOM, { direct: true, onlyDirect: true });
    });

    it('links a proved browser only after the athlete accepts', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      expect(mockLink.join).toHaveBeenCalledWith(ROOM, { direct: false, onlyDirect: false });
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

    it('schedules one notice for the device the athlete just linked, naming it', async () => {
      mockPermission.outcome = 'granted';
      const NEWLY = { ...TABLET, id: '9', name: 'Chrome on Windows', expiresAt: 2_000_000_000 };
      mockRemote.confirmPairingGranting.mockImplementation(() => {
        held.devices = [{ ...LAPTOP, expiresAt: 1_900_000_000 }, NEWLY];
        return true;
      });
      await linkProvedBrowser();

      expect(mockScheduleLinkNotice).toHaveBeenCalledTimes(1);
      expect(mockScheduleLinkNotice).toHaveBeenCalledWith(
        '9',
        expect.objectContaining({ title: expect.any(String), body: expect.any(String) })
      );
    });

    it('says the phone needs linking again while the engine reports its links were dropped', async () => {
      held.needsRelink = true;
      const tree = await render(<LinkedDevices />);
      expect(tree.getByTestId('remote-link-needs-relink')).toBeTruthy();
      held.needsRelink = false;
      const clear = await render(<LinkedDevices />);
      expect(clear.queryByTestId('remote-link-needs-relink')).toBeNull();
    });

    it('schedules no notice for a link made for one sitting, which ends within hours', async () => {
      mockPermission.outcome = 'granted';
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, onceAble: true });
      await act(async () => jest.advanceTimersByTime(1_000));
      const sheet = await askSheet();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-allow-once')));
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));

      expect(mockRemote.confirmPairingOnce).toHaveBeenCalled();
      expect(mockScheduleLinkNotice).not.toHaveBeenCalled();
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

    it('explains local network access in one line before the scanner opens, on the first link only', async () => {
      held.devices = [];
      const tree = await render(<LinkedDevices />);
      await act(async () => jest.advanceTimersByTime(1_000));
      await act(async () => tree.getByTestId('remote-link-link').props.onClick?.({}));
      const asked = mockConfirmAction.mock.calls.at(-1)[0] as { message: string } & Confirm;
      expect(asked.message).toBe('remoteLink.localNetworkAsk');
      expect(camera.props.onBarcodeScanned).toBeUndefined();
    });

    it('says in one line that local network access is off when the system refused it, with a way to Settings', async () => {
      useRemoteLinkStatus.setState({ directRefused: true });
      const off = await render(<LinkedDevices />);
      expect(off.getByText('remoteLink.localNetworkOff')).toBeTruthy();
      expect(off.getByTestId('linked-devices-local-network-off-settings')).toBeTruthy();

      useRemoteLinkStatus.setState({ directRefused: false });
      const on = await render(<LinkedDevices />);
      expect(on.queryByText('remoteLink.localNetworkOff')).toBeNull();
    });

    it('links for one sitting only when the client can hold that and the athlete chooses it', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, onceAble: true });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-allow-once')));
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-allow-import')));
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      expect(mockRemote.confirmPairingOnce).toHaveBeenCalledWith(['edit']);
      expect(mockRemote.confirmPairingGranting).not.toHaveBeenCalled();
    });

    it('links beside the device a renewal would replace when the athlete chooses a new device', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, renews: 'Kite on Plinth' });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-allow-import')));
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link-new')));
      expect(mockRemote.confirmPairingAsNew).toHaveBeenCalledWith(['edit']);
      expect(mockRemote.confirmPairingGranting).not.toHaveBeenCalled();
    });

    it('offers no new-device choice when the pairing renews nothing', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, renews: undefined });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      expect(sheet.queryByTestId('pairing-ask-link-new')).toBeNull();
    });

    it('links as usual when the athlete leaves the one-sitting choice off', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, onceAble: true });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      await act(async () => fireEvent.press(sheet.getByTestId('pairing-ask-link')));
      expect(mockRemote.confirmPairingGranting).toHaveBeenCalledWith(true, ['edit', 'import']);
      expect(mockRemote.confirmPairingOnce).not.toHaveBeenCalled();
    });

    it('offers no one-sitting choice to a client that did not say it can hold one', async () => {
      const tree = await render(<LinkedDevices />);
      await scan(tree, GOOD_CODE);
      mockRemote.pairingAsk.mockReturnValue({ ...ASK, onceAble: false });
      await act(async () => jest.advanceTimersByTime(1_000));

      const sheet = await askSheet();
      expect(sheet.queryByTestId('pairing-allow-once')).toBeNull();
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
      mockRemote.beginPairing.mockResolvedValue({
        room: ROOM,
        kind: 'browser',
        direct: false,
        onlyDirect: false,
      });
      const tree = await render(<LinkedDevices />);
      await type(tree, `  ${TYPED}  `);

      expect(mockRemote.beginPairing).toHaveBeenCalledWith(TYPED);
      expect(mockLink.join).toHaveBeenCalledWith(ROOM, { direct: false, onlyDirect: false });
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
      mockRemote.beginPairing.mockResolvedValue({
        room: ROOM,
        kind,
        direct: false,
        onlyDirect: false,
      });
      const tree = await render(<LinkedDevices />);
      await type(tree, TYPED);

      expect(tree.getByText(shown)).toBeTruthy();
      expect(tree.queryByText(absent)).toBeNull();
    });

    it('holds the code field and button while the engine derives the key', async () => {
      let finish: (room: object) => void = () => undefined;
      mockRemote.beginPairing.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      const tree = await render(<LinkedDevices />);
      await type(tree, TYPED);

      expect(tree.getByTestId('remote-link-code-submit').props.accessibilityState?.disabled).toBe(
        true
      );
      expect(tree.getByTestId('remote-link-code').props.editable).toBe(false);
      await act(async () => fireEvent.press(tree.getByTestId('remote-link-code-submit')));
      expect(mockRemote.beginPairing).toHaveBeenCalledTimes(1);

      await act(async () =>
        finish({ room: ROOM, kind: 'browser', direct: false, onlyDirect: false })
      );
      expect(tree.getByTestId('remote-link-waiting')).toBeTruthy();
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
      await act(async () => undefined);
      expect(mockRemote.beginPairing).toHaveBeenCalledTimes(1);
      expect(mockRemote.beginPairing).toHaveBeenCalledWith(GOOD_CODE);
      expect(mockLink.join).toHaveBeenCalledWith(ROOM, { direct: false, onlyDirect: false });
      expect(tree.getByTestId('remote-link-waiting')).toBeTruthy();

      await tree.rerender(<LinkedDevices inviteCode={GOOD_CODE} />);
      expect(mockRemote.beginPairing).toHaveBeenCalledTimes(1);
    });

    it('asks the athlete before pinning the browser', async () => {
      mockRemote.pairingAsk.mockReturnValue(ASK);
      await render(<LinkedDevices inviteCode={GOOD_CODE} />);
      await act(async () => undefined);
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

  describe('removed computers', () => {
    const REMOVED = {
      id: '3',
      name: 'Safari on Mac',
      kind: 'browser',
      linkedAt: 1_700_000_000,
      removedAt: 1_700_100_000,
      removedBy: 'phone',
      writes: [
        {
          id: '9',
          deviceId: '3',
          method: 'labels.remove',
          targetId: 'l1',
          summary: 'Removed a label',
          at: 1_700_050_000,
          canPutBack: false,
          putBackAt: undefined,
        },
      ],
    };

    it('lists a removed computer with its change, and Clear empties the list', async () => {
      held.removed = [REMOVED];
      mockRemote.clearRemovedLinks.mockImplementation(() => {
        held.removed = [];
      });
      const tree = await render(<LinkedDevices />);
      const section = tree.getByTestId('linked-devices-removed');
      expect(within(section).getByText('Safari on Mac')).toBeTruthy();
      expect(within(section).getByText('Removed a label')).toBeTruthy();

      await act(async () => fireEvent.press(tree.getByTestId('linked-devices-removed-clear')));

      expect(mockRemote.clearRemovedLinks).toHaveBeenCalledTimes(1);
      expect(tree.queryByTestId('linked-devices-removed')).toBeNull();
    });

    it('shows no Removed section when none were removed', async () => {
      const tree = await render(<LinkedDevices />);
      expect(tree.queryByTestId('linked-devices-removed')).toBeNull();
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

  describe('an engine refusal of a control', () => {
    const refusal = () => {
      throw new Error('database is locked');
    };
    const LIVE = [
      { id: 11, since: 1_700_000_000, remoteAddress: '192.0.2.4', route: 'direct' },
      { id: 12, since: 1_700_000_060, remoteAddress: '198.51.100.20', route: 'relay' },
    ];

    const cases: {
      name: string;
      press: () => Promise<Awaited<ReturnType<typeof render>>>;
      thrower: () => jest.Mock;
      testID: string;
    }[] = [
      {
        name: 'the only-direct button',
        testID: 'linked-device-only-direct-clear-7',
        thrower: () => mockRemote.setLinkOnlyDirect,
        press: async () => {
          held.devices = [{ ...LAPTOP, onlyDirect: true }, TABLET];
          return render(<LinkedDevices />);
        },
      },
      {
        name: 'Clear removed',
        testID: 'linked-devices-removed-clear',
        thrower: () => mockRemote.clearRemovedLinks,
        press: async () => {
          held.removed = [
            {
              id: '3',
              name: 'Safari on Mac',
              kind: 'browser',
              linkedAt: 1_700_000_000,
              removedAt: 1_700_100_000,
              removedBy: 'phone',
              writes: [],
            },
          ];
          return render(<LinkedDevices />);
        },
      },
      {
        name: 'ending one connection',
        testID: 'live-connection-disconnect-11',
        thrower: () => mockRemote.disconnectLinkedConnection,
        press: async () => {
          held.live = () => LIVE;
          return render(<LinkedDevices />);
        },
      },
      {
        name: 'ending every connection of a device',
        testID: 'live-connections-disconnect-7',
        thrower: () => mockRemote.disconnectLinkedDevice,
        press: async () => {
          held.live = () => LIVE;
          return render(<LinkedDevices />);
        },
      },
    ];

    it.each(cases)('$name raises the not-saved notice and does not throw', async (control) => {
      const refused = jest.fn();
      const stop = onSettingRefused(refused);
      const tree = await control.press();
      control.thrower().mockImplementation(refusal);
      await act(async () => fireEvent.press(tree.getByTestId(control.testID)));
      stop();
      expect(refused).toHaveBeenCalledTimes(1);
    });

    it('Put back raises the not-saved notice and does not throw', async () => {
      held.devices = [LAPTOP, TABLET];
      held.writes = (id) => (id === LAPTOP.id ? [NEWEST, OLDER] : []);
      const refused = jest.fn();
      const stop = onSettingRefused(refused);
      const tree = await render(<LinkedDeviceScreen id={LAPTOP.id} />);
      mockRemote.putBackRemoteWrite.mockImplementationOnce(refusal);
      await act(async () =>
        fireEvent.press(tree.getByTestId(`linked-device-put-back-${NEWEST.id}`))
      );
      stop();
      expect(refused).toHaveBeenCalledTimes(1);
      expect(mockEngine.notify).not.toHaveBeenCalled();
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
          'connectPage.connection.pathInternet · connectPage.connection.setUpRelay · 198.51.100.20'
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

    it('reads the changes again when a linked browser writes while the screen is open', async () => {
      held.writes = () => [];
      const tree = await render(<LinkedDeviceScreen id={LAPTOP.id} />);
      expect(tree.queryByText(NEWEST.summary)).toBeNull();

      held.writes = (id) => (id === LAPTOP.id ? [NEWEST] : []);
      await act(async () => emit('remoteWrote'));

      expect(tree.getByText(NEWEST.summary)).toBeTruthy();
    });

    /**
     * Scenario: a linked computer renamed a section and the athlete puts it back from the
     * change list.
     * Expected behaviour: only a kept change offers Put back. Pressing it asks the engine by the
     * change's id, refreshes the screens on the channel the engine names and reads the list
     * again; a change the engine refuses says why and refreshes nothing.
     */
    it('puts a kept change back through the engine and says why a refused one stays', async () => {
      const tree = await render(<LinkedDeviceScreen id={LAPTOP.id} />);
      expect(tree.queryByTestId(`linked-device-put-back-${OLDER.id}`)).toBeNull();
      const reads = mockRemote.linkedDevicesScreen.mock.calls.length;

      mockRemote.putBackRemoteWrite.mockReturnValueOnce({ refused: undefined, moved: 'sections' });
      await act(async () =>
        fireEvent.press(tree.getByTestId(`linked-device-put-back-${NEWEST.id}`))
      );
      expect(mockRemote.putBackRemoteWrite).toHaveBeenCalledWith(NEWEST.id);
      expect(mockEngine.notify).toHaveBeenCalledWith('sections');
      expect(mockRemote.linkedDevicesScreen.mock.calls.length).toBeGreaterThan(reads);

      mockEngine.notify.mockClear();
      mockRemote.putBackRemoteWrite.mockReturnValueOnce({
        refused: (jest.requireMock('veloqrs') as { FfiPutBackRefusal: { ChangedSince: number } })
          .FfiPutBackRefusal.ChangedSince,
        moved: '',
      });
      await act(async () =>
        fireEvent.press(tree.getByTestId(`linked-device-put-back-${NEWEST.id}`))
      );
      expect(mockEngine.notify).not.toHaveBeenCalled();
      expect(mockShowNotice).toHaveBeenLastCalledWith(
        expect.objectContaining({ message: 'remoteLink.putBackRefused.changedSince' })
      );
    });

    /**
     * Scenario: a linked computer changed twelve names and the athlete wants the last of them
     * back; the first page lists five.
     * Expected behaviour: the list ends with Show more, which reads a longer list from the
     * engine, and the twelfth change then offers Put back by its own id.
     */
    it('lists older changes on Show more so the twelfth can be put back', async () => {
      const many = Array.from({ length: 12 }, (_, i) => ({
        ...NEWEST,
        id: String(100 - i),
        summary: `Renamed section ${i}`,
        at: 1_700_000_200 - i,
      }));
      mockRemote.linkedDevicesScreen.mockImplementation((limit: number) => ({
        browsers: [
          {
            device: LAPTOP,
            writes: many.slice(0, limit),
            connections: [],
            live: [],
          },
        ],
        refusedToday: 0,
        removed: [],
        needsRelink: false,
      }));
      const tree = await render(<LinkedDeviceScreen id={LAPTOP.id} />);
      expect(tree.queryByTestId('linked-device-write-89')).toBeNull();

      await act(async () => fireEvent.press(tree.getByTestId(`linked-device-more-${LAPTOP.id}`)));
      expect(tree.getByTestId('linked-device-write-89')).toBeTruthy();
      expect(tree.queryByTestId(`linked-device-more-${LAPTOP.id}`)).toBeNull();

      mockRemote.putBackRemoteWrite.mockReturnValueOnce({ refused: undefined, moved: 'sections' });
      await act(async () => fireEvent.press(tree.getByTestId('linked-device-put-back-89')));
      expect(mockRemote.putBackRemoteWrite).toHaveBeenCalledWith('89');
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
      mocks.remote.directAddresses.mockReturnValue([{ address: '192.0.2.7', port: 49152 }]);
      mocks.remote.directAnnouncement.mockReturnValue(ANNOUNCED);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    describe('the link screen lists every address the phone answers on', () => {
      beforeAll(() => {
        useVariant('expo-clipboard', 1);
      });

      afterAll(() => {
        useVariant('expo-clipboard', 0);
      });

      /**
       * Scenario: the phone listens on a Wi-Fi address and a VPN address.
       * Expected behaviour: each is a row of its own that copies its own
       * address, so a computer on either network can be given the one it
       * reaches; and the list follows the engine as the addresses change.
       */
      it('shows one row and one copy action for each address', () => {
        mocks.remote.directAddresses.mockReturnValue([
          { address: '192.0.2.7', port: 49152 },
          { address: '198.51.100.4', port: 49152 },
        ]);
        const tree = render(<LinkedDevices />);

        expect(tree.getByText('192.0.2.7:49152')).toBeTruthy();
        expect(tree.getByText('198.51.100.4:49152')).toBeTruthy();
        const copies = tree.getAllByTestId(/^remote-link-direct-copy-\d+$/);
        expect(copies).toHaveLength(2);

        fireEvent.press(copies[1]);
        expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('198.51.100.4:49152');
        fireEvent.press(copies[0]);
        expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('192.0.2.7:49152');

        mocks.remote.directAddresses.mockReturnValue([{ address: '198.51.100.4', port: 49152 }]);
        act(() => {
          jest.advanceTimersByTime(2_000);
        });
        expect(tree.queryByText('192.0.2.7:49152')).toBeNull();
        expect(tree.getAllByTestId(/^remote-link-direct-copy-\d+$/)).toHaveLength(1);
      });

      it('shows no address block while the engine lists none', () => {
        mocks.remote.directAddresses.mockReturnValue([]);
        const tree = render(<LinkedDevices />);
        expect(tree.queryByTestId('remote-link-direct-address')).toBeNull();
      });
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

describe('linkedDeviceRoute', () => {
  const t = ((key: string) => key) as never;

  it('names a relayed connection over a link-local address as on this network, set up by the helper server', () => {
    expect(linkedDeviceRoute({ route: 'relay', remoteAddress: '169.254.20.5' }, t)).toBe(
      'connectPage.connection.pathDirect · connectPage.connection.setUpRelay · 169.254.20.5'
    );
  });

  it('never names a relayed connection as going through the relay, whatever its address', () => {
    expect(linkedDeviceRoute({ route: 'relay', remoteAddress: '203.0.113.9' }, t)).toBe(
      'connectPage.connection.pathInternet · connectPage.connection.setUpRelay · 203.0.113.9'
    );
  });

  it("takes the engine's word for this network from a stored row over the address", () => {
    expect(
      linkedDeviceRoute({ route: 'direct', remoteAddress: '203.0.113.9', thisNetwork: true }, t)
    ).toBe('connectPage.connection.pathDirect · connectPage.connection.setUpDirect · 203.0.113.9');
  });

  it('gives the path and the address alone for a connection kept before its route was', () => {
    expect(linkedDeviceRoute({ route: undefined, remoteAddress: '203.0.113.9' }, t)).toBe(
      'connectPage.connection.pathInternet · 203.0.113.9'
    );
  });

  it('gives the set-up alone for a relayed connection with no address', () => {
    expect(linkedDeviceRoute({ route: 'relay', remoteAddress: '' }, t)).toBe(
      'connectPage.connection.setUpRelay'
    );
  });

  it('gives nothing for a device that never connected', () => {
    expect(linkedDeviceRoute(undefined, t)).toBeNull();
  });
});
