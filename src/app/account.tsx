import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { useAthlete } from '@/shared/app/useAthlete';
import { spacing } from '@/theme';
import { AccountConnectionsSection, ProfileAccountSection } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function AccountScreenContent() {
  const { data: athleteRow } = useAthlete();
  const athlete = athleteRow ?? undefined;

  return (
    <ScreenSafeAreaView testID="account-screen">
      <ScreenScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <ProfileAccountSection athlete={athlete} />
        <AccountConnectionsSection />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(AccountScreenContent, 'Account');
