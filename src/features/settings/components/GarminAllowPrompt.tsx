import React from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, Portal, Text } from 'react-native-paper';

import { useLockCovered } from '@/shared/app/appLock';
import { Button } from '@/shared/ui';

import { useGarminAllowPrompt } from '../lib/garmin/garminAllowPrompt';

/**
 * The question a linked browser's Garmin key waits on. The app takes it down when the ask ends,
 * which a native alert cannot be. Held out of sight while the app lock covers the app.
 */
export function GarminAllowPrompt() {
  const { t } = useTranslation();
  const lockCovered = useLockCovered();
  const browser = useGarminAllowPrompt((s) => s.browser);
  const settle = useGarminAllowPrompt((s) => s.settle);
  if (browser === null || settle === null) return null;
  return (
    <Portal>
      <Dialog visible={!lockCovered} dismissable={false}>
        <Dialog.Title>{t('remoteLink.garminAllowTitle', { name: browser })}</Dialog.Title>
        <Dialog.Content>
          <Text variant="bodyMedium">{t('remoteLink.garminAllowMessage')}</Text>
        </Dialog.Content>
        <Dialog.Actions>
          <Button
            variant="ghost"
            label={t('remoteLink.garminRefuse')}
            onPress={() => settle(false)}
          />
          <Button
            variant="ghost"
            label={t('remoteLink.garminAllow')}
            onPress={() => settle(true)}
          />
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}
