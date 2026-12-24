import React from 'react';
import { View, StyleSheet } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import * as haptics from '@/shared/ui/haptics';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import {
  formatCadence,
  formatCalories,
  formatDistance,
  formatDuration,
  formatHeartRate,
  formatPower,
  formatSpeed,
  formatElevation,
} from '@/shared/format/format';
import { colors, darkColors, spacing, stroke, typography, zoneColour, zoneTint } from '@/theme';
import type { DataFieldType } from '../types';
import type { ActivityType } from '@/types';
import { countsCadenceInSteps } from '@/shared/activity/activityUtils';
import { accessibleActions, Dot, PressTarget } from '@/shared/ui';
import { FitText } from '@/shared/ui/FitText';
import { useTextScaleColumns } from '@/shared/ui/useLargeText';
import type { SensorKind } from '@/features/sensors';
import { DELIBERATE_HOLD_MS } from '@/shared/ui/holdDurations';
import { ABSENT, absentLabel } from '@/shared/format/absent';
import { formatRecordingPace } from '../lib/formatRecordingSpeed';
import { TILE_COLUMNS } from '../lib/recordingColumnLayout';
import type { TileMode } from '../lib/recordingColumnLayout';

export interface HrZoneInfo {
  zone: number;
}

interface RecordingMetrics {
  speed: number;
  avgSpeed: number;
  distance: number;
  heartrate: number;
  power: number | null;
  cadence: number | null;
  elevation: number | null;
  elevationGain: number;
  calories: number;
  lapDistance: number;
  lapTime: number;
  elapsedTime: number;
  movingTime: number;
}

interface DataFieldGridProps {
  fields: DataFieldType[];
  metrics: RecordingMetrics;
  isMetric: boolean;
  /** Sport being recorded; a swim reads its pace per 100 m or 100 yd. */
  activityType?: ActivityType | null | undefined;
  /** Live HR zone; tints the heart-rate tile so effort reads at a glance. */
  hrZone?: HrZoneInfo | null;
  /** Long-press a tile to swap its field in place. */
  onLongPressField?: ((index: number, field: DataFieldType) => void) | undefined;
  /** Tap on a heart rate, power or cadence tile that has no value: pair that kind of sensor. */
  onEmptySensorTap?: ((kind: SensorKind) => void) | undefined;
  /** The height of each tile; unset, a tile takes its content's height. */
  rowHeight?: number | undefined;
  /** The layout the screen is in, GPS or indoor. Unset, indoor. */
  mode?: TileMode | undefined;
  style?: ViewStyle;
}

/**
 * A live value never ellipsises: it shrinks to fit its cell, down to this
 * fraction of its size, so the reading stays whole.
 */
const VALUE_MIN_FONT_SCALE = 0.5;

/** Tiles to a row at the default text size; past the dense cap each takes the full width. */
const GRID_COLUMNS = TILE_COLUMNS;

/** The type a tile's value is set in. The first row leads the tile block. */
export type TileValueRole = 'headlineNumber' | 'statsHero' | 'statsValueLarge';

/**
 * The dividers a tile draws. Adjacent tiles share an edge, so a tile draws its
 * right divider only where a tile sits to its right, and its bottom divider only
 * where a row sits below it. The outer edges draw nothing.
 */
export function tileBorders(
  index: number,
  count: number,
  columns: number
): { right: boolean; bottom: boolean } {
  return {
    right: index % columns < columns - 1 && index + 1 < count,
    bottom: index + columns < count,
  };
}

/**
 * The first row's values lead: the headline size on GPS, the hero size indoors.
 * Later rows keep the shared size.
 */
export function tileValueRole(index: number, columns: number, mode: TileMode): TileValueRole {
  if (index >= columns) return 'statsValueLarge';
  return mode === 'gps' ? 'headlineNumber' : 'statsHero';
}

const SENSOR_FIELD_KIND: Partial<Record<DataFieldType, SensorKind>> = {
  heartrate: 'heartRate',
  power: 'power',
  cadence: 'cadence',
};

