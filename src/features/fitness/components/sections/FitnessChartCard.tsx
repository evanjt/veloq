import React, { useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';

import { useTheme } from '@/shared/app';
import { useSource } from '@/shared/app/source/useSource';
import { spacing, opacity, stroke, typography, themedStyles, type Palette } from '@/theme';
import { ChartCard } from '@/shared/ui/ChartCard';
import { ErrorState } from '@/shared/ui/ErrorState';
import { HeldRender } from '@/shared/ui/HeldRender';
import type { DayLoad, RangeCoverage } from 'veloqrs';
import type { DayActivity } from '@/features/activity/light';
import type { WellnessData } from '@/types';
import { FitnessChart, FormZoneChart, ActivityDotsChart } from '..';
import type { EftpChange } from '../../lib/eftpChanges';

interface FitnessChartCardProps {
  wellness: WellnessData[];
  /** Whether wellness was downloaded for the range drawn. */
  wellnessCoverage: RangeCoverage;
  /** Every activity of the longest span, oldest first. */
  loadDots: DayActivity[];
  /** The imported rides the server does not serve whose load, worked out on this phone, fitness holds. */
  countedImports?: number;
  /** The imported rides no figures cover, left out of fitness and the curves. */
  uncountedImports?: number;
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
}

export const FitnessChartCard = React.memo(function FitnessChartCard({
  wellness,
  wellnessCoverage,
  loadDots,
  countedImports = 0,
  uncountedImports = 0,
  dailyLoads,
  eftpChanges,
  selectedDate,
  sharedSelectedIdx,
  onDateSelect,
  onInteractionChange,
  readError,
  onRetry,
  held = false,
}: FitnessChartCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const fromGarmin = useSource()?.id === 'garmin';
  const provenanceStyle = themedStyles(makeProvenanceStyle, isDark).provenance;
  const importsLine = [
    countedImports > 0 ? t('fitnessScreen.importsCounted', { count: countedImports }) : null,
    uncountedImports > 0 ? t('fitnessScreen.importsNotCounted', { count: uncountedImports }) : null,
  ]
    .filter((clause) => clause != null)
    .join(' ');
  // The plots stack on one date axis, so each leaves the widest value-axis gutter's width on its left.
  const [gutterWidth, setGutterWidth] = useState(0);
  const onAxisWidth = useCallback(
    (width: number) => setGutterWidth((prev) => Math.max(prev, Math.ceil(width))),
    []
  );

  if (readError != null && onRetry) {
    return (
      <View style={styles.chartFrame}>
        <ChartCard blockId="fitness-chart" title={t('fitnessScreen.fitnessAndFatigue')}>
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
      <ChartCard blockId="fitness-chart" title={t('fitnessScreen.fitnessAndFatigue')}>
        {fromGarmin ? (
          <Text testID="fitness-provenance" style={provenanceStyle}>
            {t('fitnessScreen.provenanceGarmin')}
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
          markers={eftpChanges}
          height={220}
          selectedDate={selectedDate}
          sharedSelectedIdx={sharedSelectedIdx}
          onDateSelect={onDateSelect}
          onInteractionChange={onInteractionChange}
          held={held}
          axisMinWidth={gutterWidth}
          onAxisWidth={onAxisWidth}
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
              height={32}
              gutterWidth={gutterWidth}
              selectedDate={selectedDate}
              sharedSelectedIdx={sharedSelectedIdx}
              onDateSelect={onDateSelect}
              onInteractionChange={onInteractionChange}
            />
          </HeldRender>
        </View>

        <View
          testID="fitness-form-zone-chart"
          style={[styles.formSection, isDark && styles.formSectionDark]}
        >
          <FormZoneChart
            data={wellness}
            height={140}
            selectedDate={selectedDate}
            sharedSelectedIdx={sharedSelectedIdx}
            onDateSelect={onDateSelect}
            onInteractionChange={onInteractionChange}
            held={held}
            axisMinWidth={gutterWidth}
            onAxisWidth={onAxisWidth}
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
