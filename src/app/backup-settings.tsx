import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { BackupSummary, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupSettingsScreenContent() {
  return (
    <ScreenSafeAreaView testID="backup-settings-screen">
      <SettingsScreen>
        <BackupSummary />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupSettingsScreenContent, 'BackupSettings');
