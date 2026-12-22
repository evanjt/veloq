import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { AppLockSection, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function AppLockSettingsScreenContent() {
  return (
    <ScreenSafeAreaView testID="app-lock-settings-screen">
      <SettingsScreen>
        <AppLockSection />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(AppLockSettingsScreenContent, 'AppLockSettings');
