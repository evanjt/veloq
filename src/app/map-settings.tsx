import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { MapsSection } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function MapSettingsScreenContent() {
  return (
    <ScreenSafeAreaView>
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <MapsSection />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(MapSettingsScreenContent, 'MapSettings');
