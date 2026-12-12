import React, { useEffect } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { settingsStyles } from '@/features/settings/components/settingsStyles';
import { goBack } from '@/shared/app/navigation';
import { ExperimentalOnly, LinkedDevices } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function LinkedDevicesScreenContent() {
  const { code } = useLocalSearchParams<{ code?: string }>();

  return (
    <ExperimentalOnly feature="remoteLink" fallback={<LeaveLinkedDevices />}>
      <ScreenSafeAreaView testID="linked-devices-screen">
        <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
          <LinkedDevices inviteCode={typeof code === 'string' ? code : undefined} />
        </ScreenScrollView>
      </ScreenSafeAreaView>
    </ExperimentalOnly>
  );
}

/** A link that reaches the screen while its switch is off leaves at once, headerless. */
function LeaveLinkedDevices() {
  useEffect(() => {
    goBack();
  }, []);
  return <Stack.Screen options={{ headerShown: false }} />;
}

export default withScreenBoundary(LinkedDevicesScreenContent, 'LinkedDevices');
