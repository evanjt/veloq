import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { BackgroundJobsActivityBar } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackgroundJobsScreenContent() {
  return (
    <ScreenSafeAreaView testID="background-jobs-screen">
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <BackgroundJobsActivityBar />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackgroundJobsScreenContent, 'BackgroundJobs');
