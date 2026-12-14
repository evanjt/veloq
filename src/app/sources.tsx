import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { SourcesList, WellnessConnectorOrder } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function SourcesScreenContent() {
  return (
    <ScreenSafeAreaView>
      <ScreenScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <SourcesList />
        <WellnessConnectorOrder />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(SourcesScreenContent, 'Sources');
