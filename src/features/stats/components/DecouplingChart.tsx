import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Button, ChartCard, EmptyState, Txt } from '@/shared/ui';
import { RangeCoverage } from 'veloqrs';
import { useTranslation } from 'react-i18next';
import { formatRelativeDate } from '@/shared/format/format';
import { spacing } from '@/theme';
import type { DecouplingSource } from '@/features/activity';
import { navigateTo } from '@/shared/app/navigation';
import { formatPercent } from '@/shared/format';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';

interface DecouplingChartProps {
  /** The ride and the decoupling intervals.icu stored for it, null when none has one */
  source: DecouplingSource | null;
  /**
   * The census answer for the period the ride is picked from. `NotFetched`
   * turns the empty state into "not downloaded". Absent, the chart claims
   * nothing either way.
   */
  coverage?: RangeCoverage | undefined;
}

/**
 * The stored decoupling of one ride, under the section that titles it, with
 * the ride named so the figure can be found again on its activity screen. It
 * states the measurement and grades nothing.
 */
export function DecouplingChart({ source, coverage }: DecouplingChartProps) {
  const { t } = useTranslation();
  const { intervals } = useLibraryOrigin();

  if (!source) {
    return (
      <View style={styles.container}>
        {coverage === RangeCoverage.NotFetched ? (
          <EmptyState
            variant="chart"
            testID="decoupling-not-downloaded"
            title={t('stats.rangeNotDownloaded')}
          />
        ) : (
          <EmptyState
            variant="chart"
            title={t('stats.noDecouplingData')}
            description={t('stats.completeDecouplingHint')}
          />
        )}
      </View>
    );
  }

  return (
    <ChartCard
      blockId="decoupling"
      embedded
      headline={{
        label: t('activity.stats.decoupling'),
        value: formatPercent(source.decoupling, 1),
      }}
    >
      <Button
        testID="decoupling-source"
        variant="ghost"
        size="sm"
        label={`${source.name} · ${formatRelativeDate(source.date)}`}
        onPress={() => navigateTo(`/activity/${source.activityId}`)}
        style={styles.sourceRide}
      />
      <Txt role="caption" tone="secondary" style={styles.provenance}>
        {t(intervals ? 'stats.decouplingProvenance' : 'stats.decouplingProvenanceVeloq')}
      </Txt>

      <Txt role="caption" tone="secondary" style={styles.explanation}>
        {t('stats.decouplingExplanation')}
      </Txt>
    </ChartCard>
  );
}

const styles = StyleSheet.create({
  container: {},
  sourceRide: {
    alignSelf: 'flex-start',
    paddingHorizontal: 0,
  },
  provenance: {
    marginTop: spacing.xs,
  },
  explanation: {
    marginTop: spacing.md,
  },
});
