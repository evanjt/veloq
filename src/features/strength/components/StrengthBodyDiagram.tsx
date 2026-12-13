import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import type { ExtendedBodyPart } from 'react-native-body-highlighter';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { Card, Shimmer, SkeletonGroup, PressTarget, Txt, textStyle } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { ChartSurface, partsSummary, partsTable, withPeriod } from '@/shared/charts';
import {
  bodyDiagram,
  chartStyles,
  colors,
  darkColors,
  iconSize,
  layout,
  spacing,
  stroke,
  typography,
  sizes,
} from '@/theme';
import type { MuscleVolume } from '@/types';

import { BodyPairWithLoupe } from './BodyPairWithLoupe';
import { BODY_INTRINSIC_H } from '../lib/bodyScale';
import { muscleName } from '../lib/muscleNames';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { formatWeightRounded } from '@/shared/format/weight';
import { FitText } from '@/shared/ui/FitText';
import { ChartCardSlotProvider, OfferedAction, useOfferedSlot } from '@/shared/ui/chartCardSlot';
import { Stack } from '@/shared/ui/Stack';

/** The largest scale the figures are drawn at, which sets the card's height. */
const BODY_MAX_SCALE = 0.6;

interface StrengthBodyDiagramProps {
  bodyData: ExtendedBodyPart[];
  /** The period's trained muscles, which the summary and the Show data table list. */
  volumes?: readonly MuscleVolume[];
  /** The period the volumes cover, named in the Show data sheet above the table. */
  periodLabel?: string | undefined;
  gender: 'male' | 'female';
  /** The most weighted sets each volume step covers, lightest first, as the engine reports them. */
  shadeCeilings: readonly number[];
  selectedVolume: MuscleVolume | null;
  tappableSlugs: Set<string>;
  onMuscleTap: (slug: string) => void;
  onMuscleScrub: (slug: string) => void;
  onClearSelection: () => void;
}

