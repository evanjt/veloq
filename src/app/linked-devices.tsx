import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { LinkedDevices, settingsStyles } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function LinkedDevicesScreenContent() {
  const { code } = useLocalSearchParams<{ code?: string }>();

  return (
    <ScreenSafeAreaView testID="linked-devices-screen">
      <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
        <LinkedDevices inviteCode={typeof code === 'string' ? code : undefined} />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(LinkedDevicesScreenContent, 'LinkedDevices');
