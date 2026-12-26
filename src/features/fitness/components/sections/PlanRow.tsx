import React, { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { sportIcon } from '@/shared/activity/sportIcon';
import { useTheme } from '@/shared/app';
import { Icon, PressTarget, Stack, textTone, Txt } from '@/shared/ui';
import { accessibleActions, type AccessibleAction } from '@/shared/ui/accessibleActions';
import { iconSize, layout, spacing } from '@/theme';

interface PlanRowProps {
  /** The day column's text. Empty keeps the column, for a second entry on one day. */
  dayText: string;
  /** The entry's sport, drawn as its icon. None on an empty day. */
  sport?: string | undefined;
  /** What the entry is called. None on an empty day, whose row is blank to its trailing part. */
  name?: string | undefined;
  nameTestID?: string | undefined;
  /** The trailing part: a plus, a count, or the planned and done figures. */
  trailing?: ReactNode;
  onPress: () => void;
  /** A hold on the row, which opens its menu. */
  onHold?: (() => void) | undefined;
  /** What a screen reader lists for the row, the same choices the hold offers. */
  actions?: readonly AccessibleAction[] | undefined;
  testID: string;
  /** The whole row is one stop, so this says everything it shows. */
  accessibilityLabel: string;
  /** Past the dense text cap the day sits above the entry, and the trailing part below it. */
  stacked?: boolean;
}

/**
 * One row of a week of the plan, one line high: the day, the sport, what the entry is called and a
 * trailing part. The Week plan card and the Plan screen both draw their rows with it.
 */
export function PlanRow({
  dayText,
  sport,
  name,
  nameTestID,
  trailing,
  onPress,
  onHold,
  actions,
  testID,
  accessibilityLabel,
  stacked = false,
}: PlanRowProps) {
  const { isDark } = useTheme();
  const ink = textTone('secondary', isDark);

  const day = (
    <Txt role="captionBold" tone="secondary" fit style={stacked ? undefined : styles.day}>
      {dayText}
    </Txt>
  );
  const entry = (
    <>
      {sport != null ? <Icon name={sportIcon(sport).glyph} size={iconSize.sm} color={ink} /> : null}
      {name != null ? (
        <Txt
          role="body"
          numberOfLines={stacked ? undefined : 1}
          style={styles.fill}
          testID={nameTestID}
        >
          {name}
        </Txt>
      ) : (
        <View style={styles.fill} />
      )}
    </>
  );

  if (stacked) {
    return (
      // press-area: a row of the week table whose hold opens its menu, which Row does not take
      <PressTarget
        style={styles.stacked}
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        {...(onHold ? { onLongPress: onHold } : {})}
        {...accessibleActions(actions)}
      >
        {dayText !== '' ? day : null}
        <Stack row gap="sm" align="center">
          {entry}
        </Stack>
        {trailing != null ? (
          <Stack row gap="sm" justify="end">
            {trailing}
          </Stack>
        ) : null}
      </PressTarget>
    );
  }

  return (
    // press-area: a row of the week table whose hold opens its menu, which Row does not take
    <PressTarget
      style={styles.row}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      {...(onHold ? { onLongPress: onHold } : {})}
      {...accessibleActions(actions)}
    >
      {day}
      {entry}
      {trailing}
    </PressTarget>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: layout.minTapTarget,
  },
  stacked: {
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    minHeight: layout.minTapTarget,
  },
  day: { width: layout.minTapTarget + spacing.md },
  fill: { flex: 1 },
});
