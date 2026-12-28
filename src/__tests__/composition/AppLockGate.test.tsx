/**
 * Scenario: an iPhone with app lock on, and a form sheet in front when the lock comes up.
 *
 * Expected behaviour: the lock screen draws in a window overlay, not a modal (iOS refuses a
 * modal while a sheet is up), and reports itself shown on mount, so the native cover gives way
 * to it. A cancelled prompt leaves an Unlock control that asks again.
 */

import React from 'react';
import { Modal, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { AppLockGate } from '@/composition/AppLockGate';
import { initialLockState, reportLockScreenShown, useAppLock } from '@/shared/app/appLock';

jest.mock('react-native-screens', () => ({
  ...jest.requireActual('react-native-screens'),
  FullWindowOverlay: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/shared/app/appLock', () => ({
  ...jest.requireActual('@/shared/app/appLock'),
  reportLockScreenShown: jest.fn(),
}));
jest.mock('@/shared/app/splash', () => ({ releaseSplash: jest.fn() }));
jest.mock('@/features/recording', () => ({ useSessionReturnRoute: () => null }));

describe('AppLockGate on iOS', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    jest.mocked(reportLockScreenShown).mockClear();
    useAppLock.setState(initialLockState({ on: true, askAfterMs: 0 }), true);
  });

  it('draws in an overlay and reports shown on mount, and Unlock asks again after a cancel', async () => {
    const unlock = jest.fn().mockResolvedValue('cancelled');
    render(<AppLockGate covered unlock={unlock} inFront={() => true} />);
    await act(async () => {});

    expect(screen.getByTestId('app-lock-screen')).toBeTruthy();
    expect(screen.UNSAFE_queryByType(Modal)).toBeNull();
    expect(reportLockScreenShown).toHaveBeenCalledWith(true);
    expect(unlock).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.press(screen.getByTestId('app-lock-unlock'));
    });
    expect(unlock).toHaveBeenCalledTimes(2);
  });
});
