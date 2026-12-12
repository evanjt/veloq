/**
 * Scenario: a fullscreen surface opens over a screen, optionally turning the window, and closes
 * by Android back, by its owner, or by the screen unmounting under it.
 *
 * Expected behaviour: back reaches the owner's close handler, and the orientation taken on open
 * is the one handed back, whenever and however the surface goes.
 */

import React from 'react';
import { Modal, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import * as ScreenOrientation from 'expo-screen-orientation';

import { FullscreenSurface } from '@/shared/ui/FullscreenSurface';
import type { FullscreenOrientation } from '@/shared/ui/FullscreenSurface';

jest.mock('expo-screen-orientation', () => ({
  ...jest.requireActual('expo-screen-orientation'),
  lockAsync: jest.fn(() => Promise.resolve()),
}));

const lockAsync = ScreenOrientation.lockAsync as jest.Mock;
const { OrientationLock } = ScreenOrientation;

const landscape: FullscreenOrientation = {
  supportedOrientations: ['landscape-left', 'landscape-right'],
  lockOnOpen: OrientationLock.LANDSCAPE,
  lockOnClose: OrientationLock.PORTRAIT_UP,
};

const held: FullscreenOrientation = {
  supportedOrientations: ['portrait', 'landscape-left'],
  lockOnOpen: null,
  lockOnClose: null,
};

function surface(props: {
  visible: boolean;
  orientation?: FullscreenOrientation;
  onRequestClose?: () => void;
}) {
  return (
    <FullscreenSurface onRequestClose={props.onRequestClose ?? jest.fn()} {...props}>
      <Text>content</Text>
    </FullscreenSurface>
  );
}

beforeEach(() => lockAsync.mockClear());

describe('FullscreenSurface', () => {
  it('fades in and closes on Android back', () => {
    const onRequestClose = jest.fn();
    render(surface({ visible: true, onRequestClose }));
    const modal = screen.UNSAFE_getByType(Modal);
    expect(modal.props.animationType).toBe('fade');
    modal.props.onRequestClose();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it('takes the lock on open and hands back the orientation on close', () => {
    const view = render(surface({ visible: false, orientation: landscape }));
    expect(lockAsync).not.toHaveBeenCalled();
    view.rerender(surface({ visible: true, orientation: landscape }));
    expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE);
    view.rerender(surface({ visible: false, orientation: landscape }));
    expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
    expect(lockAsync).toHaveBeenCalledTimes(2);
  });

  it('hands the orientation back when unmounted while open', () => {
    const view = render(surface({ visible: true, orientation: landscape }));
    view.unmount();
    expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
  });

  it('keeps the orientation in force at open when the window changes while open', () => {
    const view = render(surface({ visible: true, orientation: landscape }));
    view.rerender(surface({ visible: true, orientation: held }));
    expect(screen.UNSAFE_getByType(Modal).props.supportedOrientations).toEqual(
      landscape.supportedOrientations
    );
    view.rerender(surface({ visible: false, orientation: held }));
    expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
    expect(lockAsync).toHaveBeenCalledTimes(2);
  });

  it('requests no lock for a surface with no orientation or a held one', () => {
    const none = render(surface({ visible: true }));
    none.unmount();
    const heldView = render(surface({ visible: true, orientation: held }));
    heldView.unmount();
    expect(lockAsync).not.toHaveBeenCalled();
  });
});
