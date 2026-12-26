/**
 * One change in a section's or a route's history: its date, its headline, at most one reason,
 * and what the change names beneath them. Both histories draw their changes with it, so a change
 * reads the same wherever it is listed.
 */

import React, { useState } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { Button, Txt } from '@/shared/ui';
import { markedRowStyle } from '@/shared/ui/Card';
import { colors, darkColors, spacing, stroke } from '@/theme';

const MAX_CHIPS = 3;

interface ChangeEventRowProps {
  isDark: boolean;
  /** The change's date, formatted. */
  date: string;
  headline: string;
  reason?: string | null | undefined;
  /** A change that moved nothing the athlete sees, drawn quieter. */
  muted?: boolean;
  /** The change the history was opened for. */
  marked?: boolean;
  /** Every change but the first has a rule above it. */
  ruled: boolean;
  testID: string;
  reasonTestID?: string | undefined;
  ref?: React.Ref<ViewInstance> | undefined;
  children?: React.ReactNode;
}

export function ChangeEventRow({
  isDark,
  date,
  headline,
  reason,
  muted = false,
  marked = false,
  ruled,
  testID,
  reasonTestID,
  ref,
  children,
}: ChangeEventRowProps) {
  return (
    <View
      ref={ref}
      accessibilityState={marked ? { selected: true } : undefined}
      style={[
        styles.event,
        marked && markedRowStyle,
        ruled && styles.eventRule,
        ruled && isDark && styles.eventRuleDark,
      ]}
      testID={testID}
    >
      <Txt role="caption" tone="secondary">
        {date}
      </Txt>
      <Txt role={muted ? 'bodySmall' : 'body'} tone={muted ? 'secondary' : 'primary'}>
        {headline}
      </Txt>
      {reason != null && (
        <Txt role="bodySmall" tone="secondary" testID={reasonTestID}>
          {reason}
        </Txt>
      )}
      {children}
    </View>
  );
}

/**
 * What a chip says: the activity's name, or the id when there is none.
 *
 * A blank name is no name. It would draw an empty chip, which is worse than
 * the id it replaced.
 */
function chipLabel(id: string, names?: Record<string, string>): string {
  const name = names?.[id]?.trim();
  return name ? name : id;
}

/** The first few activities a change was around, and a count that opens the rest in place. */
export function ActivityChips({
  ids,
  testID,
  names,
}: {
  ids: string[];
  testID: string;
  names?: Record<string, string> | undefined;
}) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? ids : ids.slice(0, MAX_CHIPS);
  const rest = ids.length - shown.length;
  return (
    <View style={styles.chips} testID={testID}>
      {shown.map((id) => (
        <Button
          key={id}
          testID={`${testID}-${id}`}
          label={chipLabel(id, names)}
          variant="secondary"
          size="sm"
          icon="map-marker-path"
          style={styles.activityChip}
          onPress={() => openDetail({ kind: 'activity', id })}
        />
      ))}
      {rest > 0 && (
        <Button
          testID={`${testID}-more`}
          label={`+${rest}`}
          accessibilityLabel={t('sectionHistory.showMoreRides', { count: rest })}
          variant="ghost"
          size="sm"
          onPress={() => setExpanded(true)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  event: {
    paddingVertical: spacing.sm,
  },
  // Between events only, so the first one has no rule above it.
  eventRule: {
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
  },
  eventRuleDark: {
    borderTopColor: darkColors.border,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  activityChip: {
    maxWidth: 160,
  },
});
