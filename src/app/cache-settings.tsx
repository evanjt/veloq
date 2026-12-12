import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { DataCacheSection, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function CacheSettingsScreenContent() {
  return (
    <ScreenSafeAreaView testID="cache-settings-screen">
      <SettingsScreen>
        <DataCacheSection />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(CacheSettingsScreenContent, 'CacheSettings');
