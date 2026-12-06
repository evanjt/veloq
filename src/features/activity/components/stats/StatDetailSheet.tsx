/**
 * The detail of one stat card, shown in the stat sheet route.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card, Dot, SheetHeader } from '@/shared/ui';
import { Txt, textTone } from '@/shared/ui/Txt';
import { Icon } from '@/shared/ui/Icon';
import { StatTile } from '@/shared/ui/StatTile';
import {
  chartStreamColour,
  iconSize,
  layout,
  opacity,
  type Palette,
  spacing,
  themedStyles,
  typography,
  stroke,
} from '@/theme';
import type { StatDetail } from './types';

interface StatDetailSheetProps {
  stat: StatDetail;
  isDark: boolean;
  onClose: () => void;
}

export function StatDetailSheet({ stat, isDark, onClose }: StatDetailSheetProps) {
  const { t } = useTranslation();
  const styles = themedStyles(makeStyles, isDark);

  return (
    <View testID="stat-detail-sheet" style={styles.sheet}>
      <SheetHeader title={stat.title} onClose={onClose} />
      <View style={styles.body}>
        <View style={styles.valueRow}>
          <View testID="stat-icon-disc" style={styles.iconContainer}>
            <Icon name={stat.icon} size={iconSize.xl} color={styles.icon.color} />
          </View>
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

        {stat.explanation ? (
          <View style={styles.explanationBox}>
            <Card variant="tinted" padding="sm">
              <View style={styles.explanationHeader}>
                <Icon
                  name="information-outline"
                  size={iconSize.sm}
                  color={textTone('secondary', isDark)}
                />
                <Txt role="captionBold" tone="secondary">
                  {t('activity.whatIsThis')}
                </Txt>
              </View>
              <Txt role="bodyCompact" tone="secondary">
                {stat.explanation}
              </Txt>
            </Card>
          </View>
        ) : null}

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
                />
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (palette: Palette, isDark: boolean) => {
  const overlay = isDark ? opacity.overlayDark : opacity.overlay;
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
    iconContainer: {
      width: 56,
      height: 56,
      borderRadius: layout.borderRadius,
      backgroundColor: palette.fillNeutral,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: spacing.md,
    },
    icon: {
      color: palette.textSecondary,
    },
    value: {
      flex: 1,
    },
    provenance: {
      ...typography.caption,
      color: palette.textSecondary,
      textAlign: 'center',
      marginBottom: spacing.md,
    },
    context: {
      ...typography.bodySmallBold,
      textAlign: 'center',
      color: palette.textPrimary,
      marginBottom: spacing.md,
    },
    explanationBox: {
      marginBottom: spacing.md,
    },
    explanationHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xsPlus,
      marginBottom: spacing.xs,
    },
    detailsList: {
      marginBottom: spacing.md,
    },
    detailRow: {
      paddingVertical: spacing.sm,
      borderBottomWidth: stroke.one,
      borderBottomColor: overlay.light,
    },
  });
};
