import React from 'react';

import { useAthlete } from '@/shared/app/useAthlete';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import {
  AccountConnectionsSection,
  DemoLeaveSection,
  LibraryActionsSection,
  ProfileAccountSection,
  settingsStyles,
  WellnessConnectorOrder,
} from '@/features/settings';

/** The account page: the profile, the connected sources, the wellness connector order and the library actions. */
export function AccountScreen() {
  const { data: athleteRow } = useAthlete();
  const athlete = athleteRow ?? undefined;

  return (
    <ScreenSafeAreaView testID="account-screen">
      <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
        <ProfileAccountSection athlete={athlete} />
        <AccountConnectionsSection />
        <WellnessConnectorOrder />
        <LibraryActionsSection />
        <DemoLeaveSection />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}
