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

const mockConfirmAction = jest.fn();
jest.mock('@/shared/ui/dialog', () => ({
  confirmAction: (args: unknown) => mockConfirmAction(args),
}));

jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    remote: {
      linkedDevicesScreen: jest.fn(),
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
} = { devices: [], writes: () => [], connections: () => [], refusedToday: 0 };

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
  held.devices = [LAPTOP];
  held.writes = () => [];
  held.connections = () => [];
  held.refusedToday = 0;
  mockRemote.linkedDevicesScreen.mockImplementation(() => ({
    browsers: (held.devices as { id: string }[]).map((device) => ({
      device,
      writes: held.writes(device.id),
      connections: held.connections(device.id),
    })),
    refusedToday: held.refusedToday,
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
