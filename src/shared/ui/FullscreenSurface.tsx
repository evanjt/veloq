/**
 * A full-window surface that fades in over the screen: it owns its visibility, the fade and
 * Android back, and can turn the window while it is open.
 *
 * An orientation, when given, is taken on open and handed back on close or when the owner
 * unmounts with the surface open. It is read once at open: a window that changes while the
 * surface is up must not hand back a lock it did not take.
 */

import React, { useEffect, useState } from 'react';
import type { ModalProps } from 'react-native';
import type { OrientationLock } from 'expo-screen-orientation';
import * as ScreenOrientation from 'expo-screen-orientation';

import { FullWindowModal } from './FullWindowModal';

export interface FullscreenOrientation {
  /** The orientations the surface's own controller accepts. */
  supportedOrientations: NonNullable<ModalProps['supportedOrientations']>;
  /** The lock requested while the surface is open, or null to request none. */
  lockOnOpen: OrientationLock | null;
  /** The lock requested when the surface closes or unmounts, or null to request none. */
  lockOnClose: OrientationLock | null;
}

export interface FullscreenSurfaceProps {
  visible: boolean;
  onRequestClose: () => void;
  orientation?: FullscreenOrientation;
  /** Draw under the navigation bar too, as a surface of its own content does. */
  navigationBarTranslucent?: boolean;
  children: React.ReactNode;
}

export function FullscreenSurface({
  visible,
  onRequestClose,
  orientation,
  navigationBarTranslucent,
  children,
}: FullscreenSurfaceProps) {
  const [taken, setTaken] = useState<FullscreenOrientation | null>(null);
  const [wasVisible, setWasVisible] = useState(false);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    setTaken(visible ? (orientation ?? null) : null);
  }

  useEffect(() => {
    if (taken === null) return undefined;
    const { lockOnOpen, lockOnClose } = taken;
    if (lockOnOpen !== null) void ScreenOrientation.lockAsync(lockOnOpen);
    return () => {
      if (lockOnClose !== null) void ScreenOrientation.lockAsync(lockOnClose);
    };
  }, [taken]);

  const shown = taken ?? orientation;
  return (
    <FullWindowModal
      visible={visible}
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent={navigationBarTranslucent}
      supportedOrientations={shown?.supportedOrientations}
      onRequestClose={onRequestClose}
    >
      {children}
    </FullWindowModal>
  );
}
