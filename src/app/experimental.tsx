import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { spacing } from '@/theme';
import { ExperimentalFeatures } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function ExperimentalScreenContent() {
  return (
    <ScreenSafeAreaView>
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <ExperimentalFeatures />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(ExperimentalScreenContent, 'Experimental');
