import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ScreenSafeAreaView } from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { ImportCollection } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function ImportCollectionScreenContent() {
  const { isDark } = useTheme();
  const { runId, pick } = useLocalSearchParams<{ runId?: string; pick?: string }>();
  const opened = runId === undefined ? undefined : Number(runId);

  return (
    <ScreenSafeAreaView testID="import-collection-screen">
      <ImportCollection
        isDark={isDark}
        pickOnOpen={pick === '1'}
        runId={opened !== undefined && Number.isFinite(opened) ? opened : undefined}
      />
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(ImportCollectionScreenContent, 'ImportCollection');