export const StrengthBodyDiagram = React.memo(function StrengthBodyDiagram({
  bodyData,
  volumes = NO_VOLUMES,
  periodLabel,
  gender,
  shadeCeilings,
  selectedVolume,
  tappableSlugs,
  onMuscleTap,
  onMuscleScrub,
  onClearSelection,
}: StrengthBodyDiagramProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const roles = bodyDiagram[isDark ? 'dark' : 'light'];
  const { slot, action } = useOfferedSlot();
  // The legend keys untrained first, then each step with the most sets it covers.
  const legend = useMemo(() => {
    return [
      { fill: roles.untrained, label: '0' },
      ...roles.steps.map((fill, i) => ({ fill, label: String(shadeCeilings[i] ?? 0) })),
    ];
  }, [roles, shadeCeilings]);
  const selectedName = selectedVolume ? muscleName(selectedVolume.slug, t) : '';
  const selectedSummary = selectedVolume
    ? `${t('strength.setsCount', { count: Math.round(selectedVolume.weightedSets * 10) / 10 })} · ${formatWeightRounded(selectedVolume.volumeKg, isMetric)}`
    : '';

  // What a screen reader hears and the Show data sheet lists: each trained muscle's weighted
  // sets, most first.
  const reading = useMemo(() => {
    const title = t('strength.muscleGroupVolume');
    const parts = [...volumes]
      .sort((a, b) => b.weightedSets - a.weightedSets)
      .map((volume) => ({
        label: muscleName(volume.slug, t),
        value: t('strength.setsCount', { count: Math.round(volume.weightedSets * 10) / 10 }),
      }));
    return {
      summary: partsSummary(title, parts, t),
      table: withPeriod(
        partsTable(title, t('charts.column.muscle'), t('charts.column.sets'), parts),
        periodLabel
      ),
    };
  }, [volumes, periodLabel, t]);

  return (
    <View testID="strength-body-diagram" style={styles.frame}>
      <Card variant="flat" padding="none">
        <ChartCardSlotProvider value={slot}>
          <View style={styles.body}>
            <Stack row gap="sm" align="baseline" justify="between">
              <Text style={[styles.bodyTitle, isDark && styles.bodyTitleDark]}>
                {t('strength.muscleGroupVolume')}
              </Text>
              <OfferedAction action={action} />
            </Stack>
            {selectedVolume ? (
              // press-area: a row that clears the selected muscle
              <PressTarget
                accessibilityRole="button"
                accessibilityLabel={`${t('strength.clearMuscle', { muscle: selectedName })}, ${selectedSummary}`}
                style={styles.subtitleRow}
                onPress={onClearSelection}
              >
                <View
                  style={[
                    styles.subtitleDot,
                    {
                      backgroundColor:
                        selectedVolume.primarySets > 0 ? roles.primary : roles.secondary,
                    },
                  ]}
                />
                <Txt role="caption" tone="secondary">
                  {selectedName}
                </Txt>
                <FitText
                  testID="strength-selected-summary"
                  style={textStyle('caption', 'secondary', isDark)}
                >
                  {`· ${selectedSummary}`}
                </FitText>
                <Icon
                  name="close"
                  size={iconSize.sm}
                  color={isDark ? darkColors.textSecondary : colors.textSecondary}
                />
              </PressTarget>
            ) : (
              <Txt role="caption" tone="secondary" style={styles.bodyHint}>
                {t('strength.weightedSetsTapMuscle')}
              </Txt>
            )}

            <BodyPairWithLoupe
              data={bodyData}
              selectedSlug={selectedVolume?.slug ?? null}
              gender={gender}
              maxScale={BODY_MAX_SCALE}
              colors={roles.steps}
              onMuscleTap={onMuscleTap}
              onMuscleScrub={onMuscleScrub}
              tappableSlugs={tappableSlugs}
              accessibilityLabel={t('strength.muscleGroupVolume')}
              accessibilityValueText={
                selectedVolume ? `${selectedName}, ${selectedSummary}` : undefined
              }
            />

            {/* Stepped legend. The figures are their own adjustable control, so the
              chart's reading sits on the scale that keys them rather than around them. */}
            <ChartSurface
              summary={reading.summary}
              table={reading.table}
              style={styles.scaleSurface}
              testID="strength-body-plot"
            >
              <View style={styles.scaleBarContainer}>
                <Text
                  style={[
                    chartStyles.chartLabel,
                    isDark && chartStyles.chartLabelDark,
                    styles.scaleLabel,
                  ]}
                >
                  {t('strength.relativeVolume')}
                </Text>
                <View style={styles.legendRow}>
                  {legend.map((step, i) => (
                    <View key={i} style={styles.legendStep}>
                      <View
                        testID={`strength-legend-step-${i}`}
                        style={[
                          styles.legendSwatch,
                          i === 0 && { borderColor: roles.untrainedStroke },
                          i === 0 && styles.legendSwatchUntrained,
                          { backgroundColor: step.fill },
                        ]}
                      />
                      <Text
                        testID={`strength-legend-label-${i}`}
                        style={[
                          chartStyles.chartLabel,
                          isDark && chartStyles.chartLabelDark,
                          styles.legendFigure,
                        ]}
                      >
                        {step.label}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            </ChartSurface>
          </View>
        </ChartCardSlotProvider>
      </Card>
    </View>
  );
});

const NO_VOLUMES: readonly MuscleVolume[] = [];

/** The body diagram card while the period's first read is pending, laid out as the card it becomes. */
export function StrengthBodyDiagramSkeleton() {
  return (
    <SkeletonGroup testID="strength-body-skeleton" style={styles.frame}>
      <Card variant="flat" padding="none">
        <View style={styles.body}>
          <View style={styles.bodyHeader}>
            <Shimmer
              width="50%"
              height={typography.body.lineHeight}
              borderRadius={layout.borderRadiusXs}
            />
            <Shimmer
              width="35%"
              height={typography.caption.lineHeight}
              borderRadius={layout.borderRadiusXs}
            />
          </View>
          <Shimmer
            width="100%"
            height={BODY_INTRINSIC_H * BODY_MAX_SCALE}
            borderRadius={layout.borderRadius}
            style={styles.figuresPlaceholder}
          />
          <View style={styles.scaleBarContainer}>
            <Shimmer height={styles.scaleBar.height} borderRadius={layout.borderRadiusFull} />
          </View>
        </View>
      </Card>
    </SkeletonGroup>
  );
}

const styles = StyleSheet.create({
  frame: {
    marginBottom: spacing.sm,
  },
  body: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
  },
  bodyHeader: {
    alignItems: 'flex-start',
  },
  figuresPlaceholder: {
    marginTop: typography.caption.lineHeight + spacing.xs,
  },
  bodyTitle: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    textAlign: 'left',
  },
  bodyTitleDark: {
    color: darkColors.textPrimary,
  },
  bodyHint: {
    textAlign: 'left',
    marginBottom: spacing.xs,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.xs,
    minHeight: layout.minTapTarget,
  },
  subtitleDot: {
    width: sizes.dot,
    height: sizes.dot,
    borderRadius: layout.borderRadiusFull,
  },
  scaleSurface: {
    flex: 0,
  },
  scaleBarContainer: {
    paddingHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  scaleLabel: {
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  scaleBar: {
    height: 8,
    borderRadius: layout.borderRadiusFull,
    overflow: 'hidden',
  },
  legendRow: {
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  legendStep: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.xxs,
  },
  // A scale figure is a figure, so it draws at the metric role and not below the title over it.
  legendFigure: {
    fontSize: typography.metricValue.fontSize,
    lineHeight: typography.metricValue.lineHeight,
    fontWeight: typography.metricValue.fontWeight,
  },
  legendSwatch: {
    alignSelf: 'stretch',
    height: 8,
    borderRadius: layout.borderRadiusXs,
  },
  legendSwatchUntrained: {
    borderWidth: stroke.one,
  },
});
