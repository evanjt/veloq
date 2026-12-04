/**
 * A list row for something drawn as a track: its line, its name, a meta line and a count.
 *
 * The sections and routes lists each drew this row with their own placeholder,
 * meta text, proximity tag and count cell, in both themes, so the two tabs
 * could drift apart a style at a time. This is the one row: the track preview
 * or a placeholder glyph on the same ground, the name with whatever marks it,
 * the meta line in the caption role, the distance from the athlete as a tag
 * only when it is known, and the count badge before the chevron. Its skeleton
 * stands in the same containers.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';

import { useTheme } from '@/shared/app';
import { iconSize, layout, opacity, spacing, themePalette } from '@/theme';

import { Badge } from './Badge';
import { Card } from './Card';
import { Icon, type IconName } from './Icon';
import { NameText } from './NameText';
import { Shimmer, SkeletonLine } from './Shimmer';
import { TrackPreview, type NormalisedPoint } from './TrackPreview';
import type { AccessibleAction } from './accessibleActions';
import { ROW_PREVIEW_HEIGHT, ROW_PREVIEW_WIDTH, rowContainers } from './trackRowLayout';

interface TrackRowCount {
  value: number;
  /** The count in words, which the badge is read as. */
  label: string;
  icon: IconName;
  testID?: string;
}

interface TrackRowProps {
  /** The name; an unnamed track draws none. */
  name: string | undefined;
  /** The preview's points, already normalised; fewer than two draws the placeholder. */
  points: NormalisedPoint[];
  /** The glyph on the empty preview. */
  placeholderIcon: IconName;
  /** Marks after the name: a pin, a record, a trend, the sports. */
  nameMarks?: React.ReactNode;
  /** The meta line's leading items, `TrackMetaText` for plain text. */
  meta?: React.ReactNode;
  /** The distance from the athlete, formatted; null or absent when it is not known. */
  proximity?: string | null | undefined;
  /** Items after the proximity tag: a type badge, a state, a match. */
  badges?: React.ReactNode;
  count: TrackRowCount;
  chevron?: 'right' | 'down';
  onPress: () => void;
  accessibilityLabel: string;
  actions?: readonly AccessibleAction[] | undefined;
  /** Names the row's outer container. */
  testID?: string;
  /** Names the pressable card. */
  pressTestID?: string;
}

export function TrackRow({
  name,
  points,
  placeholderIcon,
  nameMarks,
  meta,
  proximity,
  badges,
  count,
  chevron = 'right',
  onPress,
  accessibilityLabel,
  actions,
  testID,
  pressTestID,
}: TrackRowProps) {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);

  return (
    <View style={rowContainers.wrapper} {...(testID ? { testID } : {})}>
      <Card
        variant="flat"
        padding="sm"
        style={rowContainers.card}
        {...(pressTestID ? { testID: pressTestID } : {})}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        actions={actions}
      >
        <View style={rowContainers.previewBox} pointerEvents="none">
          {points.length > 1 ? (
            <TrackPreview points={points} isDark={isDark} />
          ) : (
            <View
              style={[
                styles.previewPlaceholder,
                { backgroundColor: isDark ? opacity.overlayDark.light : opacity.overlay.subtle },
              ]}
            >
              <Icon name={placeholderIcon} size={iconSize.md} color={palette.iconMuted} />
            </View>
          )}
        </View>

        <View style={rowContainers.infoContainer}>
          <View style={rowContainers.nameRow}>
            <NameText style={[rowContainers.name, { color: palette.textPrimary }]}>{name}</NameText>
            {nameMarks}
          </View>
          <View style={rowContainers.metaRow}>
            {meta}
            {proximity ? (
              <TrackMetaTag
                icon="map-marker-distance"
                testID={testIdFor(pressTestID ?? testID, 'proximity')}
              >
                {proximity}
              </TrackMetaTag>
            ) : null}
            {badges}
          </View>
        </View>

        <View style={styles.countCell}>
          <Badge
            tone="count"
            icon={count.icon}
            text={count.value}
            label={count.label}
            isDark={isDark}
            {...(count.testID ? { testID: count.testID } : {})}
          />
          <Icon
            name={chevron === 'right' ? 'chevron-right' : 'chevron-down'}
            size={iconSize.sm}
            color={palette.iconSecondary}
          />
        </View>
      </Card>
    </View>
  );
}

function testIdFor(base: string | undefined, part: string): string | undefined {
  return base ? `${base}-${part}` : undefined;
}

/** A plain item of a track row's meta line. */
export function TrackMetaText({ children }: { children: React.ReactNode }) {
  const { isDark } = useTheme();
  return (
    <Text style={[rowContainers.metaText, { color: themePalette(isDark).textSecondary }]}>
      {children}
    </Text>
  );
}

/** A meta item led by a small glyph, such as the climb with its direction or the distance from the athlete. */
export function TrackMetaTag({
  icon,
  testID,
  children,
}: {
  icon: IconName;
  testID?: string | undefined;
  children: React.ReactNode;
}) {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  return (
    <View style={styles.tag} testID={testID}>
      <Icon name={icon} size={iconSize.xs} color={palette.textSecondary} />
      <Text style={[rowContainers.metaText, { color: palette.textSecondary }]}>{children}</Text>
    </View>
  );
}

/** The blocks of one track row still to come, in the row's own containers. */
export function TrackRowSkeleton() {
  return (
    <View testID="row-skeleton" style={rowContainers.wrapper}>
      <Card variant="flat" padding="sm" style={rowContainers.card}>
        <View testID="row-skeleton-preview" style={rowContainers.previewBox}>
          <Shimmer
            width={ROW_PREVIEW_WIDTH}
            height={ROW_PREVIEW_HEIGHT}
            borderRadius={layout.borderRadiusXs}
          />
        </View>
        <View style={rowContainers.infoContainer}>
          <View style={rowContainers.nameRow}>
            <SkeletonLine text={rowContainers.name} width="60%" />
          </View>
          <View style={rowContainers.metaRow}>
            <SkeletonLine text={rowContainers.metaText} width="40%" />
          </View>
        </View>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  previewPlaceholder: {
    width: ROW_PREVIEW_WIDTH,
    height: ROW_PREVIEW_HEIGHT,
    borderRadius: layout.borderRadiusXs,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  countCell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
});
