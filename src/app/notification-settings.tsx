import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { NotificationSection, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function NotificationSettingsScreenContent() {
  return (
    <ScreenSafeAreaView testID="notification-settings-screen">
      <SettingsScreen>
        <NotificationSection />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(NotificationSettingsScreenContent, 'NotificationSettings');
