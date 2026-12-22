import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { developerLinksOpen, LinkedDevices, settingsStyles } from '@/features/settings';
import { linkedDevicesInvite } from '@/shared/app/entryRoutes';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function LinkedDevicesScreenContent() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const inviteCode = linkedDevicesInvite(code, developerLinksOpen());

  return (
    <ScreenSafeAreaView testID="linked-devices-screen">
      <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
        <LinkedDevices inviteCode={inviteCode} />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(LinkedDevicesScreenContent, 'LinkedDevices');
