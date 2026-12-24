import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { ThresholdChanges, settingsStyles } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function ThresholdChangesScreenContent() {
  return (
    <ScreenSafeAreaView testID="threshold-changes-screen">
      <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
        <ThresholdChanges />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(ThresholdChangesScreenContent, 'ThresholdChanges');
