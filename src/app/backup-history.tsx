import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ScreenSafeAreaView } from '@/shared/ui';
import { BackupHistoryScreen, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackupHistoryRouteContent() {
  const { carrier } = useLocalSearchParams<{ carrier?: string }>();
  return (
    <ScreenSafeAreaView testID="backup-history-screen">
      <SettingsScreen>
        <BackupHistoryScreen carrier={carrier} />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackupHistoryRouteContent, 'BackupHistory');
