import React from 'react';
import { StyleSheet, View } from 'react-native';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { colors, darkColors, spacing } from '@/theme';
import {
  BackgroundJobsActivityBar,
  CutoverStatus,
  ElevationBackfillStatus,
  GarminPullRow,
  settingsStyles,
  StreamBackfillRow,
  StreamHistoryRow,
} from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackgroundJobsScreenContent() {
  const { isDark } = useTheme();

  return (
    <ScreenSafeAreaView
      testID="background-jobs-screen"
      style={[styles.container, isDark && styles.containerDark]}
    >
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <BackgroundJobsActivityBar />

        {/* Every pipeline's status lives here, not beside the setting that starts it. */}
        <View style={[settingsStyles.sectionCard, isDark && settingsStyles.sectionCardDark]}>
          <CutoverStatus />
          <ElevationBackfillStatus />
          <StreamHistoryRow isDark={isDark} />
          <StreamBackfillRow isDark={isDark} />
          <GarminPullRow isDark={isDark} />
        </View>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surfacePage,
  },
  containerDark: {
    backgroundColor: darkColors.surfacePage,
  },
});

export default withScreenBoundary(BackgroundJobsScreenContent, 'BackgroundJobs');
