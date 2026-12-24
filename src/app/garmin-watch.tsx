import React from 'react';
import { ScreenRefreshControl, ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { GarminWatchPage, refreshWatchPage, settingsStyles } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function GarminWatchScreenContent() {
  return (
    <ScreenSafeAreaView testID="garmin-watch-screen">
      <ScreenScrollView
        contentContainerStyle={settingsStyles.scrollContent}
        refreshControl={<ScreenRefreshControl refreshing={false} onRefresh={refreshWatchPage} />}
      >
        <GarminWatchPage />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(GarminWatchScreenContent, 'GarminWatch');
