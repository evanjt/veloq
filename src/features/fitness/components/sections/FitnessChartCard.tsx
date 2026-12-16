import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';

import { useTheme } from '@/shared/app';
import { useSource } from '@/shared/app/source/useSource';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import type { TimeRange } from '@/shared/app/timeRange';
import {
  chartHeight,
  spacing,
  opacity,
  stroke,
  typography,
  themedStyles,
  type Palette,
} from '@/theme';
import { ChartCard } from '@/shared/ui/ChartCard';
import { InfoButton } from '@/shared/ui/InfoButton';
import { useChartColors } from '@/shared/charts';
import { ErrorState } from '@/shared/ui/ErrorState';
import { HeldRender } from '@/shared/ui/HeldRender';
import type { DayLoad, RangeCoverage } from 'veloqrs';
import type { DayActivity } from '@/features/activity/light';
import type { WellnessData } from '@/types';
import { FitnessChart, FormZoneChart, ActivityDotsChart } from '..';
import type { EftpChange } from '../../lib/eftpChanges';
import { fitnessExplanation } from '../../lib/fitnessExplanation';

interface FitnessChartCardProps {
  wellness: WellnessData[];
  /** The range the charts draw, named in the Show data sheet. */
  timeRange: TimeRange;
  /** Whether wellness was downloaded for the range drawn. */
  wellnessCoverage: RangeCoverage;
  /** Every activity of the longest span, oldest first. */
  loadDots: DayActivity[];
  /** The imported rides the server does not serve whose load, worked out on this phone, fitness holds. */
  countedImports?: number;
  /** The rides of the screen's window that Veloq scored. */
  veloqScoredRides?: number;
  servedRides?: number;
  /** The imported rides no figures cover, left out of fitness and the curves. */
  uncountedImports?: number;
  /** The figures switch is off in a library with no intervals.icu figures, which empties the plot. */
  figuresWithheld?: boolean;
  dailyLoads: DayLoad[];
  /** The activities that moved the accepted eFTP, marked on the fitness plot. */
  eftpChanges: EftpChange[];
  selectedDate: string | null;
  sharedSelectedIdx: SharedValue<number>;
  onDateSelect: (date: string | null) => void;
  onInteractionChange: (isInteracting: boolean) => void;
  /** What the wellness read threw, shown with a Retry in place of the charts. */
  readError?: unknown;
  onRetry?: () => void;
  /** The wellness drawn is the previous range's, kept on screen while the new range is read. */
  held?: boolean;
  /** The fitness and fatigue days in effect today, null when the read gave none. */
  fitnessDays?: number | null;
  fatigueDays?: number | null;
}

export const FitnessChartCard = React.memo(function FitnessChartCard({
  wellness,
  wellnessCoverage,
  loadDots,
  countedImports = 0,
  uncountedImports = 0,
  veloqScoredRides = 0,
  servedRides = 0,
  figuresWithheld = false,
  dailyLoads,
  eftpChanges,
  selectedDate,
  sharedSelectedIdx,
  onDateSelect,
  onInteractionChange,
  readError,
  onRetry,
  held = false,
  fitnessDays = null,
  fatigueDays = null,
  timeRange,
}: FitnessChartCardProps) {
  const { t } = useTranslation();
  const periodLabel = t(PERIOD_LABEL_KEYS.short[timeRange]);
  const { isDark } = useTheme();
  const source = useSource();
  const chartColors = useChartColors();
  const about = (
    <InfoButton
      testID="fitness-about-button"
      title={t('fitnessScreen.understandingMetrics')}
      explanation={fitnessExplanation(t, {
        fitnessDays,
        fatigueDays,
        veloqScoredRides,
        servedRides,
        links: source?.links ?? null,
        colors: chartColors,
      })}
    />
  );
  const provenanceStyle = themedStyles(makeProvenanceStyle, isDark).provenance;
  const importsLine = [
    countedImports > 0 ? t('fitnessScreen.importsCounted', { count: countedImports }) : null,
    uncountedImports > 0 ? t('fitnessScreen.importsNotCounted', { count: uncountedImports }) : null,
  ]
    .filter((clause) => clause != null)
    .join(' ');

  if (readError != null && onRetry) {
    return (
      <View style={styles.chartFrame}>
        <ChartCard
          blockId="fitness-chart"
          title={t('fitnessScreen.fitnessAndFatigue')}
          accessory={about}
        >
          <ErrorState
            variant="inline"
            error={readError}
            onRetry={onRetry}
            testID="fitness-chart-failed"
          />
        </ChartCard>
      </View>
    );
  }

  return (
    <View style={styles.chartFrame}>
      <ChartCard
        blockId="fitness-chart"
        title={t('fitnessScreen.fitnessAndFatigue')}
        accessory={about}
      >
        {veloqScoredRides > 0 ? (
          <Text testID="fitness-provenance" style={provenanceStyle}>
            {t('fitnessScreen.provenanceVeloq')}
          </Text>
        ) : null}
        {importsLine ? (
          <Text testID="fitness-imports" style={provenanceStyle}>
            {importsLine}
          </Text>
        ) : null}
        <FitnessChart
          data={wellness}
          coverage={wellnessCoverage}
          figuresWithheld={figuresWithheld}
          markers={eftpChanges}
          plotHeight={chartHeight.trend}
          selectedDate={selectedDate}
          sharedSelectedIdx={sharedSelectedIdx}
          onDateSelect={onDateSelect}
          onInteractionChange={onInteractionChange}
          held={held}
          periodLabel={periodLabel}
        />

        <View
          testID="fitness-activity-dots"
          style={[styles.dotsSection, isDark && styles.dotsSectionDark]}
        >
          <HeldRender held={held}>
            <ActivityDotsChart
              data={wellness}
              activities={loadDots}
              dailyLoads={dailyLoads}
              height={chartHeight.strip}
              selectedDate={selectedDate}
              sharedSelectedIdx={sharedSelectedIdx}
              onDateSelect={onDateSelect}
              onInteractionChange={onInteractionChange}
              periodLabel={periodLabel}
            />
          </HeldRender>
        </View>

        <View
          testID="fitness-form-zone-chart"
          style={[styles.formSection, isDark && styles.formSectionDark]}
        >
          <FormZoneChart
            data={wellness}
            height={chartHeight.glance}
            selectedDate={selectedDate}
            sharedSelectedIdx={sharedSelectedIdx}
            onDateSelect={onDateSelect}
            onInteractionChange={onInteractionChange}
            held={held}
            periodLabel={periodLabel}
          />
        </View>
      </ChartCard>
    </View>
  );
});

const styles = StyleSheet.create({
  chartFrame: {
    marginBottom: spacing.md,
  },
  dotsSection: {
    marginTop: spacing.xs,
    paddingTop: spacing.xs,
    borderTopWidth: stroke.hairline,
    borderTopColor: opacity.overlay.medium,
  },
  dotsSectionDark: {
    borderTopColor: opacity.overlayDark.medium,
  },
  formSection: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: stroke.hairline,
    borderTopColor: opacity.overlay.medium,
  },
  formSectionDark: {
    borderTopColor: opacity.overlayDark.medium,
  },
});

const makeProvenanceStyle = (palette: Palette) =>
  StyleSheet.create({
    provenance: {
      ...typography.caption,
      color: palette.textSecondary,
      marginBottom: spacing.xs,
    },
  });
