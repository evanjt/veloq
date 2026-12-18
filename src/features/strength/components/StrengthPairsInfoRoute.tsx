import React from 'react';
import { useLocalSearchParams } from 'expo-router';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';

import { StrengthPairsInfoSheet } from './StrengthPairsInfoSheet';

/** The pairs info sheet with its close action and the engine's pair minimum, read from the `minSignal` route parameter, in the pairs info sheet route. */
export function StrengthPairsInfoRoute() {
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
