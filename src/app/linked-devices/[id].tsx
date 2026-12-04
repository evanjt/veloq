import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { LinkedDeviceScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function LinkedDeviceRouteContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ScreenSafeAreaView testID="linked-device-screen">
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <LinkedDeviceScreen id={String(id)} />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(LinkedDeviceRouteContent, 'LinkedDevice');
