import React from 'react';
import { View, StyleSheet } from 'react-native';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { iconSize, opacity, spacing, verdictColor, type VerdictRung, stroke } from '@/theme';
import type { DataPoint } from '@/types';
import { absentLabel } from '@/shared/format/absent';
import { Icon } from '@/shared/ui/Icon';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { StatTile, printedStatValue } from '@/shared/ui/StatTile';

type Verdict = NonNullable<DataPoint['context']>;

/**
 * How each verdict a generator gives a value is drawn: its ladder rung, a
 * glyph of its own so the verdict reads without its hue, and the word a
 * screen reader says.
 */
const VERDICT_MARK = {
  good: { rung: 'positive', glyph: 'check-circle', word: 'insights.verdict.good' },
  warning: { rung: 'caution', glyph: 'alert', word: 'insights.verdict.warning' },
  concern: { rung: 'negative', glyph: 'alert-octagon', word: 'insights.verdict.concern' },
  neutral: { rung: 'neutral', glyph: 'minus', word: 'insights.verdict.neutral' },
} as const satisfies Record<
  Verdict,
  { rung: VerdictRung; glyph: keyof typeof MaterialCommunityIcons.glyphMap; word: string }
>;

interface DataPointRowProps {
  dataPoint: DataPoint;
}

export const DataPointRow = React.memo(function DataPointRow({ dataPoint }: DataPointRowProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const mark = dataPoint.context ? VERDICT_MARK[dataPoint.context] : null;
  const value = String(dataPoint.value);
  const unit = dataPoint.unit || undefined;
  const parts = composeAccessibilityLabel(
    dataPoint.label,
    printedStatValue(value, unit),
    mark ? t(mark.word) : null
  );
  const spoken = absentLabel(parts, t) ?? parts;

  return (
    <View style={styles.container}>
      {mark ? (
        <Icon
          name={mark.glyph}
          size={iconSize.sm}
          color={verdictColor(mark.rung, isDark)}
          style={styles.verdictGlyph}
        />
      ) : null}
      <View style={styles.tile}>
        <StatTile
          layout="row"
          size="sm"
          label={dataPoint.label}
          value={value}
          unit={unit}
          accessibilityLabel={spoken}
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: stroke.one,
    borderBottomColor: opacity.overlay.light,
  },
  verdictGlyph: {
    marginRight: spacing.sm,
  },
  tile: {
    flex: 1,
  },
});
