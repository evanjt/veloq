import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { NotificationRecordsPage, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function NotificationRecordsScreenContent() {
  return (
    <ScreenSafeAreaView testID="notification-records-screen">
      <SettingsScreen>
        <NotificationRecordsPage />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(NotificationRecordsScreenContent, 'NotificationRecords');
