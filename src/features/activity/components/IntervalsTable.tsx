import React, { useMemo } from 'react';
import { View, StyleSheet, FlatList } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiIntervalKind } from 'veloqrs';
import { measuresPower } from '@/shared/activity/activityUtils';
import { intervalTypeLabel } from '@/features/activity/lib/intervalTypeLabel';
import {
  formatDistance,
  formatDuration,
  formatSportSpeedText,
  formatHeartRate,
  formatPower,
} from '@/shared/format/format';
import { intervalBandToken, intervalIndices } from '@/features/stats';
import {
  spacing,
  typography,
  ink,
  colorWithOpacity,
  themedStyles,
  type Palette,
  stroke,
  opacity,
  colors,
} from '@/theme';
import type { ActivityInterval, ActivityType } from '@/types';
import { ABSENT, absentLabel } from '@/shared/format/absent';
import { FitText } from '@/shared/ui/FitText';
import { PressTarget } from '@/shared/ui/PressTarget';
import { clearMapSelection } from '@/shared/app/mapSelection';
import { rowIsMarked, useRowPress } from '@/shared/app/rowFocus';
import { useMapSheetCard } from '@/shared/app/MapSheetHost';
import { Txt } from '@/shared/ui/Txt';

interface IntervalsTableProps {
  intervals: ActivityInterval[];
  activityType: ActivityType;
  isMetric: boolean;
  isDark: boolean;
  /** The time stream the map's track is drawn from, which places an interval on the track by its seconds. */
  seconds?: ArrayLike<number> | undefined;
}

export function IntervalsTable({
  intervals,
  activityType,
  isMetric,
  isDark,
  seconds,
}: IntervalsTableProps) {
  const { t } = useTranslation();
  const styles = themedStyles(makeStyles, isDark);
  const card = useMapSheetCard();
  const { selection, press } = useRowPress();
  const hasPowerZones = measuresPower(activityType);
  const hasHR = useMemo(() => intervals.some((i) => i.averageHeartrate != null), [intervals]);
  const hasPower = useMemo(() => intervals.some((i) => i.averageWatts != null), [intervals]);

  const renderItem = ({ item, index }: { item: ActivityInterval; index: number }) => {
    const isRecovery = item.kind === FfiIntervalKind.Recovery || item.kind === FfiIntervalKind.Rest;

    const token = intervalBandToken(item, hasPowerZones ? 'power' : 'hr');

    const distance = item.distance != null ? formatDistance(item.distance, isMetric) : ABSENT;
    const duration = item.movingTime != null ? formatDuration(item.movingTime) : ABSENT;
    const speed =
      item.averageSpeed == null || item.averageSpeed <= 0
        ? ABSENT
        : formatSportSpeedText(item.averageSpeed, activityType, isMetric, {
            metricText: item.averageSpeedMetricText,
            imperialText: item.averageSpeedImperialText,
          });
    const heartRate =
      item.averageHeartrate != null ? formatHeartRate(item.averageHeartrate) : ABSENT;
    const power = item.averageWatts != null ? formatPower(item.averageWatts) : ABSENT;

    const typeInput = {
      kind: item.kind,
      zone: item.zone,
      label: item.label,
      zoneColoured: token.kind === 'zone',
    };
    const typeLabel = intervalTypeLabel(typeInput);

    // An interval has no card to open, so a tap on the marked row lets it go.
    // The range is placed on the track as the chart places its band, by the interval's seconds.
    const { startIdx, endIdx } = intervalIndices(
      item,
      seconds ?? [],
      seconds?.length || Number.MAX_SAFE_INTEGER
    );
    const subject = {
      kind: 'interval' as const,
      id: String(item.id),
      range: { start: startIdx, end: endIdx },
    };
    const marked = rowIsMarked(selection, subject);
    const handlePress = () =>
      press(subject, () => {
        if (card) clearMapSelection(card.hostKey, card.index);
      });

    return (
      // press-area: a table row
      <PressTarget
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityState={{ selected: marked }}
        testID={`interval-row-${item.id}`}
        style={[
          marked && styles.intervalRowMarked,
          styles.intervalRow,
          isRecovery && styles.intervalRowRecovery,
          index > 0 && styles.intervalRowBorder,
        ]}
      >
        <Txt dense style={styles.indexText}>
          {index + 1}
        </Txt>
        <FitText style={styles.typeText} accessibilityLabel={intervalTypeLabel(typeInput, 'long')}>
          {typeLabel}
        </FitText>
        <View style={styles.statsRow}>
          <Txt dense style={styles.colStat} accessibilityLabel={absentLabel(distance, t)}>
            {distance}
          </Txt>
          <Txt dense style={styles.colStat} accessibilityLabel={absentLabel(duration, t)}>
            {duration}
          </Txt>
          <Txt dense style={styles.colStat} accessibilityLabel={absentLabel(speed, t)}>
            {speed}
          </Txt>
          {hasHR ? (
            <Txt dense style={styles.colStat} accessibilityLabel={absentLabel(heartRate, t)}>
              {heartRate}
            </Txt>
          ) : null}
          {hasPower ? (
            <Txt dense style={styles.colStat} accessibilityLabel={absentLabel(power, t)}>
              {power}
            </Txt>
          ) : null}
        </View>
      </PressTarget>
    );
  };

  return (
    <FlatList
      data={intervals}
      extraData={selection}
      keyExtractor={(item) => String(item.id)}
      renderItem={renderItem}
      contentContainerStyle={styles.listContent}
      scrollEnabled={false}
      initialNumToRender={20}
    />
  );
}

const makeStyles = (palette: Palette, isDark: boolean) =>
  StyleSheet.create({
    listContent: {
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.sm,
    },
    intervalRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.xxs,
      gap: spacing.xsPlus,
    },
    intervalRowRecovery: {},
    intervalRowMarked: {
      backgroundColor: colorWithOpacity(colors.markCyan, opacity.tint2),
    },
    intervalRowBorder: {
      borderTopWidth: stroke.hairline,
      borderTopColor: colorWithOpacity(isDark ? ink.white : ink.black, opacity.tint1),
    },
    indexText: {
      ...typography.captionBold,
      fontVariant: typography.tableValue.fontVariant,
      color: palette.textSecondary,
      width: 18,
      textAlign: 'center',
    },
    typeText: {
      ...typography.label,
      color: palette.textPrimary,
      width: 40,
    },
    statsRow: {
      flex: 1,
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: spacing.xs,
    },
    colStat: {
      ...typography.caption,
      fontVariant: ['tabular-nums'],
      color: palette.textPrimary,
      textAlign: 'right',
      flex: 1,
    },
  });
