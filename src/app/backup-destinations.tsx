import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { BackupDestinations, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupDestinationsScreenContent() {
  return (
    <ScreenSafeAreaView testID="backup-destinations-screen">
      <SettingsScreen>
        <BackupDestinations />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupDestinationsScreenContent, 'BackupDestinations');
