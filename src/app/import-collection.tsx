import React from 'react';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { spacing } from '@/theme';
import { ImportCollection } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function ImportCollectionScreenContent() {
  const { isDark } = useTheme();

  return (
    <ScreenSafeAreaView testID="import-collection-screen">
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <ImportCollection isDark={isDark} />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(ImportCollectionScreenContent, 'ImportCollection');
