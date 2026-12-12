import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { settingsStyles } from '@/features/settings/components/settingsStyles';
import { useAthlete } from '@/shared/app/useAthlete';
import { AccountConnectionsSection, ProfileAccountSection } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function AccountScreenContent() {
  const { data: athleteRow } = useAthlete();
  const athlete = athleteRow ?? undefined;

  return (
    <ScreenSafeAreaView testID="account-screen">
      <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
        <ProfileAccountSection athlete={athlete} />
        <AccountConnectionsSection />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(AccountScreenContent, 'Account');
