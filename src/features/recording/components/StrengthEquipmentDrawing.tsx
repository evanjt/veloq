import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import Svg, { Circle, G, Path, Rect, Text as SvgText } from 'react-native-svg';
import { useTranslation } from 'react-i18next';
import {
  FfiBarKind,
  FfiFixedKind,
  FfiFocusLoadingKind,
  FfiWeightUnit,
  type FfiFocusLoading,
  type FfiFocusPlate,
} from 'veloqrs';

import { useTheme } from '@/shared/app';
import { formatDecimalTrimmed } from '@/shared/format/number';
import { colors, darkColors, equipmentSizes, layout, spacing, typography } from '@/theme';

/** The plate drawn at full size. Every load is drawn to one scale, so a plate keeps its size. */
const LARGEST_PLATE_KG = 25;

/** A plate or weight as it is stamped: no trailing zero, two decimals only where it has them. */
const figure = (value: number) => formatDecimalTrimmed(value, Number.isInteger(value * 10) ? 1 : 2);

const BAR_NAME_KEYS = {
  [FfiBarKind.DumbbellHandle]: 'strength.equipment.barHandle',
  [FfiBarKind.Barbell]: 'strength.equipment.barbell',
  [FfiBarKind.EzBar]: 'strength.equipment.ezBar',
} as const;

const between = (min: number, max: number, share: number) => min + (max - min) * share;

function plateSize(weightKg: number) {
  const share = Math.min(1, weightKg / LARGEST_PLATE_KG);
  return {
    width: between(equipmentSizes.plateWidthMin, equipmentSizes.plateWidthMax, share),
    height: between(equipmentSizes.plateHeightMin, equipmentSizes.plateHeightMax, share),
  };
}

interface Ink {
  metal: string;
  bar: string;
  print: string;
}

interface DrawingProps {
  testID: string;
  label: string;
  width: number;
  children: React.ReactNode;
}

/** One piece of equipment, drawn at its own size and shrunk to fit a narrower screen. */
function Drawing({ testID, label, width, children }: DrawingProps) {
  const height = equipmentSizes.plateHeightMax;
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[styles.drawing, { maxWidth: width }]}
    >
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        {children}
      </Svg>
    </View>
  );
}

function Print({ x, y, ink, value }: { x: number; y: number; ink: string; value: number }) {
  return (
    <SvgText
      x={x}
      // The baseline that leaves the figure centred on `y`.
      y={y + typography.caption.fontSize / 3}
      fill={ink}
      fontFamily={typography.caption.fontFamily}
      fontSize={typography.caption.fontSize}
      fontWeight={typography.caption.fontWeight}
      textAnchor="middle"
    >
      {figure(value)}
    </SvgText>
  );
}

function Bar({ x, width, ink }: { x: number; width: number; ink: string }) {
  const { plateHeightMax, barThickness } = equipmentSizes;
  return (
    <Rect
      x={x}
      y={(plateHeightMax - barThickness) / 2}
      width={width}
      height={barThickness}
      rx={barThickness / 2}
      fill={ink}
    />
  );
}

/** A bar with its plates on both sides, heaviest innermost. */
function Loaded({
  testID,
  label,
  grip,
  plates,
  ink,
}: {
  testID: string;
  label: string;
  grip: number;
  plates: FfiFocusPlate[];
  ink: Ink;
}) {
  const side = plates.flatMap((plate) => Array.from({ length: plate.count }, () => plate));
  const gap = spacing.xxs;
  const sideWidth = side.reduce((sum, plate) => sum + plateSize(plate.weightKg).width + gap, 0);
  const width = 2 * (equipmentSizes.barEnd + sideWidth) + grip;
  const middle = width / 2;

  const rects = [-1, 1].flatMap((direction) => {
    let edge = middle + direction * (grip / 2);
    return side.map((plate, index) => {
      const size = plateSize(plate.weightKg);
      const x = direction > 0 ? edge + gap : edge - gap - size.width;
      edge += direction * (size.width + gap);
      const centre = equipmentSizes.plateHeightMax / 2;
      return (
        <G key={`${direction}-${index}`}>
          <Rect
            x={x}
            y={centre - size.height / 2}
            width={size.width}
            height={size.height}
            rx={layout.borderRadiusXs}
            fill={ink.metal}
          />
          <Print x={x + size.width / 2} y={centre} ink={ink.print} value={plate.displayWeight} />
        </G>
      );
    });
  });

  return (
    <Drawing testID={testID} label={label} width={width}>
      <Bar x={0} width={width} ink={ink.bar} />
      {rects}
    </Drawing>
  );
}

