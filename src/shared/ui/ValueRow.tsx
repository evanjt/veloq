import React, { useId, type ReactNode } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { composeAccessibilityLabel } from './accessibilityLabel';
import { ChangeChip } from './ChangeChip';
import { GoldShine, goldShineInk } from './GoldShine';
import { Row } from './Row';
import { Shimmer, SkeletonGroup } from './Shimmer';
import {
  spacing,
  themePalette,
  typography,
  stroke,
  layout,
  verdictColor,
  type VerdictRung,
} from '@/theme';
import type { TrendDirection, TrendVerdict } from '@/shared/format/trend';
import { NameText } from './NameText';
import { useLabelColumn } from './ValueRowGroup';

/** The activity a value was set in, as the label read names it. */
interface ValueRowActivity {
  id: string;
  name: string;
  /** Left out where the row's label already states the date. */
  date?: string;
  /** The verdict rung the date line is drawn in, the secondary ink when left out. */
  dateTone?: VerdictRung | undefined;
}

interface ValueRowProps {
  /** What the value is for: a window, a distance, a date. */
  label: string;
  value: string;
  /** A line under the value, such as the time a pace was held for. */
  secondary?: string | null;
  valueColor: string;
  /** The change against a reference, drawn as a chip under the value. */
  change?:
    { text: string; trend?: { direction: TrendDirection; verdict: TrendVerdict } } | undefined;
  /** A mark drawn under the value, such as a record badge. */
  accessory?: ReactNode;
  isLast: boolean;
  /**
   * The activity the value was set in. When known, the row states its name and
   * date and opens it from the whole row; without one the row takes no press.
   */
  activity?: ValueRowActivity | undefined;
  testID?: string | undefined;
  /** What the activity column shows when no activity is known, such as a note. */
  children?: ReactNode;
  /** The label column's width, when the row is not inside a ValueRowGroup. */
  labelWidth?: number | undefined;
  /** A value that is new: it shines and the row says so when spoken. */
  isNew?: boolean | undefined;
}

/**
 * One value in a list of values: a label, the value with a line or a change
 * under it, and the activity it came from. A list of bests, of efforts or of
 * passes draws its rows through this.
 *
 * The label and value columns size from their content rather than from a fixed
 * width, so a long time at a large system text size stays on one line, and the
 * activity column takes what is left.
 */
