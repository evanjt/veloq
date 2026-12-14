import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { spacing } from '@/theme';
import {
  BackgroundJobsActivityBar,
  CutoverStatus,
  ElevationBackfillStatus,
  GarminPullRow,
  StreamBackfillRow,
  SettingsCard,
} from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackgroundJobsScreenContent() {
  const { isDark } = useTheme();

  return (
    <ScreenSafeAreaView testID="background-jobs-screen">
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <BackgroundJobsActivityBar />

        {/* Every pipeline's status lives here, not beside the setting that starts it. */}
        <SettingsCard>
          <CutoverStatus />
          <ElevationBackfillStatus />
          <StreamBackfillRow isDark={isDark} />
          <GarminPullRow isDark={isDark} />
        </SettingsCard>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(BackgroundJobsScreenContent, 'BackgroundJobs');
