import React, { memo, type ReactNode, type RefObject } from 'react';
import {
  Animated,
  ScrollView,
  View,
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
  controlHeight,
  darkColors,
  iconSize,
  slopToMinTapTarget,
  spacing,
  themePalette,
} from '@/theme';
import { ICON_BUTTON_GAP, IconButton, PressTarget } from '@/shared/ui';
import { Card } from '@/shared/ui/Card';
import { Stack } from '@/shared/ui/Stack';
import { Txt, textStyle } from '@/shared/ui/Txt';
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
  /** What the value says, for a screen reader, when the bare value alone does not say it */
  label?: string | undefined;
}

export interface MapPopupEffort {
  testID: string;
  label: string;
  /** The time, then the attempt's name and date */
  value: string;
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
  /** Lines under the stats, each a labelled effort the page behind the card leads with */
  efforts?: MapPopupEffort[];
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
  efforts,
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
    <Animated.View testID={testID} style={[styles.popup, style]} pointerEvents="auto">
      <Card variant="floating" elevation="modal" padding="compact">
        <ScrollView showsVerticalScrollIndicator={false} bounces={false}>
          <View style={styles.body}>
            {/* press-area: the popup body, which opens the details of what it names */}
            <PressTarget
              testID={viewDetails?.testID}
              onPress={viewDetails?.onPress}
              disabled={!viewDetails}
              accessibilityRole={viewDetails ? 'button' : undefined}
              accessibilityLabel={viewDetails ? t('maps.viewDetailsFor', { title }) : undefined}
              ripple="over"
              hitSlop={PRESS_SLOP}
              style={styles.press}
            >
              <Stack row>
                <View testID="map-popup-title-block" style={styles.info}>
                  <View style={styles.titleLine}>
                    {/* The shape of NameText, on react-native's Text so the focus ref reaches the native node. */}
                    <Txt
                      ref={titleRef}
                      testID={titleTestID}
                      style={textStyle('bodyBold', 'primary', isDark)}
                      numberOfLines={2}
                      ellipsizeMode="tail"
                      accessibilityLabel={title}
                    >
                      {title}
                    </Txt>
                    {subtitle ? (
                      <Txt role="caption" tone="secondary" style={styles.subtitle}>
                        {subtitle}
                      </Txt>
                    ) : null}
                  </View>
                  {/* A glyph-fact row, not a stat block: the glyph names the fact and the value is a phrase that names itself, so there is no label-value pair for StatTile. */}
                  <View testID="map-popup-stats" style={styles.stats}>
                    {stats.map((stat) => (
                      <Stack key={stat.key} row gap="xs">
                        {stat.renderIcon
                          ? stat.renderIcon(ink)
                          : stat.icon && <Icon name={stat.icon} size={iconSize.md} color={ink} />}
                        {stat.value !== undefined && (
                          <Txt role="caption" tone="secondary" accessibilityLabel={stat.label}>
                            {stat.value}
                          </Txt>
                        )}
                      </Stack>
                    ))}
                  </View>
                  {efforts?.map((effort) => (
                    <Txt key={effort.testID} testID={effort.testID} role="caption" tone="secondary">
                      {`${effort.label}: ${effort.value}`}
                    </Txt>
                  ))}
                </View>
                {viewDetails ? (
                  <View style={styles.chevron}>
                    <Icon name="chevron-right" size={iconSize.md} color={ink} />
                  </View>
                ) : null}
              </Stack>
            </PressTarget>
            <View testID="map-popup-header" style={styles.actions}>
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
          </View>
        </ScrollView>
      </Card>
    </Animated.View>
  );
});

const PRESS_SLOP = slopToMinTapTarget(controlHeight.button);

const styles = StyleSheet.create({
  popup: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
  },
  body: {
    position: 'relative',
  },
  press: {
    minHeight: controlHeight.button,
  },
  info: {
    flex: 1,
    paddingRight: iconSize.md + spacing.sm,
  },
  // Fit and close, and the gap between them, sit on the title line.
  titleLine: {
    paddingRight: controlHeight.button * 2 + ICON_BUTTON_GAP - iconSize.md - spacing.sm,
  },
  chevron: {
    position: 'absolute',
    right: 0,
    bottom: 0,
  },
  actions: {
    position: 'absolute',
    top: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: ICON_BUTTON_GAP,
  },
  subtitle: {
    marginTop: spacing.xxs,
  },
  stats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.md,
    paddingTop: spacing.xs,
  },
});
