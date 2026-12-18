import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { BackupRestore, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupRestoreScreenContent() {
  return (
    <ScreenSafeAreaView testID="backup-restore-screen">
      <SettingsScreen>
        <BackupRestore />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupRestoreScreenContent, 'BackupRestore');
