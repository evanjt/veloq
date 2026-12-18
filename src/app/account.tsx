import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { useAthlete } from '@/shared/app/useAthlete';
import {
  AccountConnectionsSection,
  DemoLeaveSection,
  LibraryActionsSection,
  ProfileAccountSection,
  settingsStyles,
  WellnessConnectorOrder,
} from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function AccountScreenContent() {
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

export default withScreenBoundary(AccountScreenContent, 'Account');
