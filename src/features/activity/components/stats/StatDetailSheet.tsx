/**
 * The detail of one stat card, shown in the stat sheet route.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Divider, Dot, RowGroup, SheetHeader } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { StatTile } from '@/shared/ui/StatTile';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import { openIntervalsAdds } from '@/features/activity/lib/intervalsAdds';
import {
  chartStreamColour,
  layout,
  type Palette,
  spacing,
  themedStyles,
  typography,
} from '@/theme';
import type { StatDetail, StatRow } from './types';

interface StatDetailSheetProps {
  stat: StatDetail;
  isDark: boolean;
  onClose: () => void;
}

export function StatDetailSheet({ stat, isDark, onClose }: StatDetailSheetProps) {
  const { t } = useTranslation();
  const styles = themedStyles(makeStyles, isDark);
  const intervalsConnected = useLibraryOrigin().intervals;
  // A figure only intervals.icu supplies opens what it would add, until the library is connected to it.
  const pressFor = (row: StatRow) =>
    row.needsIntervals && !intervalsConnected ? openIntervalsAdds : undefined;

  return (
    <View testID="stat-detail-sheet" style={styles.sheet}>
      <SheetHeader title={stat.title} onClose={onClose} />
      <View style={styles.body}>
        <View style={styles.valueRow}>
          <View style={styles.value}>
            <StatTile
              testID="stat-detail-value"
              size="hero"
              figures="tabular"
              label={stat.title}
              hideLabel
              value={stat.value}
              unit={stat.unit}
            />
          </View>
          {stat.stream ? <Dot color={chartStreamColour(stat.stream, isDark)} /> : null}
        </View>

        {stat.context ? (
          <Txt testID="stat-context" style={styles.context}>
            {stat.context}
          </Txt>
        ) : null}

        {stat.provenance ? (
          <Txt testID="stat-provenance" style={styles.provenance}>
            {stat.provenance}
          </Txt>
        ) : null}

        {stat.groups?.map((group, g) => (
          <View key={group.title} testID={`stat-group-${g}`} style={styles.group}>
            <Txt role="captionBold" tone="secondary" style={styles.groupTitle}>
              {group.title}
            </Txt>
            <RowGroup inset="none">
              {group.rows.map((row, i) => (
                <View key={row.label} style={styles.groupRow}>
                  <StatTile
                    testID={`stat-group-${g}-row-${i}`}
                    layout="row"
                    size="sm"
                    label={row.label}
                    value={row.value}
                    onPress={pressFor(row)}
                  />
                </View>
              ))}
            </RowGroup>
          </View>
        ))}

        {stat.details && stat.details.length > 0 ? (
          <View style={styles.detailsList}>
            {stat.details.map((detail, i) => (
              <View key={i} style={styles.detailRow}>
                <StatTile
                  testID={`stat-detail-row-${i}`}
                  layout="row"
                  size="sm"
                  label={detail.label}
                  value={detail.value}
                  onPress={pressFor(detail)}
                />
                <Divider style={styles.detailDivider} />
              </View>
            ))}
          </View>
        ) : null}

        {stat.explanation ? (
          <View testID="stat-explanation" style={styles.explanation}>
            <Txt role="captionBold" tone="secondary" style={styles.explanationHeading}>
              {t('activity.whatIsThis')}
            </Txt>
            <Txt role="bodyCompact" tone="secondary">
              {stat.explanation}
            </Txt>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (palette: Palette) => {
  return StyleSheet.create({
    sheet: {
      paddingBottom: layout.screenPadding,
    },
    body: {
      paddingHorizontal: layout.screenPadding,
    },
    valueRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: spacing.md,
    },
    value: {
      flex: 1,
    },
    provenance: {
      ...typography.caption,
      color: palette.textSecondary,
      marginBottom: spacing.md,
    },
    context: {
      ...typography.bodySmallBold,
      color: palette.textPrimary,
      marginBottom: spacing.md,
    },
    explanation: {
      marginTop: spacing.md,
      marginBottom: spacing.md,
    },
    explanationHeading: {
      marginBottom: spacing.xs,
    },
    detailsList: {
      marginBottom: spacing.md,
    },
    detailRow: {
      paddingTop: spacing.sm,
    },
    groupRow: {
      paddingVertical: spacing.sm,
    },
    detailDivider: {
      marginTop: spacing.sm,
    },
    group: {
      marginBottom: spacing.md,
    },
    groupTitle: {
      marginBottom: spacing.xs,
    },
  });
};
