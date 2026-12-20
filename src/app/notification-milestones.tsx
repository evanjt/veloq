import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { NotificationMilestonesPage, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function NotificationMilestonesScreenContent() {
  return (
    <ScreenSafeAreaView testID="notification-milestones-screen">
      <SettingsScreen>
        <NotificationMilestonesPage />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(NotificationMilestonesScreenContent, 'NotificationMilestones');
