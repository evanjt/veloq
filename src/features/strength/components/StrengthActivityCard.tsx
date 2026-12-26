import React, { useState, useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ExtendedBodyPart } from 'react-native-body-highlighter';

import { useTheme, useMetricSystem, useAthlete } from '@/shared/app';
import type { FeedCard } from '@/types';
import { toActivityType } from '@/types';
import {
  ActivityCardContextMenu,
  SkylineBar,
  activityEnergyAndWeatherLabels,
  activitySecondaryStatLabels,
  SECONDARY_ROW_SLOP,
  useCardSourceName,
} from '@/features/activity';
import { SportIcon } from '@/shared/activity/SportIcon';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { formatDuration, formatRelativeDateTime, formatTemperature } from '@/shared/format/format';
import { METRIC_PRESENTATION } from '@/shared/format/metricPresentation';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  ink,
  layers,
  layout,
  mapTextShadow,
  spacing,
  typography,
  themePalette,
  opacity,
  sizes,
} from '@/theme';
import { formatWeightRounded } from '@/shared/format/weight';
import { spokenDuration } from '@/shared/format/spoken';
import {
  accessibleActions,
  composeAccessibilityLabel,
  useLargeText,
  PressTarget,
  Divider,
  Stack,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { Card } from '@/shared/ui/Card';
import { StatTile } from '@/shared/ui/StatTile';
import { contextMenuHoldIsNative } from '@/shared/ui/ContextMenu';
import { DELIBERATE_HOLD_MS } from '@/shared/ui/holdDurations';
import { navigateTo } from '@/shared/app/navigation';
import { NameText } from '@/shared/ui/NameText';
import { StrengthCardBodies } from './StrengthCardBodies';
import { Txt } from '@/shared/ui/Txt';
import { CARD_HEIGHT } from '@/features/activity/light';

/** Aggregated muscle/exercise data for a strength activity */
export interface StrengthCardData {
  muscles: ExtendedBodyPart[];
  exerciseCount: number;
  setCount: number;
  /** Total weight lifted (kg). 0 if no weight data. */
  totalWeight: number;
}

interface StrengthActivityCardProps {
  activity: FeedCard;
  strengthData: StrengthCardData;
}

/**
 * Card variant for WeightTraining activities.
 * Displays muscle-group body diagram, exercise/set counts, and total weight.
 *
 * Rendered by ActivityCard when the activity is a WeightTraining type AND
 * strength data has loaded. Otherwise ActivityCard falls back to the default
 * compact/map card variants.
 */
function StrengthActivityCardInner({ activity, strengthData }: StrengthActivityCardProps) {
  const { t } = useTranslation();
  const { data: athlete } = useAthlete();
  const bodyGender = athlete?.sex === 'F' ? 'female' : 'male';
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const isMetric = useMetricSystem();
  const [menuVisible, setMenuVisible] = useState(false);
  // Past the dense cap the text outgrows the fixed panel, so the name, the
  // diagram and the stats stack in flow and the panel grows with them.
  const largeText = useLargeText();
  const sourceName = useCardSourceName(activity.source);
  const averageHeartRate = activity.avgHr;
  const averagePower = activity.avgPower;

  const handlePress = useCallback(() => {
    navigateTo(`/activity/${activity.id}`);
  }, [activity.id]);

  const handleLongPress = useCallback(() => {
    setMenuVisible(true);
  }, []);

  // The hold sits inside the card's one element, so a screen reader reaches it here.
  const cardActions = useMemo(
    () =>
      accessibleActions([
        {
          name: 'longpress',
          label: t('activity.moreActions'),
          run: handleLongPress,
        },
      ]),
    [handleLongPress, t]
  );

  // A body with no sport falls back to Other in every helper, as it always has.
  const sport = toActivityType(activity.sportType);
  const activityColor = sportMarkColour(sport, isDark);

  const compactTextColor = isDark ? darkColors.textPrimary : colors.textPrimary;
  const compactMutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  const compactDividerColor = isDark
    ? darkColors.border
    : colorWithOpacity(ink.black, opacity.tint2);

  const secondaryStatsRow = (
    <View testID={`activity-card-${activity.id}-secondary-stats`} style={styles.secondaryRow}>
      {/* A second touch area for the card's own press. The card's label speaks
          these stats, so a screen reader never reaches this. */}
      {/* press-area: the card's second touch area over its secondary stats */}
      <PressTarget
        onPress={handlePress}
        accessible={false}
        accessibilityRole="none"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        hitSlop={SECONDARY_ROW_SLOP}
        style={styles.secondaryStats}
      >
        {!!activity.trainingLoad && (
          <Stack row gap="xs">
            <Icon
              name={METRIC_PRESENTATION.load.icon}
              size={iconSize.sm}
              color={palette.actionPrimary}
            />
            <Txt style={[styles.secondaryStatValue, { color: compactMutedColor }]}>
              {METRIC_PRESENTATION.load.format(activity.trainingLoad)}
            </Txt>
          </Stack>
        )}
        {averageHeartRate ? (
          <Stack row gap="xs">
            <Icon
              name={METRIC_PRESENTATION.heartRate.icon}
              size={iconSize.sm}
              color={colors.errorText}
            />
            <Txt style={[styles.secondaryStatValue, { color: compactMutedColor }]}>
              {METRIC_PRESENTATION.heartRate.format(averageHeartRate)}
            </Txt>
          </Stack>
        ) : null}
        {averagePower ? (
          <Stack row gap="xs">
            <Icon
              name={METRIC_PRESENTATION.power.icon}
              size={iconSize.sm}
              color={isDark ? darkColors.warningText : colors.warningText}
            />
            <Txt style={[styles.secondaryStatValue, { color: compactMutedColor }]}>
              {METRIC_PRESENTATION.power.format(averagePower)}
            </Txt>
          </Stack>
        ) : null}
        {!!activity.calories && (
          <Stack row gap="xs">
            <Icon
              name={METRIC_PRESENTATION.energy.icon}
              size={iconSize.sm}
              color={isDark ? darkColors.successText : colors.successText}
            />
            <Txt style={[styles.secondaryStatValue, { color: compactMutedColor }]}>
              {METRIC_PRESENTATION.energy.format(activity.calories)}
            </Txt>
          </Stack>
        )}
        {activity.hasWeather && activity.averageWeatherTemp != null ? (
          <Stack row gap="xs">
            <Icon name="weather-partly-cloudy" size={iconSize.sm} color={colors.actionLink} />
            <Txt style={[styles.secondaryStatValue, { color: compactMutedColor }]}>
              {formatTemperature(activity.averageWeatherTemp, isMetric)}
            </Txt>
          </Stack>
        ) : null}
      </PressTarget>
    </View>
  );

  return (
    <ActivityCardContextMenu
      visible={menuVisible}
      onDismiss={() => setMenuVisible(false)}
      activity={activity}
      hasMap={false}
    >
      <View style={styles.cardWrapper}>
        <Card variant="raised" padding="none">
          <View
            style={[
              largeText ? styles.flowPanel : styles.strengthPanel,
              isDark && styles.strengthPanelDark,
            ]}
          >
            {/* Press overlay */}
            {/* press-area: the card's press overlay */}
            <PressTarget
              testID={`activity-card-${activity.id}`}
              onPress={handlePress}
              onLongPress={contextMenuHoldIsNative() ? undefined : handleLongPress}
              delayLongPress={DELIBERATE_HOLD_MS}
              style={styles.pressableOverlay}
              accessibilityRole="button"
              accessibilityLabel={composeAccessibilityLabel(
                activity.name,
                formatRelativeDateTime(activity.startDateLocal),
                sourceName,
                `${t('strength.durationLabel')}: ${spokenDuration(activity.movingTime)}`,
                `${t('activityDetail.exercises')}: ${strengthData.exerciseCount}`,
                `${t('strength.setsLabel')}: ${strengthData.setCount}`,
                strengthData.totalWeight > 0 &&
                  `${t('strength.totalLabel')}: ${formatWeightRounded(strengthData.totalWeight, isMetric)}`,
                ...activitySecondaryStatLabels(activity, isMetric, t),
                ...activityEnergyAndWeatherLabels(activity, isMetric, t)
              )}
              {...cardActions}
            />

            {/* Top: icon + name + date */}
            <View
              testID={`activity-card-${activity.id}-header`}
              style={largeText ? styles.flowHeader : styles.topOverlay}
              pointerEvents="none"
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Stack row>
                <View style={[styles.iconContainer, { backgroundColor: activityColor }]}>
                  <SportIcon
                    type={sport}
                    size={iconSize.sm}
                    color={colors.textOnFill}
                    ground={activityColor}
                  />
                </View>
                <View style={styles.overlayTitleColumn}>
                  <NameText
                    style={[
                      styles.overlayName,
                      {
                        color: compactTextColor,
                        textShadowColor: 'transparent',
                      },
                    ]}
                  >
                    {activity.name}
                  </NameText>
                  <Txt
                    style={[
                      styles.overlayDateSubtitle,
                      {
                        color: compactMutedColor,
                        textShadowColor: 'transparent',
                      },
                    ]}
                  >
                    {[formatRelativeDateTime(activity.startDateLocal), sourceName]
                      .filter(Boolean)
                      .join(' · ')}
                  </Txt>
                </View>
              </Stack>
            </View>

            {/* Center: body diagrams + stats */}
            <View
              style={largeText ? styles.flowCenter : styles.strengthCenter}
              pointerEvents="none"
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Stack row>
                <StrengthCardBodies
                  testID={`activity-card-${activity.id}-bodies`}
                  muscles={strengthData.muscles}
                  gender={bodyGender}
                  scale={0.38}
                />
              </Stack>
              <View style={styles.strengthStats}>
                <StatTile
                  testID={`activity-card-${activity.id}-stat-duration`}
                  size="sm"
                  accessible={false}
                  label={t('strength.durationLabel')}
                  value={formatDuration(activity.movingTime ?? NaN)}
                />
                <StatTile
                  testID={`activity-card-${activity.id}-stat-volume`}
                  size="sm"
                  accessible={false}
                  label={`${t('activityDetail.exercises')} / ${t('strength.setsLabel')}`}
                  value={`${strengthData.exerciseCount} / ${strengthData.setCount}`}
                />
                {strengthData.totalWeight > 0 && (
                  <StatTile
                    testID={`activity-card-${activity.id}-stat-weight`}
                    size="sm"
                    accessible={false}
                    label={t('strength.totalLabel')}
                    value={formatWeightRounded(strengthData.totalWeight, isMetric)}
                  />
                )}
              </View>
            </View>

            {/* Bottom: secondary stats. Like the feed card's band, it sits above the
              press overlay with box-none, so its row takes the tap and opens the
              activity. */}
            <View
              testID={`activity-card-${activity.id}-bottom`}
              style={largeText ? styles.flowBottom : styles.strengthBottom}
              pointerEvents="box-none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {activity.skyline ? (
                <SkylineBar skyline={activity.skyline} isDark={isDark} />
              ) : (
                <Divider style={[styles.dividerLine, { backgroundColor: compactDividerColor }]} />
              )}
              {secondaryStatsRow}
            </View>
          </View>
        </Card>
      </View>
    </ActivityCardContextMenu>
  );
}