export function ValueRow({
  label,
  value,
  secondary,
  valueColor,
  change,
  accessory,
  isLast,
  activity,
  testID,
  children,
  labelWidth,
  isNew = false,
}: ValueRowProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const column = useLabelColumn();
  const measureId = useId();
  const width = labelWidth ?? column?.width ?? undefined;
  const palette = themePalette(isDark);
  const newInk = goldShineInk(isDark);

  const body = (
    <>
      {column ? (
        <Text
          style={[styles.label, styles.labelMeasure]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onLayout={(event) => column.report(measureId, event.nativeEvent.layout.width)}
        >
          {label}
        </Text>
      ) : null}
      <Text
        style={[
          styles.label,
          { color: palette.textSecondary },
          width !== undefined && { width, flexShrink: 0 },
        ]}
      >
        {label}
      </Text>
      <View style={styles.valueColumn} testID={testID ? `${testID}-value` : undefined}>
        {isNew ? (
          <GoldShine {...(testID ? { testID: `${testID}-shine` } : {})} style={styles.shine}>
            <Text style={[styles.value, { color: newInk }]}>{value}</Text>
          </GoldShine>
        ) : (
          <Text style={[styles.value, { color: valueColor }]}>{value}</Text>
        )}
        {secondary ? (
          <Text style={[styles.secondary, { color: palette.textSecondary }]}>{secondary}</Text>
        ) : null}
        {change ? (
          <ChangeChip
            text={change.text}
            trend={change.trend}
            isDark={isDark}
            style={styles.change}
            {...(testID ? { testID: `${testID}-change` } : {})}
          />
        ) : null}
        {accessory}
      </View>
      <View style={styles.activityColumn}>
        {activity ? (
          <>
            <NameText style={[styles.activityName, { color: palette.textPrimary }]}>
              {activity.name}
            </NameText>
            {activity.date ? (
              <Text
                style={[
                  styles.secondary,
                  {
                    color: activity.dateTone
                      ? verdictColor(activity.dateTone, isDark)
                      : palette.textSecondary,
                  },
                ]}
              >
                {activity.date}
              </Text>
            ) : null}
          </>
        ) : (
          children
        )}
      </View>
    </>
  );

  return (
    <View style={!isLast && rowBorder(isDark)}>
      {activity ? (
        <Row
          testID={testID}
          inset="none"
          behaviour="navigate"
          onPress={() => navigateTo(`/activity/${activity.id}`)}
          accessibilityLabel={composeAccessibilityLabel(
            label,
            value,
            secondary,
            activity.name,
            activity.date,
            isNew && t('common.newBest')
          )}
        >
          {body}
        </Row>
      ) : (
        <Row testID={testID} inset="none">
          {body}
        </Row>
      )}
    </View>
  );
}

/** A list of values while its read is pending, each row the height of the row it becomes. */
export function ValueRowsSkeleton({ rows, testID }: { rows: number; testID?: string }) {
  const { isDark } = useTheme();
  return (
    <SkeletonGroup {...(testID ? { testID } : {})}>
      {Array.from({ length: rows }, (_, index) => {
        const isLast = index === rows - 1;
        return (
          <View key={index} style={!isLast && rowBorder(isDark)}>
            <Row inset="none">
              <View style={styles.labelPlaceholder}>
                <Shimmer
                  height={typography.bodySmall.lineHeight}
                  borderRadius={layout.borderRadiusXs}
                />
              </View>
              <View style={styles.valueColumn}>
                <Shimmer height={typography.body.lineHeight} borderRadius={layout.borderRadiusXs} />
              </View>
              <View style={styles.activityColumn}>
                <Shimmer
                  width="70%"
                  height={typography.caption.lineHeight}
                  borderRadius={layout.borderRadiusXs}
                />
                <Shimmer
                  width="40%"
                  height={typography.caption.lineHeight}
                  borderRadius={layout.borderRadiusXs}
                  style={styles.secondaryPlaceholder}
                />
              </View>
            </Row>
          </View>
        );
      })}
    </SkeletonGroup>
  );
}

/** The hairline under every row but the last, on the theme's ground. */
function rowBorder(isDark: boolean) {
  return {
    borderBottomWidth: stroke.hairline,
    borderBottomColor: themePalette(isDark).rowDivider,
  };
}

const styles = StyleSheet.create({
  label: {
    ...typography.bodySmallBold,
    minWidth: spacing.xxl,
    flexShrink: 1,
  },
  labelMeasure: {
    position: 'absolute',
    opacity: 0,
  },
  labelPlaceholder: {
    width: spacing.xxl,
  },
  valueColumn: {
    minWidth: spacing.xxl * 2,
    flexShrink: 0,
    alignItems: 'flex-end',
  },
  value: {
    ...typography.bodyBold,
    fontVariant: ['tabular-nums'],
  },
  // Padding and the matching negative margin keep the value where it sat, so the row's size holds.
  shine: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.xs,
    marginHorizontal: -spacing.xs,
    borderRadius: layout.borderRadiusSm,
  },
  secondary: {
    ...typography.caption,
    marginTop: spacing.xxs,
    fontVariant: ['tabular-nums'],
  },
  change: {
    marginTop: spacing.xxs,
  },
  secondaryPlaceholder: {
    marginTop: spacing.xxs,
  },
  activityColumn: {
    flex: 1,
    minWidth: 0,
    marginLeft: spacing.xs,
  },
  activityName: {
    ...typography.captionBold,
  },
});
