/**
 * The line under the scatter chart: the direction's arrow and word, and the record mark when the
 * engine judges the direction's best a record. The count, the average, the best and whether that
 * best is estimated are the card's Peek and `DirectionLines`, stated once there.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { directionColour } from '@/features/routes/lib/directionColour';
import { DirectionArrow, directionWord } from './DirectionCue';
import { iconSize, spacing } from '@/theme';
import { GoldTrophy, Stack, Txt } from '@/shared/ui';

interface StatsRowProps {
  direction: 'forward' | 'reverse';
  /** True when the direction's best is its record, as the engine judges it. */
  bestIsRecord: boolean;
  /** `bestIsRecord`, and the record's outing started no more than the recent record window before now. */
  bestIsRecentRecord?: boolean | undefined;
  pointCount: number;
  isDark: boolean;
}

export function StatsRow({
  direction,
  bestIsRecord,
  bestIsRecentRecord,
  pointCount,
  isDark,
}: StatsRowProps) {
  const { t } = useTranslation();
  if (pointCount === 0) return null;
  const color = directionColour(direction, isDark);

  return (
    <View testID={`stats-row-${direction}`}>
      <View style={styles.statsRow}>
        <Stack row gap="xs">
          <DirectionArrow direction={direction} color={color} />
          <Txt role="captionBold">{directionWord(t, direction)}</Txt>
        </Stack>
        {/* The mark sits beside the word it qualifies: with the best gone, a trophy at the far edge reads as nothing's. */}
        {bestIsRecord ? (
          <GoldTrophy
            testID={`stats-row-trophy-${direction}`}
            size={iconSize.xs}
            shine={bestIsRecentRecord === true}
            label={t(bestIsRecentRecord ? 'a11y.newPersonalRecord' : 'sections.legendPr')}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.smPlus,
    paddingVertical: spacing.sm,
  },
});