function formatFieldValue(
  field: DataFieldType,
  metrics: RecordingMetrics,
  isMetric: boolean,
  activityType: ActivityType | null | undefined
): string {
  switch (field) {
    case 'speed':
      return formatSpeed(metrics.speed, isMetric);
    case 'avgSpeed':
      return formatSpeed(metrics.avgSpeed, isMetric);
    case 'distance':
      return formatDistance(metrics.distance, isMetric);
    case 'heartrate': {
      const bpm = Math.round(metrics.heartrate);
      return Number.isFinite(bpm) && bpm > 0 ? formatHeartRate(bpm) : ABSENT;
    }
    case 'power': {
      if (metrics.power == null) return ABSENT;
      const w = Math.round(metrics.power);
      return Number.isFinite(w) && w >= 0 ? formatPower(w) : ABSENT;
    }
    case 'cadence': {
      if (metrics.cadence == null) return ABSENT;
      const cadence = Math.round(metrics.cadence);
      const unit = activityType != null && countsCadenceInSteps(activityType) ? 'spm' : 'rpm';
      return Number.isFinite(cadence) && cadence >= 0 ? formatCadence(cadence, unit) : ABSENT;
    }
    case 'elevation':
      return formatElevation(metrics.elevation, isMetric);
    case 'elevationGain':
      return formatElevation(metrics.elevationGain, isMetric);
    // The engine reads the pace for a speed in metres per second, in both unit
    // systems and for a swim.
    case 'pace':
      return formatRecordingPace(activityType, metrics.speed, isMetric);
    case 'avgPace':
      return formatRecordingPace(activityType, metrics.avgSpeed, isMetric);
    case 'calories':
      return formatCalories(metrics.calories);
    case 'lapDistance':
      return formatDistance(metrics.lapDistance, isMetric);
    case 'lapTime':
      return formatDuration(metrics.lapTime);
    case 'timer':
      return formatDuration(metrics.elapsedTime);
    case 'movingTime':
      return formatDuration(metrics.movingTime);
    default:
      return ABSENT;
  }
}

interface DataFieldTileProps {
  field: DataFieldType;
  index: number;
  value: string;
  label: string;
  zone: number | undefined;
  emptyKind: SensorKind | undefined;
  /** What the change-field action reads, the hold's only other way in. */
  changeFieldLabel: string;
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  /** The tile's share of the row: half, or all of it at large text. */
  width: `${number}%`;
  height: number | undefined;
  rightDivider: boolean;
  bottomDivider: boolean;
  valueRole: TileValueRole;
  onLongPressField?: ((index: number, field: DataFieldType) => void) | undefined;
  onEmptySensorTap?: ((kind: SensorKind) => void) | undefined;
}

