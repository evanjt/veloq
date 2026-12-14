import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme, useMetricSystem } from '@/shared/app';
import { formatSignedPercentage } from '@/shared/format';
import { trendVerdict, verdictRung } from '@/shared/format/trend';
import { colors, colourTokens, darkColors, spacing, layout, stroke } from '@/theme';
import type { ExerciseSummary, MuscleVolume, StrengthProgression } from '@/types';

import { muscleName as nameOf } from '../lib/muscleNames';
import { formatSetCount } from '../lib/formatting';
import { formatWeightRounded as formatWeight } from '@/shared/format/weight';
import { Badge, verdictTone } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { StatTile } from '@/shared/ui/StatTile';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';

interface StrengthProgressionCardProps {
  selectedVolume: MuscleVolume;
  /**
   * The muscle's trailing four weeks, or null when none of them reached it.
   * The period totals are drawn either way: the period can reach further back
   * than four weeks.
   */
  progression: StrengthProgression | null;
  maxProgressWeightedSets: number;
  exerciseSummary?: { exercises: ExerciseSummary[] } | null;
  /** Period label for the right-side stats (e.g. "4 weeks", "7 days"). */
  periodLabel?: string;
  /** Optional children rendered inside the same card after the meta row
   *  (e.g. an embedded exercise list). */
  children?: React.ReactNode;
}

const MINI_BAR_HEIGHT = 26;
const MINI_BAR_WIDTH = 6;

export const StrengthProgressionCard = React.memo(function StrengthProgressionCard({
  selectedVolume,
  progression,
  maxProgressWeightedSets,
  exerciseSummary,
  periodLabel,
  children,
}: StrengthProgressionCardProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const tokens = colourTokens[isDark ? 'dark' : 'light'];

  const muscleName = nameOf(selectedVolume.slug, t);

  return (
    <View testID="strength-progression-card" style={styles.progressFrame}>
      <Card variant="flat">
        <Stack row gap="sm">
          <View style={styles.titleColumn}>
            <Txt role="bodyBold">
              {progression ? t('strength.progression', { muscle: muscleName }) : muscleName}
            </Txt>
            {progression ? (
              <Txt role="caption" tone="secondary" style={styles.progressSubtitle}>
                {t('strength.last4Weeks')}
              </Txt>
            ) : null}
          </View>

          {/* Inline mini bar chart: always represents the trailing 4 weeks
            regardless of the period selector above. */}
          {progression ? (
            <View style={styles.miniBars}>
              {progression.points.map((point, index) => {
                const isCurrent = index === progression.points.length - 1;
                return (
                  <View
                    key={point.startTs}
                    style={[
                      styles.miniBar,
                      {
                        height: Math.max(
                          3,
                          (point.weightedSets / maxProgressWeightedSets) * MINI_BAR_HEIGHT
                        ),
                        backgroundColor: isCurrent ? tokens['chart-series'] : tokens['chart-muted'],
                      },
                    ]}
                  />
                );
              })}
            </View>
          ) : null}

          {progression?.changePct != null && (
            <Badge
              tone={verdictTone(verdictRung(trendVerdict('weekSets', progression.trend)))}
              text={formatSignedPercentage(Math.round(progression.changePct))}
              isDark={isDark}
            />
          )}
        </Stack>

        {/* Period-driven stats row. The bars above are always 4 weeks; this row
          changes with the period selector (7d / 4w / 3m / 6m). */}
        <View style={styles.statsRow}>
          <StatTile
            layout="inline"
            label={t('strength.sets')}
            value={formatSetCount(selectedVolume.weightedSets)}
          />
          {selectedVolume.totalReps > 0 && (
            <StatTile layout="inline" label={t('strength.reps')} value={selectedVolume.totalReps} />
          )}
          {selectedVolume.volumeKg > 0 && (
            <StatTile
              layout="inline"
              label={t('strength.totalVolume')}
              value={formatWeight(selectedVolume.volumeKg, isMetric)}
            />
          )}
          {exerciseSummary && exerciseSummary.exercises.length > 0 ? (
            <StatTile
              layout="inline"
              label={
                exerciseSummary.exercises.length === 1
                  ? t('strength.exercise')
                  : t('strength.exercises')
              }
              value={exerciseSummary.exercises.length}
            />
          ) : null}
          {periodLabel ? (
            <Txt role="caption" tone="secondary" style={styles.periodHint}>
              {`(${periodLabel})`}
            </Txt>
          ) : null}
        </View>

        {progression ? (
          <View style={styles.metaRow}>
            <Card variant="tinted" padding="sm" style={styles.metaBox}>
              <StatTile
                align="center"
                label={t('strength.recentAvg')}
                value={formatSetCount(progression.recentAverage)}
              />
            </Card>
            <Card variant="tinted" padding="sm" style={styles.metaBox}>
              <StatTile
                align="center"
                label={t('strength.earlierAvg')}
                value={formatSetCount(progression.baselineAverage)}
              />
            </Card>
            <Card variant="tinted" padding="sm" style={styles.metaBox}>
              <StatTile
                align="center"
                label={t('strength.peakWeek')}
                value={formatSetCount(progression.peakWeightedSets)}
              />
            </Card>
          </View>
        ) : null}

        {children ? (
          <View style={[styles.childrenSlot, isDark && styles.childrenSlotDark]}>{children}</View>
        ) : null}
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  progressFrame: {
    marginBottom: spacing.sm,
  },
  titleColumn: {
    flex: 1,
  },
  progressSubtitle: {
    marginTop: spacing.xxs,
  },
  miniBars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: MINI_BAR_HEIGHT,
    gap: spacing.xs,
  },
  miniBar: {
    width: MINI_BAR_WIDTH,
    borderRadius: layout.borderRadiusXs,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: spacing.md,
    marginTop: spacing.md,
  },
  periodHint: {
    marginLeft: 'auto',
  },
  metaRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  metaBox: {
    flex: 1,
    alignItems: 'center',
  },
  childrenSlot: {
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
  },
  childrenSlotDark: {
    borderTopColor: darkColors.border,
  },
});
