import React from 'react';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/shared/app/navigation';
import { useUsbWatchActive, useUsbWatchSession, watchOnCable } from '@/shared/native/usbWatch';

import { IconButton } from './IconButton';

/**
 * The watch mark in a tab's title bar: shown while watch import is on, outside demo, on Android, and a
 * watch is on the cable. It opens the watch screen.
 */
export function WatchCableHeaderItem() {
  const { t } = useTranslation();
  const active = useUsbWatchActive();
  const onCable = useUsbWatchSession((s) => watchOnCable(s.state));
  if (!active || !onCable) return null;
  return (
    <IconButton
      testID="watch-cable-header-item"
      accessibilityLabel={t('watchImport.iconLabel')}
      onPress={() => navigateTo('/watch-import')}
    >
      <IconButton.Glyph name="watch-variant" />
    </IconButton>
  );
}
