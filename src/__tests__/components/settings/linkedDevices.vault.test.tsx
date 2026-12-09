/**
 * Scenario: the athlete opens a linked device from the list, from the Settings
 * sheet, and manages it on its own screen.
 *
 * Expected behaviour: list rows only navigate, the device screen holds Rename,
 * Disconnect (while connected) and Remove with no in-page Back, and the sheet
 * and the list word one device's state the same way.
 */

import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

import { LinkedDevices } from '@/features/settings/components/LinkedDevices';
import { LinkedDeviceScreen } from '@/features/settings/components/LinkedDeviceScreen';
import { RemoteLinkSheet } from '@/features/settings/components/RemoteLinkSheet';
import { useRemoteLinkStatus } from '@/shared/app/remoteLinkStatus';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { initialiseI18n, changeLanguage } from '@/i18n';

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));
jest.mock('@/shared/native/engine', () => ({
  ...jest.requireActual('@/shared/native/engine'),
  isEngineReady: () => true,
  getEngine: () => ({ subscribe: () => () => undefined }),
}));
jest.mock('@/shared/ui/dialog', () => ({ confirmAction: jest.fn() }));
jest.mock('@/features/settings/lib/remoteLinkSession', () => ({
  remoteLink: { refresh: jest.fn(), join: jest.fn(), leave: jest.fn() },
  disconnectRemoteLink: jest.fn(),
}));
jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    remote: {
      linkedDevicesScreen: jest.fn(),
      removeLinkedDevice: jest.fn(),
      disconnectLinkedDevice: jest.fn(),
      renameLinkedDevice: jest.fn(),
      setLinkedDeviceScope: jest.fn(),
    },
  })
);

const mockRemote = jest.requireMock('veloqrs').remote as Record<string, jest.Mock>;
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

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(async () => {
  await changeLanguage('en-GB');
  jest.clearAllMocks();
  mockRemote.linkedDevicesScreen.mockReturnValue({
    browsers: [LIVE, IDLE].map((device) => ({ device, writes: [], connections: [] })),
    refusedToday: 0,
  });
  useRemoteLinkStatus.setState({ connected: 1, linked: 2, rooms: 2 });
});

describe('linked devices list', () => {
  it('renders no per-row rename or disconnect, and a row opens the device route', async () => {
    const tree = await render(<LinkedDevices />);
    expect(tree.queryByTestId('linked-device-rename-7')).toBeNull();
    expect(tree.queryByTestId('linked-device-disconnect-7')).toBeNull();

    await act(async () => fireEvent.press(tree.getByTestId('linked-device-7')));
    expect(navigateTo).toHaveBeenCalledWith('/linked-devices/7');
  });
});

describe('linked device screen', () => {
  it('holds rename, disconnect for a connected device and remove, and no back button', async () => {
    const tree = await render(<LinkedDeviceScreen id="7" />);
    expect(tree.getByTestId('linked-device-rename-7')).toBeTruthy();
    expect(tree.getByTestId('linked-device-disconnect-7')).toBeTruthy();
    expect(tree.getByTestId('linked-device-remove')).toBeTruthy();
    expect(tree.queryByTestId('linked-device-back')).toBeNull();

    await act(async () => fireEvent.press(tree.getByTestId('linked-device-disconnect-7')));
    expect(mockRemote.disconnectLinkedDevice).toHaveBeenCalledWith('7');
  });

  it("widens and narrows a device's scope from its own page, keeping read and delete", async () => {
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
  });

  it('offers no disconnect for a device that is not connected', async () => {
    const tree = await render(<LinkedDeviceScreen id="9" />);
    expect(tree.queryByTestId('linked-device-disconnect-9')).toBeNull();
    expect(tree.getByTestId('linked-device-rename-9')).toBeTruthy();
  });

  it('saves a trimmed name, and cancel leaves the name alone', async () => {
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

describe('linked devices sheet', () => {
  it('words a device state as the list does, and a row opens the device route', async () => {
    const list = await render(<LinkedDevices />);
    const listLabel = list.getByTestId('linked-device-7').props.accessibilityLabel;
    list.unmount();

    const sheet = await render(<RemoteLinkSheet />);
    expect(sheet.getByTestId('linked-browser-7').props.accessibilityLabel).toBe(listLabel);
    expect(mockRemote.linkedDevicesScreen).toHaveBeenCalled();

    await act(async () => fireEvent.press(sheet.getByTestId('linked-browser-7')));
    expect(goBack).toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith('/linked-devices/7');
  });

  it('labels the all-connections action as disconnect all', async () => {
    const sheet = await render(<RemoteLinkSheet />);
    expect(sheet.getByText('Disconnect all')).toBeTruthy();
  });
});
