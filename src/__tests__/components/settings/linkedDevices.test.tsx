/**
 * Scenario: the athlete manages the browsers linked to the library, and links
 * a new one by scanning the code its page shows.
 *
 * Expected behaviour: removing asks first, then unlinks the browser and closes
 * its room. A code the engine refuses joins no room. A good code waits in the
 * browser's room; once the browser proves the secret the athlete is asked, and
 * only an accept links it. Either answer leaves the pairing room.
 */

import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { useCameraPermissions } from 'expo-camera';

import { goBack } from '@/shared/app/navigation';
import { LinkedDevices } from '@/features/settings/components/LinkedDevices';
import { LinkedDeviceScreen } from '@/features/settings/components/LinkedDeviceScreen';
import { PairingAskSheet } from '@/features/settings/components/PairingAskSheet';
import type { FfiPairingAsk } from 'veloqrs';

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

/** The sheets the screen opened, each with the settle its route would call. */
const mockOpened: { route: string; input: unknown; settle: (result: unknown) => void }[] = [];
const mockOpenSheet = (route: string, input: unknown) =>
  new Promise((settle) => mockOpened.push({ route, input, settle }));
jest.mock('@/shared/app/sheetRequest', () => ({ useSheetOpener: () => mockOpenSheet }));

const listeners = new Map<string, Set<() => void>>();
const mockEngine = {
  subscribe: (event: string, callback: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    listeners.set(event, set.add(callback));
    return () => set.delete(callback);
  },
};
const emit = (event: string) => listeners.get(event)?.forEach((callback) => callback());

jest.mock('@/shared/native/engine', () => ({
  ...jest.requireActual('@/shared/native/engine'),
  isEngineReady: () => true,
  getEngine: () => mockEngine,
}));

type CameraProps = { onBarcodeScanned?: (result: { data: string }) => void };
const camera: { props: CameraProps } = { props: {} };

jest.mock('expo-camera', () => ({
  ...jest.requireActual('expo-camera'),
  CameraView: (props: CameraProps) => {
    camera.props = props;
    return null;
  },
  useCameraPermissions: jest.fn(),
}));

const mockPermission: { outcome: 'granted' | 'askable' | 'blocked' } = { outcome: 'granted' };
const mockRequestPermission = jest.fn(async () => mockPermission.outcome);
jest.mock('@/shared/app/permissions/notifications', () => ({
  readNotificationPermission: async () => mockPermission.outcome,
  requestNotificationPermissionOutcome: () => mockRequestPermission(),
  useNotificationPermission: () => ({
    outcome: mockPermission.outcome,
    request: mockRequestPermission,
  }),
}));

const mockConfirmAction = jest.fn();
jest.mock('@/shared/ui/dialog', () => ({
  confirmAction: (args: unknown) => mockConfirmAction(args),
}));

jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    remote: {
      linkedDevicesScreen: jest.fn(),
      setLinkEndpoints: jest.fn(),
      removeLinkedDevice: jest.fn(),
      disconnectLinkedDevice: jest.fn(),
      renameLinkedDevice: jest.fn(),
      disconnectAll: jest.fn(),
      beginPairing: jest.fn(),
      pairingAsk: jest.fn(),
      confirmPairingGranting: jest.fn(),
      cancelPairing: jest.fn(),
    },
  })
);
jest.mock('@/features/settings/lib/remoteLinkSession', () => ({
  remoteLink: { refresh: jest.fn(), join: jest.fn(), leave: jest.fn() },
}));

const mockRemote = jest.requireMock('veloqrs').remote as Record<string, jest.Mock>;
const mockLink = jest.requireMock('@/features/settings/lib/remoteLinkSession').remoteLink as Record<
  string,
  jest.Mock
>;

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
/** What the engine's one screen read holds, set per test. */
const held: {
  devices: unknown[];
  writes: (id: string) => unknown[];
  connections: (id: string) => unknown[];
  refusedToday: number;
  relay: string | undefined;
  stun: string | undefined;
} = {
  devices: [],
  writes: () => [],
  connections: () => [],
  refusedToday: 0,
  relay: undefined,
  stun: undefined,
};

const ROOM = 'room-0123456789abcdefghij';
const GOOD_CODE = '{"v":1,"room":"room-0123456789abcdefghij"}';

type Confirm = { onConfirm: () => void; onCancel?: () => void };
const lastConfirm = (): Confirm => mockConfirmAction.mock.calls.at(-1)[0] as Confirm;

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
  held.refusedToday = 0;
  held.relay = undefined;
  held.stun = undefined;
  mockRemote.linkedDevicesScreen.mockImplementation(() => ({
    browsers: (held.devices as { id: string }[]).map((device) => ({
      device,
      writes: held.writes(device.id),
      connections: held.connections(device.id),
    })),
    refusedToday: held.refusedToday,
    relay: held.relay,
    stun: held.stun,
  }));
  mockRemote.setLinkEndpoints.mockImplementation((relay?: string, stun?: string) => ({
    relay,
    stun,
  }));
  mockRemote.pairingAsk.mockReturnValue(null);
  mockRemote.beginPairing.mockImplementation((qr: string) => {
    if (qr !== GOOD_CODE) throw new Error('pairing refused: Malformed');
    return ROOM;
  });
});

afterEach(() => jest.useRealTimers());

/** The pairing ask sheet the screen opened, rendered as its route renders it. */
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

async function scan(tree: Awaited<ReturnType<typeof render>>, data: string) {
  await act(async () => fireEvent.press(tree.getByTestId('remote-link-link')));
  const handler = camera.props.onBarcodeScanned;
  expect(handler).toBeDefined();
  await act(async () => handler?.({ data }));
}

describe('linked devices', () => {
  it("shows the phone's relay and STUN as the engine holds them", async () => {
    held.relay = 'wss://relay.example.test/rooms/';
    held.stun = '203.0.113.9:3478';
    const tree = await render(<LinkedDevices />);
    expect(tree.getByTestId('remote-link-relay').props.value).toBe(
      'wss://relay.example.test/rooms/'
    );
    expect(tree.getByTestId('remote-link-stun').props.value).toBe('203.0.113.9:3478');
  });

  it('sets the relay and STUN through the engine, a blank one meaning the default', async () => {
    const tree = await render(<LinkedDevices />);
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
    await act(async () => fireEvent.changeText(tree.getByTestId('remote-link-relay'), 'ftp://x/'));
    await act(async () => fireEvent.press(tree.getByTestId('remote-link-endpoints-save')));
    expect(tree.getByText('relay must start with wss://')).toBeTruthy();
    expect(tree.getByTestId('remote-link-relay').props.value).toBe('ftp://x/');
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
    await act(async () => fireEvent.changeText(tree.getByTestId('remote-link-code'), text));
    await act(async () => fireEvent.press(tree.getByTestId('remote-link-code-submit')));
  }

  it('hands the typed text to beginPairing, waits in the room and shows the code on the ask', async () => {
    mockRemote.beginPairing.mockReturnValue(ROOM);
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
