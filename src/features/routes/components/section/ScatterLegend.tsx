/**
 * Legend for the attempt scatter, one row: the shown direction's dot, the
 * trend, the record, this activity and the hollow mark, for a route attempt
 * outside its distance band or a section pass timed by projection, each only
 * when the plot draws it. Every key is drawn by the mark it names. Shared by
 * the route detail, section detail and activity Routes tab surfaces.
 */

import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { chartStyles, spacing } from '@/theme';
import { Button } from '@/shared/ui';
import { ChartKey, type ChartKeyEntry } from '@/shared/charts';
import { directionColour } from '@/features/routes/lib/directionColour';
import type { ChartDirection } from '@/features/routes/lib/scatterData';

interface ScatterLegendProps {
  isDark: boolean;
  /** The direction the plot shows, whose colour its dots and trend are drawn in. */
  direction: ChartDirection;
  showRecord: boolean;
  showThisActivity: boolean;
  showOutsideBand?: boolean;
  showEstimated?: boolean;
  showTrend?: boolean;
}

export function ScatterLegend({
  isDark,
  direction,
  showRecord,
  showThisActivity,
  showOutsideBand = false,
  showEstimated = false,
  showTrend = false,
}: ScatterLegendProps) {
  const colour = directionColour(direction, isDark);
  const { t } = useTranslation();
  const [showMethod, setShowMethod] = useState(false);

  const entries: ChartKeyEntry[] = [];
  if (showRecord) {
    entries.push({
      kind: 'mark',
      mark: 'record',
      label: t('sections.legendRecord'),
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

  return (
    <View style={styles.legend} testID="scatter-legend">
      {showTrend ? (
        <Button
          variant="ghost"
          size="sm"
          label={t('sections.legendTrend')}
          // The legend key takes the trend line's own colour, which is what it names.
          icon={{ name: 'minus', ink: colour }}
          onPress={() => setShowMethod((shown) => !shown)}
        />
      ) : null}
      {entries.length > 0 ? (
        <ChartKey isDark={isDark} testID="scatter-legend-key" entries={entries} />
      ) : null}
      {showTrend && showMethod ? (
        <Text
          style={[chartStyles.chartLabel, isDark && chartStyles.chartLabelDark, styles.methodText]}
        >
          {t('sections.legendTrendMethod')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    columnGap: spacing.md,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  methodText: {
    width: '100%',
    textAlign: 'center',
  },
});