const DataFieldTile = React.memo(function DataFieldTile({
  field,
  index,
  value,
  label,
  zone,
  emptyKind,
  changeFieldLabel,
  isDark,
  textColor,
  mutedColor,
  width,
  height,
  rightDivider,
  bottomDivider,
  valueRole,
  onLongPressField,
  onEmptySensorTap,
}: DataFieldTileProps) {
  const { t } = useTranslation();
  const handleLongPress = React.useCallback(() => {
    haptics.light();
    onLongPressField?.(index, field);
  }, [onLongPressField, index, field]);
  const handleEmptyTap = React.useCallback(() => {
    if (emptyKind) onEmptySensorTap?.(emptyKind);
  }, [emptyKind, onEmptySensorTap]);
  const zoned = zone != null;
  const actions = React.useMemo(
    () =>
      accessibleActions(
        onLongPressField
          ? [{ name: 'changeField', label: changeFieldLabel, run: handleLongPress }]
          : undefined
      ),
    [onLongPressField, changeFieldLabel, handleLongPress]
  );

  // Only an empty sensor tile does anything on a tap, so only it is a button.
  return (
    // press-area: a sensor tile that presses only while empty
    <PressTarget
      testID={`data-field-${field}`}
      onPress={emptyKind ? handleEmptyTap : undefined}
      onLongPress={onLongPressField ? handleLongPress : undefined}
      delayLongPress={DELIBERATE_HOLD_MS}
      accessibilityRole={emptyKind ? 'button' : undefined}
      accessibilityLabel={`${label}, ${absentLabel(value, t) ?? value}`}
      {...actions}
      style={[
        styles.cell,
        {
          width,
          ...(height === undefined ? null : { height }),
          borderRightWidth: rightDivider ? stroke.hairline : 0,
          borderBottomWidth: bottomDivider ? stroke.hairline : 0,
          backgroundColor: zoned
            ? zoneTint(zone, isDark)
            : isDark
              ? darkColors.surfaceRaised
              : colors.surface,
          borderColor: isDark ? darkColors.border : colors.border,
        },
      ]}
    >
      <FitText
        maxFontSizeMultiplier={DENSE_TEXT_SCALE}
        style={[typography[valueRole], { color: textColor }]}
        minimumFontScale={VALUE_MIN_FONT_SCALE}
        accessibilityLabel={absentLabel(value, t)}
      >
        {value}
      </FitText>
      <View style={styles.labelRow}>
        <FitText
          maxFontSizeMultiplier={DENSE_TEXT_SCALE}
          style={[styles.label, { color: mutedColor }]}
        >
          {label}
        </FitText>
        {zoned ? (
          <View style={styles.zone}>
            <Dot color={zoneColour(zone, isDark)} testID={`data-field-${field}-zone-dot`} />
            <FitText
              maxFontSizeMultiplier={DENSE_TEXT_SCALE}
              style={[styles.zoneName, { color: textColor }]}
            >
              {`Z${zone}`}
            </FitText>
          </View>
        ) : null}
      </View>
    </PressTarget>
  );
});

function DataFieldGridInner({
  fields,
  metrics,
  isMetric,
  activityType,
  hrZone,
  onLongPressField,
  onEmptySensorTap,
  rowHeight,
  mode,
  style,
}: DataFieldGridProps) {
  const { t } = useTranslation();
  const { isDark, colors: themeColors } = useTheme();
  const columns = useTextScaleColumns(GRID_COLUMNS);
  const width = columns === 1 ? '100%' : '50%';
  const tileMode = mode ?? 'indoor';

  return (
    <View style={[styles.grid, style]}>
      {fields.map((field, index) => {
        const sensorKind = SENSOR_FIELD_KIND[field];
        const metricValue =
          field === 'heartrate'
            ? metrics.heartrate
            : field === 'power'
              ? metrics.power
              : metrics.cadence;
        const hasReading =
          field === 'heartrate' ? Math.round(metricValue ?? 0) > 0 : metricValue != null;
        const emptyKind = onEmptySensorTap && sensorKind && !hasReading ? sensorKind : undefined;
        const zone = field === 'heartrate' ? hrZone?.zone : undefined;
        const borders = tileBorders(index, fields.length, columns);
        return (
          <DataFieldTile
            key={field}
            field={field}
            index={index}
            value={formatFieldValue(field, metrics, isMetric, activityType)}
            label={t(`recording.fields.${field}`)}
            zone={zone}
            emptyKind={emptyKind}
            changeFieldLabel={t('recording.changeField')}
            isDark={isDark}
            textColor={themeColors.text}
            mutedColor={themeColors.textSecondary}
            width={width}
            height={rowHeight}
            rightDivider={borders.right}
            bottomDivider={borders.bottom}
            valueRole={tileValueRole(index, columns, tileMode)}
            onLongPressField={onLongPressField}
            onEmptySensorTap={onEmptySensorTap}
          />
        );
      })}
    </View>
  );
}

export const DataFieldGrid = React.memo(DataFieldGridInner);

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  cell: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    marginTop: spacing.xxs,
  },
  label: {
    ...typography.caption,
    flexShrink: 1,
  },
  zone: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: spacing.xxs,
    marginLeft: spacing.xs,
  },
  zoneName: {
    ...typography.captionBold,
    flexShrink: 0,
  },
});
