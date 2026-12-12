import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { settingsStyles } from '@/features/settings/components/settingsStyles';
import { AthleteThresholds } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function AthleteThresholdsScreenContent() {
  return (
    <ScreenSafeAreaView testID="athlete-thresholds-screen">
      <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
        <AthleteThresholds />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(AthleteThresholdsScreenContent, 'AthleteThresholds');
