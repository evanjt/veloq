import React from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SourceDetail } from '@/features/settings';
import { sourceKindOf } from '@/shared/app/source/sourceKindKey';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { spacing } from '@/theme';

function SourceScreenContent() {
  const { t } = useTranslation();
  const { kind: word } = useLocalSearchParams<{ kind: string }>();
  const kind = sourceKindOf(word);

  return (
    <ScreenSafeAreaView testID="source-screen">
      {kind === undefined ? null : <Stack.Screen options={{ title: t(SOURCE_NAME_KEY[kind]) }} />}
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        {kind === undefined ? null : <SourceDetail kind={kind} />}
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(SourceScreenContent, 'Source');
