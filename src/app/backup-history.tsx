import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { BackupHistoryScreen, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupHistoryRouteContent() {
  return (
    <ScreenSafeAreaView testID="backup-history-screen">
      <SettingsScreen>
        <BackupHistoryScreen />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupHistoryRouteContent, 'BackupHistory');
