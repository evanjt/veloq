import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { BackupRestore } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupRestoreScreenContent() {
  return (
    <ScreenSafeAreaView testID="backup-restore-screen">
      <ScreenScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <BackupRestore />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupRestoreScreenContent, 'BackupRestore');
