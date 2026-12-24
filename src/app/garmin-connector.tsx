import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { goBack } from '@/shared/app/navigation';
import { spacing } from '@/theme';
import { FfiSourceKind } from 'veloqrs';
import { GarminAccountOnly, GarminConnector, SourceDetail } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function GarminConnectorScreenContent() {
  return (
    <GarminAccountOnly fallback={<LeaveConnector />}>
      <ScreenSafeAreaView>
        <ScreenScrollView
          contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
        >
          <SourceDetail kind={FfiSourceKind.Garmin}>
            <GarminConnector />
          </SourceDetail>
        </ScreenScrollView>
      </ScreenSafeAreaView>
    </GarminAccountOnly>
  );
}

/** A link that reaches the connector with no Garmin account to show leaves at once, headerless. */
function LeaveConnector() {
  useEffect(() => {
    goBack();
  }, []);
  return <Stack.Screen options={{ headerShown: false }} />;
}

export default withScreenBoundary(GarminConnectorScreenContent, 'GarminConnector');
