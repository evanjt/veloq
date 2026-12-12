import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { BackupExport } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupExportScreenContent() {
  return (
    <ScreenSafeAreaView testID="backup-export-screen">
      <ScreenScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <BackupExport />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupExportScreenContent, 'BackupExport');
