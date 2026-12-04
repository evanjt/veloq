import React, { memo, type ReactNode, type RefObject } from 'react';
import {
  Animated,
  ScrollView,
  View,
  Text,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
  type TextInstance,
} from 'react-native';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  raised,
  spacing,
  typography,
  themePalette,
} from '@/theme';
import { Button, ICON_BUTTON_GAP, IconButton } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { FIT_GLYPH } from '@/features/maps/lib/mapGlyphs';

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

/** The size every stat glyph is drawn at */

interface MapPopupStat {
  key: string;
  /** A glyph name, drawn in the neutral ink every stat shares */
  icon?: IconName;
  /** Drawn instead of `icon` when the stat needs more than one glyph */
  renderIcon?: (color: string) => ReactNode;
  value?: string;
}

interface MapPopupAction {
  testID: string;
  onPress: () => void;
}

interface MapPopupProps {
  testID: string;
  titleTestID: string;
  closeTestID: string;
  titleRef: RefObject<TextInstance | null>;
  title: string;
  subtitle?: string;
  stats: MapPopupStat[];
  closeLabel: string;
  onClose: () => void;
  viewDetails?: MapPopupAction | undefined;
  zoom?: (MapPopupAction & { label: string }) | undefined;
  /** Placement and any entry animation the caller runs, on an animated host */
  style?: Animated.WithAnimatedValue<StyleProp<ViewStyle>>;
}

/**
 * The card the regional map shows for a tapped activity, section or route: a
 * title, a subtitle, a row of stats and the same actions in the same order.
 */
export const MapPopup = memo(function MapPopup({
  testID,
  titleTestID,
  closeTestID,
  titleRef,
  title,
  subtitle,
  stats,
  closeLabel,
  onClose,
  viewDetails,
  zoom,
  style,
}: MapPopupProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const ink = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <Animated.View
      testID={testID}
      style={[
        styles.popup,
        { backgroundColor: palette.surfaceRaised },
        raised('modal', isDark),
        style,
      ]}
      pointerEvents="auto"
    >
      <ScrollView showsVerticalScrollIndicator={false} bounces={false}>
        <View testID="map-popup-header" style={styles.header}>
          <View testID="map-popup-title-block" style={styles.info}>
            {/* The shape of NameText, on react-native's Text so the focus ref reaches the native node. */}
            <Text
              ref={titleRef}
              testID={titleTestID}
              style={[styles.title, isDark && styles.titleDark]}
              numberOfLines={2}
              ellipsizeMode="tail"
              accessibilityLabel={title}
            >
              {title}
            </Text>
            {subtitle ? (
              <Text style={[styles.subtitle, isDark && styles.subtitleDark]}>{subtitle}</Text>
            ) : null}
          </View>
          {viewDetails ? (
            <Button
              testID={viewDetails.testID}
              onPress={viewDetails.onPress}
              label={t('maps.viewDetails')}
              variant="ghost"
              size="sm"
              icon="chevron-right"
              style={styles.viewDetails}
            />
          ) : null}
          {zoom ? (
            <IconButton
              testID={zoom.testID}
              onPress={zoom.onPress}
              variant="ghost"
              accessibilityLabel={zoom.label}
            >
              <Icon name={FIT_GLYPH} size={iconSize.lg} color={palette.actionPrimary} />
            </IconButton>
          ) : null}
          <IconButton
            testID={closeTestID}
            onPress={onClose}
            variant="ghost"
            accessibilityLabel={closeLabel}
          >
            <Icon name="close" size={iconSize.lg} color={ink} />
          </IconButton>
        </View>

        {/* A glyph-fact row, not a stat block: the glyph names the fact and the value is a phrase that names itself, so there is no label-value pair for StatTile. */}
        <View testID="map-popup-stats" style={styles.stats}>
          {stats.map((stat) => (
            <View key={stat.key} style={styles.stat}>
              {stat.renderIcon
                ? stat.renderIcon(ink)
                : stat.icon && <Icon name={stat.icon} size={iconSize.md} color={ink} />}
              {stat.value !== undefined && (
                <Text style={[styles.statValue, isDark && styles.statValueDark]}>{stat.value}</Text>
              )}
            </View>
          ))}
        </View>
      </ScrollView>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  popup: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    borderRadius: layout.borderRadius,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: ICON_BUTTON_GAP,
    marginBottom: spacing.xsPlus,
  },
  info: {
    flex: 1,
    minWidth: '50%',
    marginRight: spacing.sm,
  },
  // The title and date keep half the row. When the action at its natural width
  // does not fit beside them it wraps to a second line instead of breaking a word.
  viewDetails: {
    maxWidth: '100%',
  },
  title: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  titleDark: {
    color: darkColors.textPrimary,
  },
  subtitle: {
    fontSize: typography.label.fontSize,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
  subtitleDark: {
    color: darkColors.textSecondary,
  },
  stats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xsPlus,
  },
  stat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  statValue: {
    ...typography.badge,
    color: colors.textPrimary,
  },
  statValueDark: {
    color: darkColors.textPrimary,
  },
});
