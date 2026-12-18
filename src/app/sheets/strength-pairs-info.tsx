import React from 'react';
import { useLocalSearchParams } from 'expo-router';

import { StrengthPairsInfoSheet } from '@/features/strength';
import { useTheme } from '@/shared/app';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { goBack } from '@/shared/app/navigation';

/**
 * What the strength balance pairs are and when one is flagged. It takes no input and returns
 * nothing; the engine's minimum for a judged pair arrives as a route parameter from the balance card.
 */

function StrengthPairsInfoSheetContent() {
  const { isDark } = useTheme();
  const { minSignal } = useLocalSearchParams<{ minSignal?: string }>();
  const parsed = minSignal === undefined ? NaN : Number(minSignal);
  return (
    <StrengthPairsInfoSheet
      isDark={isDark}
      onClose={() => goBack()}
      minBalanceWeightedSets={Number.isFinite(parsed) ? parsed : null}
    />
  );
}

export default withScreenBoundary(StrengthPairsInfoSheetContent, 'Strength Pairs Info');
