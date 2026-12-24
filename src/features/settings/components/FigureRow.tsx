import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { Row } from '@/shared/ui';
import { colors, darkColors, typography } from '@/theme';
import { FfiThresholdField, type FfiThresholdFigure } from 'veloqrs';
import {
  figureLabel,
  figureOtherLines,
  figureSource,
  figureValueText,
} from '../lib/thresholdEditor';
import { OtherSourceLines } from './OtherSourceLines';

interface FigureRowProps {
  /** The sport the figure belongs to, or `profile` for the athlete's own. */
  sport: string;
  figure: FfiThresholdFigure;
}

/**
 * One figure: its name over the source it comes from, its value at the right,
 * and a line for each other source's value. A figure no source gives shows
 * neither a value nor a source.
 */
export function FigureRow({ sport, figure }: FigureRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const testID = `threshold-${sport}-${FfiThresholdField[figure.field]}`;
  const swim = sport === 'Swim';
  const value = figureValueText(t, figure, isMetric, swim);
  const source = value ? figureSource(t, figure) : '';
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };

  return (
    <Row testID={testID} value={value || undefined} valueTestID={`${testID}-value`}>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{figureLabel(t, sport, figure.field)}</Text>
        {source ? (
          <Text style={[styles.caption, note]} testID={`${testID}-source`}>
            {source}
          </Text>
        ) : null}
        <OtherSourceLines lines={figureOtherLines(t, figure, isMetric, swim)} testID={testID} />
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: typography.bodySmallBold,
  caption: typography.caption,
});
