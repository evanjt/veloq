import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { goBack } from '@/shared/app/navigation';
import { spacing } from '@/theme';
import { ExperimentalOnly, GarminConnector } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function GarminConnectorScreenContent() {
  return (
    <ExperimentalOnly feature="garminUpdate" fallback={<LeaveConnector />}>
      <ScreenSafeAreaView>
        <ScreenScrollView
          contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
        >
          <GarminConnector />
        </ScreenScrollView>
      </ScreenSafeAreaView>
    </ExperimentalOnly>
  );
}

/** A link that reaches the connector while Garmin's switch is off leaves at once, headerless. */
function LeaveConnector() {
  useEffect(() => {
    goBack();
  }, []);
  return <Stack.Screen options={{ headerShown: false }} />;
}

export default withScreenBoundary(GarminConnectorScreenContent, 'GarminConnector');