/** A one-piece dumbbell: two solid heads on a handle, its weight printed on each. */
function FixedDumbbell({
  testID,
  label,
  weight,
  ink,
}: {
  testID: string;
  label: string;
  weight: number;
  ink: Ink;
}) {
  const { plateHeightMin, plateHeightMax, plateWidthMax, barGrip } = equipmentSizes;
  const head = between(plateHeightMin, plateHeightMax, 0.5);
  const width = 2 * plateWidthMax + barGrip;
  return (
    <Drawing testID={testID} label={label} width={width}>
      <Bar x={plateWidthMax / 2} width={width - plateWidthMax} ink={ink.bar} />
      {[0, plateWidthMax + barGrip].map((x) => (
        <G key={x}>
          <Rect
            x={x}
            y={(plateHeightMax - head) / 2}
            width={plateWidthMax}
            height={head}
            rx={layout.borderRadiusSm}
            fill={ink.metal}
          />
          <Print x={x + plateWidthMax / 2} y={plateHeightMax / 2} ink={ink.print} value={weight} />
        </G>
      ))}
    </Drawing>
  );
}

function Kettlebell({
  testID,
  label,
  weight,
  ink,
}: {
  testID: string;
  label: string;
  weight: number;
  ink: Ink;
}) {
  const { plateHeightMax: size, barThickness } = equipmentSizes;
  const radius = size / 3;
  const middle = size / 2;
  const body = size - radius;
  const grip = barThickness / 2;
  return (
    <Drawing testID={testID} label={label} width={size}>
      <Path
        d={`M ${middle - radius / 2} ${body} V ${grip + radius / 2} Q ${middle - radius / 2} ${grip} ${middle} ${grip} Q ${middle + radius / 2} ${grip} ${middle + radius / 2} ${grip + radius / 2} V ${body}`}
        stroke={ink.bar}
        strokeWidth={barThickness}
        fill="none"
      />
      <Circle cx={middle} cy={body} r={radius} fill={ink.metal} />
      <Print x={middle} y={body} ink={ink.print} value={weight} />
    </Drawing>
  );
}

/**
 * How to make the weight of the set in hand from the athlete's own equipment: each dumbbell or the
 * bar drawn with what goes on it, under the name and weight of that bar, or the plain statement
 * that it cannot be made and what can.
 */
export function StrengthEquipmentDrawing({
  loading,
  weight,
  unit,
}: {
  loading: FfiFocusLoading;
  /** The set's weight as the athlete reads it. */
  weight: number;
  unit: FfiWeightUnit;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const ink: Ink = {
    metal: palette.textSecondary,
    bar: palette.border,
    print: palette.surfacePage,
  };
  const reading = (value: number) =>
    t(unit === FfiWeightUnit.Pound ? 'strength.recorder.weightLb' : 'strength.recorder.weightKg', {
      value: figure(value),
    });

  if (loading.kind === FfiFocusLoadingKind.Unreachable) {
    const { below, above } = loading;
    const nearest = below ?? above;
    return (
      <View testID="strength-focus-unreachable" style={styles.pieces}>
        <Text style={[styles.statement, { color: palette.textPrimary }]}>
          {t(
            loading.fromPlates
              ? 'strength.focus.platesCannotMake'
              : 'strength.focus.weightsCannotMake',
            { weight: reading(weight) }
          )}
        </Text>
        {nearest != null ? (
          <Text style={[styles.statement, { color: palette.textSecondary }]}>
            {below != null && above != null
              ? t('strength.focus.nearestTwo', { below: reading(below), above: reading(above) })
              : t('strength.focus.nearestOne', { weight: reading(nearest) })}
          </Text>
        ) : null}
      </View>
    );
  }

  const onBar =
    loading.bar != null && loading.barWeight != null
      ? t('strength.focus.onBar', {
          bar: t(BAR_NAME_KEYS[loading.bar]),
          weight: reading(loading.barWeight),
        })
      : null;
  const load =
    loading.kind === FfiFocusLoadingKind.Fixed
      ? reading(loading.weight ?? weight)
      : t('strength.focus.eachSide', {
          plates: loading.platesPerSide
            .flatMap((p) => Array.from({ length: p.count }, () => reading(p.displayWeight)))
            .join(', '),
        });
  const label = onBar ? `${onBar}. ${load}` : load;
  const grip =
    loading.bar === FfiBarKind.DumbbellHandle ? equipmentSizes.barGrip : 2 * equipmentSizes.barGrip;

  return (
    <View testID="strength-focus-equipment" style={styles.pieces}>
      {onBar ? (
        <Text
          testID="strength-focus-bar"
          style={[styles.statement, { color: palette.textPrimary }]}
        >
          {onBar}
        </Text>
      ) : null}
      {Array.from({ length: loading.pieces }, (_, index) => {
        const testID = `strength-focus-piece-${index}`;
        if (loading.kind === FfiFocusLoadingKind.Plates) {
          return (
            <Loaded
              key={index}
              testID={testID}
              label={label}
              grip={grip}
              plates={loading.platesPerSide}
              ink={ink}
            />
          );
        }
        const Piece = loading.fixed === FfiFixedKind.Kettlebell ? Kettlebell : FixedDumbbell;
        return (
          <Piece
            key={index}
            testID={testID}
            label={label}
            weight={loading.weight ?? weight}
            ink={ink}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  pieces: { alignSelf: 'stretch', alignItems: 'center', gap: spacing.sm },
  drawing: { width: '100%' },
  statement: { ...typography.bodySmall, textAlign: 'center' },
});
