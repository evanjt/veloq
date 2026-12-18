import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { BackupExport, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupExportScreenContent() {
  return (
    <ScreenSafeAreaView testID="backup-export-screen">
      <SettingsScreen>
        <BackupExport />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupExportScreenContent, 'BackupExport');
