import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { WatchImportPage, settingsStyles } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function WatchImportScreenContent() {
  return (
    <ScreenSafeAreaView testID="watch-import-screen">
      <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
        <WatchImportPage />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(WatchImportScreenContent, 'WatchImport');
