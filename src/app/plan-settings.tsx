import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { PlanSettingsPage, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function PlanSettingsScreenContent() {
  return (
    <ScreenSafeAreaView testID="plan-settings-screen">
      <SettingsScreen>
        <PlanSettingsPage />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(PlanSettingsScreenContent, 'PlanSettings');
