import React from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { layoutBlockLabels } from '@/shared/app/layoutBlockLabels';
import { ScreenSafeAreaView } from '@/shared/ui';
import { InsightCategoryPage, SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function InsightsCategoryScreenContent() {
  const { t } = useTranslation();
  const { category } = useLocalSearchParams<{ category: string }>();
  return (
    <ScreenSafeAreaView testID="insights-category-screen">
      <Stack.Screen options={{ title: layoutBlockLabels('insights', t)[category ?? ''] ?? '' }} />
      <SettingsScreen>
        <InsightCategoryPage category={category ?? ''} />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(InsightsCategoryScreenContent, 'InsightsCategory');
