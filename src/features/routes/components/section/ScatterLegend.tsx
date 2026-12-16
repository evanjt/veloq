/**
 * Legend for the attempt scatter, one row: the shown direction's dot, the
 * trend, the record, this activity and the hollow mark, for a route attempt
 * outside its distance band or a section pass timed by projection, each only
 * when the plot draws it. Every key is drawn by the mark it names. Shared by
 * the route detail, section detail and activity Routes tab surfaces.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { spacing } from '@/theme';
import { ChartKey, useChartColors, type ChartKeyEntry } from '@/shared/charts';
import { directionColour } from '@/features/routes/lib/directionColour';
import type { ChartDirection } from '@/features/routes/lib/scatterData';

interface ScatterLegendProps {
  isDark: boolean;
  /**
   * The direction the plot shows, whose colour its dots and trend are drawn in, or `both`,
   * where each dot takes its own direction's colour and the rest a neutral ink.
   */
  direction: ChartDirection | 'both';
  showRecord: boolean;
  showThisActivity: boolean;
  showOutsideBand?: boolean;
  showEstimated?: boolean;
  showTrend?: boolean;
  /** Attempts drawn at the edge past the fast and slow ends of the range. */
  fastCount?: number;
  slowCount?: number;
  /** Drawn at the end of the key's row, such as the links to the data behind the plot. */
  trailing?: React.ReactNode;
}

export function ScatterLegend({
  isDark,
  direction,
  showRecord,
  showThisActivity,
  showOutsideBand = false,
  showEstimated = false,
  showTrend = false,
  fastCount = 0,
  slowCount = 0,
  trailing,
}: ScatterLegendProps) {
  const chartColors = useChartColors();
  const colour = direction === 'both' ? chartColors.ink : directionColour(direction, isDark);
  const { t } = useTranslation();

  const entries: ChartKeyEntry[] = [];
  if (direction === 'both') {
    for (const each of ['forward', 'reverse'] as const) {
      entries.push({
        kind: 'swatch',
        color: directionColour(each, isDark),
        label: t(each === 'forward' ? 'sections.forward' : 'sections.reverse'),
        testID: `scatter-legend-${each}`,
      });
    }
  }
  if (showTrend) {
    entries.push({
      kind: 'swatch',
      // The key takes the trend line's own colour, which is what it names.
      color: colour,
      label: t('sections.legendTrend'),
      testID: 'scatter-legend-trend',
    });
  }
  if (showRecord) {
    entries.push({
      kind: 'mark',
      mark: 'record',
      // A record stays each direction's own, on the adjusted plot too.
      label: t(
        direction === 'both' ? 'sections.legendRecordPerDirection' : 'sections.legendRecord'
      ),
      testID: 'scatter-legend-record',
    });
  }
  if (showThisActivity) {
    entries.push({
      kind: 'mark',
      mark: 'reticle',
      label: t('sections.legendThisActivity'),
      testID: 'scatter-legend-this-activity',
    });
  }
  if (showOutsideBand) {
    entries.push({
      kind: 'mark',
      mark: 'hollow',
      color: colour,
      label: t('sections.legendOutsideBand'),
      testID: 'scatter-legend-outside-band',
    });
  }
  if (showEstimated) {
    entries.push({
      kind: 'mark',
      mark: 'hollow',
      color: colour,
      label: t('sections.legendEstimated'),
      testID: 'scatter-legend-estimated',
    });
  }
  if (fastCount > 0) {
    entries.push({
      kind: 'triangle',
      color: colour,
      label: `${t('sections.scatterOffScale', { count: fastCount })} ↑`,
      testID: 'scatter-legend-off-scale-fast',
    });
  }
  if (slowCount > 0) {
    entries.push({
      kind: 'triangle',
      color: colour,
      label: `${t('sections.scatterOffScale', { count: slowCount })} ↓`,
      testID: 'scatter-legend-off-scale-slow',
    });
  }

  return (
    <View style={styles.legend} testID="scatter-legend">
      {entries.length > 0 ? (
        <ChartKey isDark={isDark} testID="scatter-legend-key" entries={entries} />
      ) : null}
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    alignItems: 'center',
    columnGap: spacing.md,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: spacing.md,
    marginLeft: 'auto',
  },
});
