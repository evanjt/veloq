import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { NotificationFasterPage, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function NotificationFasterScreenContent() {
  return (
    <ScreenSafeAreaView testID="notification-faster-screen">
      <SettingsScreen>
        <NotificationFasterPage />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(NotificationFasterScreenContent, 'NotificationFaster');