export const StrengthActivityCard = React.memo(StrengthActivityCardInner);

// The header sits over the press overlay so its own controls take the tap.
// The layer scale has no rung between raised and sticky.
const ABOVE_PRESS_OVERLAY = layers.raised + 1;

const styles = StyleSheet.create({
  cardWrapper: {
    marginHorizontal: spacing.smPlus,
    marginBottom: spacing.smPlus,
  },
  strengthPanel: {
    position: 'relative',
    height: CARD_HEIGHT,
    backgroundColor: colors.fillNeutral,
  },
  flowPanel: {
    backgroundColor: colors.fillNeutral,
  },
  flowHeader: {
    paddingTop: spacing.smPlus,
    paddingHorizontal: spacing.smPlus,
    paddingBottom: spacing.sm,
    zIndex: ABOVE_PRESS_OVERLAY,
  },
  flowCenter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.smPlus,
    paddingVertical: spacing.sm,
  },
  strengthPanelDark: {
    backgroundColor: darkColors.surfaceInput,
  },
  strengthCenter: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.smPlus,
  },
  strengthStats: {
    gap: spacing.sm,
  },
  strengthBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: ABOVE_PRESS_OVERLAY,
  },
  flowBottom: {
    zIndex: ABOVE_PRESS_OVERLAY,
  },
  pressableOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: layers.raised,
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingTop: spacing.smPlus,
    paddingHorizontal: spacing.smPlus,
    paddingBottom: spacing.lg,
    zIndex: ABOVE_PRESS_OVERLAY,
  },
  iconContainer: {
    width: sizes.iconTile,
    height: sizes.iconTile,
    borderRadius: layout.borderRadiusSm,
    justifyContent: 'center',
    alignItems: 'center',
  },
  overlayTitleColumn: {
    flex: 1,
    marginLeft: spacing.sm,
  },
  overlayName: {
    ...typography.cardTitle,
    ...mapTextShadow,
  },
  overlayDateSubtitle: {
    ...typography.caption,
    marginTop: spacing.xxs,
    ...mapTextShadow,
  },
  dividerLine: {
    marginHorizontal: spacing.smPlus,
  },
  secondaryRow: {
    paddingTop: spacing.xxs,
    paddingBottom: spacing.sm,
  },
  secondaryStats: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.smPlus,
    gap: spacing.smPlus,
  },
  secondaryStatValue: {
    ...typography.captionBold,
  },
});
