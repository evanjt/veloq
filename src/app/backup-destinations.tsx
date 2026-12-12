import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { BackupDestinations } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupDestinationsScreenContent() {
  return (
    <ScreenSafeAreaView testID="backup-destinations-screen">
      <ScreenScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <BackupDestinations />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupDestinationsScreenContent, 'BackupDestinations');
