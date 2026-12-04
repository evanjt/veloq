import React, { type ReactNode } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { composeAccessibilityLabel } from './accessibilityLabel';
import { ChangeChip } from './ChangeChip';
import { Row } from './Row';
import { Shimmer, SkeletonGroup } from './Shimmer';
import {
  spacing,
  themePalette,
  typography,
  colorWithOpacity,
  ink,
  stroke,
  layout,
  opacity,
} from '@/theme';
import type { TrendDirection, TrendVerdict } from '@/shared/format/trend';
import { NameText } from './NameText';

/** The activity a value was set in, as the label read names it. */
interface ValueRowActivity {
  id: string;
  name: string;
  /** Left out where the row's label already states the date. */
  date?: string;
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
}: ValueRowProps) {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);

  const body = (
    <>
      <Text style={[styles.label, { color: palette.textSecondary }]}>{label}</Text>
      <View style={styles.valueColumn} testID={testID ? `${testID}-value` : undefined}>
        <Text style={[styles.value, { color: valueColor }]}>{value}</Text>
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
              <Text style={[styles.secondary, { color: palette.textSecondary }]}>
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
            activity.date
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
                  height={typography.micro.lineHeight}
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
    borderBottomColor: colorWithOpacity(isDark ? ink.white : ink.black, opacity.tint1),
  };
}

const styles = StyleSheet.create({
  label: {
    ...typography.bodySmallBold,
    minWidth: spacing.xxl,
    flexShrink: 1,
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
  secondary: {
    ...typography.micro,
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
