/**
 * Scenario: the athlete opens Link a device with the direct listener open, so a
 * computer on the same network can find the phone.
 *
 * Expected behaviour: the phone announces the engine's service while the screen
 * is mounted and the app is in front, and stops when the screen closes or the
 * app leaves the front.
 */

import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render } from '@testing-library/react-native';

import { LinkedDevices } from '@/features/settings/components/LinkedDevices';
import { serviceAnnouncer } from '@/shared/native/serviceAnnouncer';
import { initialiseI18n } from '@/i18n';

jest.mock('@/shared/native/serviceAnnouncer', () => ({
  serviceAnnouncer: { advertise: jest.fn(), stop: jest.fn() },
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
      directAnnouncement: jest.fn(),
    },
    settings: { getSetting: jest.fn(), setSetting: jest.fn() },
  })
);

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

function appState(state: AppStateStatus) {
  act(() => {
    for (const listener of changeListeners) listener(state);
  });
}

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
