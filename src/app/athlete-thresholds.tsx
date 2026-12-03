import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { AthleteThresholds } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function AthleteThresholdsScreenContent() {
  return (
    <ScreenSafeAreaView testID="athlete-thresholds-screen">
      <ScreenScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <AthleteThresholds />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(AthleteThresholdsScreenContent, 'AthleteThresholds');
