/**
 * Scenario: the athlete turns on connecting directly on this network from the
 * Linked devices screen.
 *
 * Expected behaviour: the switch is off on a fresh install and the address row is
 * absent; turning it on keeps the setting in the engine's store, asks the
 * controller to reconcile, and shows the address the engine bound.
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';

import { LinkedDevices } from '@/features/settings/components/LinkedDevices';
import { remoteLink } from '@/features/settings/lib/remoteLinkSession';
import { initialiseI18n, changeLanguage } from '@/i18n';

jest.mock('expo-clipboard', () => ({
  ...jest.requireActual('expo-clipboard'),
  setStringAsync: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));
jest.mock('@/shared/native/engine', () => ({
  ...jest.requireActual('@/shared/native/engine'),
  isEngineReady: () => true,
  getEngine: () => ({ subscribe: () => () => undefined }),
}));
jest.mock('@/features/settings/lib/remoteLinkSession', () => ({
  remoteLink: { refresh: jest.fn(), join: jest.fn(), leave: jest.fn() },
  disconnectRemoteLink: jest.fn(),
}));
jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    remote: {
      linkedDevicesScreen: jest.fn(() => ({ browsers: [], refusedToday: 0 })),
      directAddress: jest.fn(),
    },
    settings: { getSetting: jest.fn(), setSetting: jest.fn() },
  })
);

const mocks = jest.requireMock('veloqrs') as {
  remote: Record<string, jest.Mock>;
  settings: Record<string, jest.Mock>;
};

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(async () => {
  await changeLanguage('en-GB');
  jest.clearAllMocks();
  mocks.settings.getSetting.mockReturnValue(undefined);
  mocks.remote.directAddress.mockReturnValue({ address: '192.0.2.7', port: 49152 });
});

describe('connect directly setting', () => {
  it('is off on a fresh install and shows no address', () => {
    const { getByTestId, queryByTestId } = render(<LinkedDevices />);
    expect(getByTestId('remote-link-direct').props.accessibilityState?.checked).toBe(false);
    expect(queryByTestId('remote-link-direct-address')).toBeNull();
  });

  it('keeps the setting, reconciles and shows the bound address when turned on', () => {
    const { getByTestId, getByText } = render(<LinkedDevices />);
    fireEvent.press(getByTestId('remote-link-direct'));
    expect(mocks.settings.setSetting).toHaveBeenCalledWith('link_direct', '1');
    expect(remoteLink.refresh).toHaveBeenCalled();
    expect(getByText('192.0.2.7:49152')).toBeTruthy();
  });

  it('shows nothing while the listener is closed', () => {
    mocks.settings.getSetting.mockReturnValue('1');
    mocks.remote.directAddress.mockReturnValue(undefined);
    const { queryByTestId } = render(<LinkedDevices />);
    expect(queryByTestId('remote-link-direct-address')).toBeNull();
  });

  it('copies the address the listener bound, as shown', async () => {
    mocks.settings.getSetting.mockReturnValue('1');
    const { getByTestId } = render(<LinkedDevices />);
    fireEvent.press(getByTestId('remote-link-direct-copy'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('192.0.2.7:49152'));
  });
});
