import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { MapsSection, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function MapSettingsScreenContent() {
  return (
    <ScreenSafeAreaView>
      <SettingsScreen>
        <MapsSection />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(MapSettingsScreenContent, 'MapSettings');
