import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { SummaryCardSection, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function SummaryCardSettingsScreenContent() {
  return (
    <ScreenSafeAreaView testID="summary-card-settings-screen">
      <SettingsScreen>
        <SummaryCardSection />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(SummaryCardSettingsScreenContent, 'SummaryCardSettings');
