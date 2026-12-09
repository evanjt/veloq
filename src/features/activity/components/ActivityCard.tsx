import { useDrawnMapStyle } from '@/features/maps';
import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme, useMetricSystem } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import type { FeedCard } from '@/types';
import type { FfiLayoutBlock } from 'veloqrs';
import { toActivityType } from '@/types';
import { SportIcon } from '@/shared/activity/SportIcon';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { formatRelativeDateTime, formatPrGap } from '@/shared/format/format';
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
  opacity,
  slopToMinTapTarget,
  spacing,
  typography,
  themePalette,
  sizes,
} from '@/theme';
import { useMapPreferences } from '@/features/settings';
import { type TerrainSnapshotWebViewRef } from '@/features/maps';
import { ActivityMapPreview } from './ActivityMapPreview';
import type { PreviewTrack } from '@/features/home';
import { ActivityCardContextMenu } from './ActivityCardContextMenu';
import { ActivitySyncFailureChip } from './ActivitySyncFailure';
import { ActivityStubAction } from './ActivityStubAction';
import { useRetryActivitySync } from '../hooks/useRetryActivitySync';
import { SkylineBar } from './SkylineBar';
import { cardPrimaryStats, cardStatOrder } from '../lib/cardPrimaryStats';
import { StrengthActivityCard, type StrengthCardData } from '@/features/strength';
import { debug } from '@/shared/debug/debug';
import { rowIsUnchanged } from '@/shared/ui/rowMemo';
import { prefetchActivityDetailData } from '../hooks/useActivityDetailData';
import {
  accessibleActions,
  composeAccessibilityLabel,
  useLargeText,
  PressTarget,
  HeroStatsRow,
  Divider,
} from '@/shared/ui';
import { Stack, stackStyle } from '@/shared/ui/Stack';
import { Icon } from '@/shared/ui/Icon';
import { Badge, BADGE_HEIGHT } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { contextMenuHoldIsNative } from '@/shared/ui/ContextMenu';
import { activityCardA11yLabel, routeChipSpeech } from '../lib/activityCardA11yLabel';
import { freshLoginTimeline } from '@/shared/debug/freshLoginTimeline';

import {
  CARD_HEIGHT,
  SECONDARY_ROW_SLOP,
  cardContainers,
} from '@/features/activity/lib/cardLayout';
import { DELIBERATE_HOLD_MS } from '@/shared/ui/holdDurations';
import { navigateTo } from '@/shared/app/navigation';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { layoutBlockLabels } from '@/shared/app/layoutBlockLabels';
import { NameText } from '@/shared/ui/NameText';
import { FitText } from '@/shared/ui/FitText';

const log = debug.create('ActivityCard');

interface ActivityCardProps {
  activity: FeedCard;
  index?: number | undefined;
  /** Ref to the shared snapshot WebView for 3D terrain previews */
  snapshotRef?: React.RefObject<TerrainSnapshotWebViewRef | null> | undefined;
  /** Pre-fetched GPS track from startup data */
  startupTrack?: PreviewTrack | undefined;
  /** Whether snapshot WebView workers are ready */
  snapshotReady?: boolean | undefined;
  /** What a strength card paints, from the feed's one batched read. Absent draws an ordinary card. */
  strengthData?: StrengthCardData | undefined;
  /**
   * The stats along the primary row as the feed's engine read arranged them,
   * hidden ones included. Absent draws distance, time and climb.
   */
  statLayout?: readonly FfiLayoutBlock[] | undefined;
  /** Called once the athlete changed the stats, so the feed reads the new layout. */
  onStatLayoutChanged?: (() => void) | undefined;
  /** Forces re-render when theme changes (enableFreeze suppresses useColorScheme updates) */
  colorScheme?: boolean | undefined;
  /** Section highlights for this activity (PRs, trends) from batch FFI query */
  sectionHighlights?:
    | {
        sectionName: string;
        isPr: boolean;
        trend: number; // -1=slower, 0=neutral, 1=faster vs preceding avg
        startIndex: number;
        endIndex: number;
      }[]
    | undefined;
  /** Route highlight for this activity (trend, PR) */
  routeHighlight?:
    | {
        routeName: string;
        isPr: boolean;
        trend: number; // -1=slower, 0=neutral, 1=faster
        timeDeltaSeconds?: number | null | undefined;
        prImprovementSeconds?: number | null | undefined;
      }
    | undefined;
}

// White text theme (used on any dark/satellite map, or dark theme + light map)
const WHITE_TEXT = {
  text: ink.white,
  textSecondary: colorWithOpacity(ink.white, opacity.strong),
  dot: colorWithOpacity(ink.white, opacity.disabled),
  divider: colorWithOpacity(ink.white, opacity.tint2),
  secondaryText: colorWithOpacity(ink.white, opacity.strong),
  shadow: colorWithOpacity(ink.black, opacity.strong),
};

// Dark text theme (only for light theme + light map)
const DARK_TEXT = {
  text: colors.textPrimary,
  textSecondary: colors.textSecondary,
  dot: colorWithOpacity(ink.black, opacity.tint4),
  divider: colorWithOpacity(ink.black, opacity.tint2),
  secondaryText: colors.textSecondary,
  shadow: colorWithOpacity(ink.white, opacity.strong),
};

// Gradient + text combos driven by app theme x map style
const GRADIENT = {
  // Light theme + light map: white wash blends into light UI
  lightLight: {
    top: [
      colorWithOpacity(ink.white, opacity.solid),
      colorWithOpacity(ink.white, opacity.disabled),
      'transparent',
    ] as const,
    bottom: [
      'transparent',
      colorWithOpacity(ink.white, opacity.pressed),
      colorWithOpacity(ink.white, opacity.solid),
    ] as const,
    ...DARK_TEXT,
  },
  // Light theme + dark map: subtle scrim, map already provides contrast
  lightDark: {
    top: [
      colorWithOpacity(ink.black, opacity.disabled),
      colorWithOpacity(ink.black, opacity.tint3),
      'transparent',
    ] as const,
    bottom: [
      'transparent',
      colorWithOpacity(ink.black, opacity.tint4),
      colorWithOpacity(ink.black, opacity.disabled),
    ] as const,
    ...WHITE_TEXT,
  },
  // Dark theme + light map: strong dark scrim to blend into dark UI
  darkLight: {
    top: [
      colorWithOpacity(ink.black, opacity.pressed),
      colorWithOpacity(ink.black, opacity.tint4),
      'transparent',
    ] as const,
    bottom: [
      'transparent',
      colorWithOpacity(ink.black, opacity.dim),
      colorWithOpacity(ink.black, opacity.pressed),
    ] as const,
    ...WHITE_TEXT,
  },
  // Dark theme + dark map: subtle scrim, everything already dark
  darkDark: {
    top: [
      colorWithOpacity(ink.black, opacity.disabled),
      colorWithOpacity(ink.black, opacity.tint3),
      'transparent',
    ] as const,
    bottom: [
      'transparent',
      colorWithOpacity(ink.black, opacity.tint4),
      colorWithOpacity(ink.black, opacity.pressed),
    ] as const,
    ...WHITE_TEXT,
  },
};

function getGradientTheme(isDark: boolean, mapStyle: string) {
  const isMapDark = mapStyle === 'dark' || mapStyle === 'satellite';
  if (isDark) return isMapDark ? GRADIENT.darkDark : GRADIENT.darkLight;
  return isMapDark ? GRADIENT.lightDark : GRADIENT.lightLight;
}

export const ActivityCard = React.memo(
  function ActivityCard({
    activity,
    index,
    snapshotRef,
    startupTrack,
    snapshotReady,
    sectionHighlights,
    routeHighlight,
    strengthData,
    statLayout,
    onStatLayoutChanged,
  }: ActivityCardProps) {
    // Log actual function body execution (not useEffect which is deferred)
    if (__DEV__ && (index ?? 0) < 3) {
      log.log(`  🃏 ActivityCard[${index}] BODY executing (${activity.sportType})`);
    }
    const { t } = useTranslation();
    const { isDark } = useTheme();
    const palette = themePalette(isDark);
    const isMetric = useMetricSystem();
    const [menuVisible, setMenuVisible] = useState(false);
    const largeText = useLargeText();
    const averageHeartRate = activity.avgHr;
    const averagePower = activity.avgPower;
    useEffect(() => {
      freshLoginTimeline.mark('firstCard');
    }, []);

    // The detail bundle is read here rather than after the push animation, so
    // the screen paints with it on its first render.
    const openActivity = useCallback(
      (tab?: 'routes' | 'sections') => {
        prefetchActivityDetailData(activity.id);
        navigateTo(`/activity/${activity.id}${tab ? `?tab=${tab}` : ''}`);
      },
      [activity.id]
    );

    const handlePress = useCallback(() => openActivity(), [openActivity]);
    const { retry: retrySync, retrying: retryingSync } = useRetryActivitySync(activity.id);
    const syncFailed = !!activity.syncFailure;

    const handleLongPress = useCallback(() => {
      setMenuVisible(true);
    }, []);

    // Every feed card draws the same stats, so the editor opened from one arranges them all.
    const editStats = useMemo(() => {
      if (!statLayout) return undefined;
      return () => {
        void openLayoutSheet({
          screen: 'feed_card',
          title: t('layout.editCardStats'),
          blocks: statLayout,
          labels: layoutBlockLabels('feed_card', t),
        }).then((changed) => {
          if (changed) onStatLayoutChanged?.();
        });
      };
    }, [statLayout, onStatLayoutChanged, t]);

    const showsRouteChip =
      !!routeHighlight &&
      (routeHighlight.isPr ||
        (routeHighlight.timeDeltaSeconds != null && routeHighlight.timeDeltaSeconds > 0));
    const showsSectionChip = !!sectionHighlights && sectionHighlights.length > 0;

    // The chips and the hold sit inside the card's one element, so a screen
    // reader reaches them here.
    const cardActions = useMemo(
      () =>
        accessibleActions([
          ...(showsRouteChip
            ? [
                {
                  name: 'openRoute',
                  label: t('activityDetail.tabs.route'),
                  run: () => openActivity('routes'),
                },
              ]
            : []),
          ...(showsSectionChip
            ? [
                {
                  name: 'openSections',
                  label: t('activityDetail.tabs.sections'),
                  run: () => openActivity('sections'),
                },
              ]
            : []),
          ...(syncFailed
            ? [
                {
                  name: 'retrySync',
                  label: composeAccessibilityLabel(
                    t('activity.syncFailed.title'),
                    t('common.retry')
                  ),
                  run: retrySync,
                },
              ]
            : []),
          {
            name: 'longpress',
            label: t('activity.moreActions'),
            run: handleLongPress,
          },
        ]),
      [showsRouteChip, showsSectionChip, syncFailed, openActivity, retrySync, handleLongPress, t]
    );

    const { getStyleForActivity } = useMapPreferences();
    // A body with no sport falls back to Other in every helper, as it always has.
    const sport = toActivityType(activity.sportType);
    const activityColor = sportMarkColour(sport, isDark);
    const mapStyle = useDrawnMapStyle(
      getStyleForActivity(sport, activity.id),
      activity.imagerySharp
    );
    const theme = getGradientTheme(isDark, mapStyle);
    const hasGpsData = activity.hasGps;

    const compactTextColor = isDark ? darkColors.textPrimary : colors.textPrimary;
    const compactMutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;
    const compactDotColor = isDark
      ? colorWithOpacity(ink.white, opacity.tint4)
      : colorWithOpacity(ink.black, opacity.tint4);
    const compactDividerColor = isDark
      ? darkColors.border
      : colorWithOpacity(ink.black, opacity.tint2);
    // Text on the card's own surface, where nothing behind it needs a shadow.
    const surfaceText = {
      text: compactTextColor,
      textSecondary: compactMutedColor,
      dot: compactDotColor,
      divider: compactDividerColor,
      secondaryText: compactMutedColor,
      shadow: 'transparent',
    };

    // Shared secondary stats row used by both compact and full card. It does not
    // scroll: a sideways pan here would take a diagonal swipe in the feed.
    const secondaryStatsRow = (textColor: string) => (
      <View testID={`activity-card-${activity.id}-secondary-stats`} style={styles.secondaryRow}>
        {/* A second touch area for the card's own press. The card's label speaks
            these stats, so a screen reader never reaches this. */}
        {/* press-area: the card's second touch area over its secondary stats */}
        <PressTarget
          accessible={false}
          accessibilityRole="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          onPress={handlePress}
          hitSlop={SECONDARY_ROW_SLOP}
          style={styles.secondaryStats}
        >
          {!!activity.trainingLoad && (
            <View style={styles.secondaryStat}>
              <Icon
                name={METRIC_PRESENTATION.load.icon}
                size={iconSize.sm}
                color={palette.actionPrimary}
              />
              <FitText
                testID={`activity-card-${activity.id}-load`}
                style={[styles.secondaryStatValue, { color: textColor }]}
              >
                {METRIC_PRESENTATION.load.format(activity.trainingLoad)}
              </FitText>
            </View>
          )}
          {averageHeartRate ? (
            <View style={styles.secondaryStat}>
              <Icon
                name={METRIC_PRESENTATION.heartRate.icon}
                size={iconSize.sm}
                color={colors.errorText}
              />
              <FitText
                testID={`activity-card-${activity.id}-heart-rate`}
                style={[styles.secondaryStatValue, { color: textColor }]}
              >
                {METRIC_PRESENTATION.heartRate.format(averageHeartRate)}
              </FitText>
            </View>
          ) : null}
          {averagePower ? (
            <View style={styles.secondaryStat}>
              <Icon
                name={METRIC_PRESENTATION.power.icon}
                size={iconSize.sm}
                color={isDark ? darkColors.warningText : colors.warningText}
              />
              <FitText
                testID={`activity-card-${activity.id}-power`}
                style={[styles.secondaryStatValue, { color: textColor }]}
              >
                {METRIC_PRESENTATION.power.format(averagePower)}
              </FitText>
            </View>
          ) : null}
        </PressTarget>
      </View>
    );

    const sectionCounts = {
      prs: sectionHighlights?.filter((h) => h.isPr).length ?? 0,
      faster: sectionHighlights?.filter((h) => h.trend === 1 && !h.isPr).length ?? 0,
      slower: sectionHighlights?.filter((h) => h.trend === -1 && !h.isPr).length ?? 0,
    };

    const menuIsNative = contextMenuHoldIsNative();
    // The menu a hold opens wraps the card it belongs to, compact or full, and
    // offers map controls only on the card that draws a map.
    const withMenu = (card: React.ReactElement, hasMap: boolean) => {
      const menu = (
        <ActivityCardContextMenu
          visible={menuVisible}
          onDismiss={() => setMenuVisible(false)}
          activity={activity}
          hasMap={hasMap}
          onEditStats={editStats}
        >
          {card}
        </ActivityCardContextMenu>
      );
      if (!menuIsNative) return menu;
      return (
        <View>
          {menu}
          {/* An automation driver lists nothing drawn under the system menu's
              link, so the card's id is carried by an inert view over its frame. */}
          <View
            testID={`activity-card-${activity.id}`}
            style={cardContainers.idMarker}
            pointerEvents="none"
          />
        </View>
      );
    };
    const onHold = menuIsNative ? undefined : handleLongPress;
    const pressTargetId = menuIsNative ? undefined : `activity-card-${activity.id}`;

    // The feed reads every strength card's summary in one engine call and hands
    // each card its own.
    const isStrength = activity.sportType === 'WeightTraining';

    if (isStrength && strengthData) {
      return <StrengthActivityCard activity={activity} strengthData={strengthData} />;
    }

    const stats = cardPrimaryStats(activity, isMetric);
    const statOrder = cardStatOrder(statLayout);
    // The card speaks its own stats, so the labels here are never read.
    const primaryStatEntries = statOrder.map((name) => {
      const text = stats[name];
      return text != null ? { text, label: text } : null;
    });
    const primaryStatTestIDs = statOrder.map((name) => `activity-card-${activity.id}-${name}`);
    const syncFailureChip = syncFailed ? (
      <ActivitySyncFailureChip
        activityId={activity.id}
        retrying={retryingSync}
        onRetry={retrySync}
      />
    ) : null;

    // Compact card for activities without GPS data
    if (!hasGpsData) {
      return withMenu(
        <View style={cardContainers.wrapper}>
          {/* press-area: the card's press target around its content */}
          <PressTarget
            testID={pressTargetId}
            onPress={handlePress}
            onLongPress={onHold}
            delayLongPress={DELIBERATE_HOLD_MS}
            accessibilityRole="button"
            accessibilityLabel={activityCardA11yLabel({ activity, isMetric, statOrder }, t)}
            {...cardActions}
            ripple="over"
          >
            <Card variant="raised" padding="none" testID={`activity-card-${activity.id}-container`}>
              {/* Read through the card's own label, so the name is heard once. */}
              <View
                style={styles.compactContent}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {/* Header: icon + name/date stacked + no-map indicator */}
                <Stack row>
                  <View style={[styles.iconContainer, { backgroundColor: activityColor }]}>
                    <SportIcon
                      type={sport}
                      size={iconSize.sm}
                      color={colors.textOnFill}
                      ground={activityColor}
                    />
                  </View>
                  <View style={styles.compactTitleColumn}>
                    <Stack row>
                      <NameText style={[styles.compactName, { color: compactTextColor }]}>
                        {activity.name}
                      </NameText>
                      <Icon
                        name="map-marker-off"
                        size={iconSize.sm}
                        color={compactMutedColor}
                        style={styles.compactNoMapIcon}
                      />
                    </Stack>
                    <FitText style={[styles.compactDateSubtitle, { color: compactMutedColor }]}>
                      {formatRelativeDateTime(activity.startDateLocal)}
                    </FitText>
                    {syncFailureChip}
                  </View>
                </Stack>

                {/* Primary stats */}
                <View style={styles.compactPrimaryRow}>
                  <HeroStatsRow
                    spokenByParent
                    stats={primaryStatEntries}
                    statTestIDs={primaryStatTestIDs}
                    style={styles.primaryStats}
                    statStyle={[styles.compactStatValue, { color: compactTextColor }]}
                    dividerStyle={[styles.statDot, { color: compactDotColor }]}
                  />
                </View>

                {/* Skyline bar or divider */}
                {activity.skylineChartBytes ? (
                  <SkylineBar skylineBytes={activity.skylineChartBytes} isDark={isDark} />
                ) : (
                  <Divider style={[styles.dividerLine, { backgroundColor: compactDividerColor }]} />
                )}

                {/* Secondary stats */}
                {secondaryStatsRow(compactMutedColor)}
              </View>
            </Card>
          </PressTarget>
          <ActivityStubAction activityId={activity.id} verdict={activity.stub} />
        </View>,
        false
      );
    }

    // Past the dense cap the text outgrows any fixed box, so the name sits above
    // the map and the stats below it, on the card's own surface, and the card
    // grows with them. Below the cap both ride the full-bleed map over its scrims.
    const textTheme = largeText ? surfaceText : theme;

    const cardLabel = activityCardA11yLabel(
      {
        activity,
        isMetric,
        sectionHighlights,
        routeHighlight,
        statOrder,
      },
      t
    );

    const routeChip =
      routeHighlight && showsRouteChip ? (
        // press-area: a chip that carries a route name and its own speech
        <PressTarget
          accessibilityRole="button"
          accessibilityLabel={composeAccessibilityLabel(
            t('activityDetail.tabs.route'),
            routeHighlight.routeName,
            routeChipSpeech(routeHighlight, t)
          )}
          testID={`activity-card-${activity.id}-route-chip`}
          onPress={() => openActivity('routes')}
          hitSlop={CHIP_SLOP}
          style={[styles.routeChip, largeText && styles.flowRouteChip]}
        >
          {routeHighlight.isPr ? (
            <Badge
              tone="record"
              icon="trophy"
              text={t('activity.prBadge')}
              isDark={isDark}
              testID={`activity-card-${activity.id}-route-badge`}
            />
          ) : routeHighlight.timeDeltaSeconds != null ? (
            <Badge
              tone="negative"
              text={formatPrGap(routeHighlight.timeDeltaSeconds)}
              isDark={isDark}
              testID={`activity-card-${activity.id}-route-badge`}
            />
          ) : null}
        </PressTarget>
      ) : null;

    // Sport icon + name/date stacked, with the route trend beside them over the
    // map and under them in flow.
    const header = (
      <>
        <Stack row pointerEvents="box-none" testID={`activity-card-${activity.id}-title-row`}>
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
                { color: textTheme.text, textShadowColor: textTheme.shadow },
              ]}
            >
              {activity.name}
            </NameText>
            <FitText
              style={[
                styles.overlayDateSubtitle,
                {
                  color: textTheme.textSecondary,
                  textShadowColor: textTheme.shadow,
                },
              ]}
            >
              {formatRelativeDateTime(activity.startDateLocal)}
            </FitText>
            {syncFailureChip}
          </View>
          {largeText ? null : routeChip}
        </Stack>
        {largeText ? routeChip : null}
      </>
    );

    // All stats unified: the primary row, the zone strip and the secondary row.
    const statsBlock = (
      <>
        {/* Primary stats: a second touch area for the card's own press,
              spoken in the card's label. The section chip inside is
              reached through the card's actions. */}
        {/* press-area: the card's primary stats row */}
        <PressTarget
          accessible={false}
          accessibilityRole="none"
          accessibilityLabel={cardLabel}
          onPress={handlePress}
          style={[styles.primaryRow, largeText && styles.flowPrimaryRow]}
        >
          <HeroStatsRow
            spokenByParent
            fit={largeText}
            stats={primaryStatEntries}
            statTestIDs={primaryStatTestIDs}
            style={[styles.primaryStats, largeText && styles.flowPrimaryStats]}
            statStyle={[
              styles.primaryStatValue,
              { color: textTheme.text, textShadowColor: textTheme.shadow },
            ]}
            dividerStyle={[styles.statDot, { color: textTheme.dot }]}
          />
          {/* Right column: section trend indicators + PR counts. */}
          {showsSectionChip ? (
            <View style={[styles.rightColumn, largeText && styles.flowRightColumn]}>
              {sectionHighlights && showsSectionChip ? (
                // press-area: a chip that carries section counts
                <PressTarget
                  accessibilityRole="button"
                  accessibilityLabel={composeAccessibilityLabel(
                    t('activityDetail.tabs.sections'),
                    sectionCounts.prs > 0 && t('a11y.prs', { n: sectionCounts.prs }),
                    sectionCounts.faster > 0 && t('a11y.faster', { n: sectionCounts.faster }),
                    sectionCounts.slower > 0 && t('a11y.slower', { n: sectionCounts.slower })
                  )}
                  testID={`activity-card-${activity.id}-section-chip`}
                  onPress={() => openActivity('sections')}
                  hitSlop={CHIP_SLOP}
                  style={TREND_BADGE}
                >
                  {(() => {
                    const { faster: improving, slower: declining, prs: prCount } = sectionCounts;
                    return (
                      <>
                        {prCount > 0 && (
                          <Badge
                            tone="record"
                            icon="trophy"
                            text={prCount}
                            isDark={isDark}
                            testID={`activity-card-${activity.id}-pr-pill`}
                          />
                        )}
                        {improving > 0 && (
                          <Badge
                            tone="positive"
                            icon="trending-up"
                            text={improving}
                            isDark={isDark}
                            testID={`activity-card-${activity.id}-improving-pill`}
                          />
                        )}
                        {declining > 0 && (
                          <Badge
                            tone="negative"
                            icon="trending-down"
                            text={declining}
                            isDark={isDark}
                            testID={`activity-card-${activity.id}-declining-pill`}
                          />
                        )}
                      </>
                    );
                  })()}
                </PressTarget>
              ) : null}
            </View>
          ) : null}
        </PressTarget>
        {activity.skylineChartBytes ? (
          <SkylineBar skylineBytes={activity.skylineChartBytes} isDark={isDark} />
        ) : (
          <Divider style={[styles.dividerLine, { backgroundColor: textTheme.divider }]} />
        )}
        {secondaryStatsRow(textTheme.secondaryText)}
      </>
    );

    const mapPreview = (
      <ActivityMapPreview
        activity={activity}
        height={CARD_HEIGHT}
        index={index}
        snapshotRef={snapshotRef}
        snapshotReady={snapshotReady}
        startupTrack={startupTrack}
      />
    );

    // Tap and hold for the whole card. The name and the stats sit above it so
    // their own chips take the tap, and a press anywhere else lands here.
    const pressOverlay = (
      // press-area: the card's press overlay
      <PressTarget
        testID={pressTargetId}
        onPress={handlePress}
        onLongPress={onHold}
        delayLongPress={DELIBERATE_HOLD_MS}
        style={styles.pressableOverlay}
        accessibilityRole="button"
        accessibilityLabel={cardLabel}
        {...cardActions}
      />
    );

    if (largeText) {
      return withMenu(
        <View style={cardContainers.wrapper}>
          <Card variant="raised" padding="none" testID={`activity-card-${activity.id}-container`}>
            <View style={styles.flowContainer}>
              {pressOverlay}
              {/* Read through the overlay's label and actions, so the name is heard once. */}
              <View
                testID={`activity-card-${activity.id}-header`}
                style={styles.flowHeader}
                pointerEvents="box-none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {header}
              </View>
              <View style={styles.flowMap}>{mapPreview}</View>
              <View
                testID="activity-card-bottom"
                style={styles.flowBottom}
                pointerEvents="box-none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {statsBlock}
              </View>
            </View>
          </Card>
        </View>,
        true
      );
    }

    return withMenu(
      <View style={cardContainers.wrapper}>
        <Card variant="raised" padding="none" testID={`activity-card-${activity.id}-container`}>
          <View style={cardContainers.map}>
            {mapPreview}
            {pressOverlay}

            {/* Top gradient. Read through the overlay's label and actions, so
                the name is heard once. */}
            <LinearGradient
              testID={`activity-card-${activity.id}-header`}
              colors={theme.top as [string, string, string]}
              style={styles.topOverlay}
              pointerEvents="box-none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {header}
            </LinearGradient>

            <View
              testID="activity-card-bottom"
              style={styles.bottomSection}
              pointerEvents="box-none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <LinearGradient
                colors={theme.bottom as [string, string, string]}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
              />
              {statsBlock}
            </View>
          </View>
        </Card>
      </View>,
      true
    );
  },
  (prev, next) =>
    rowIsUnchanged(
      {
        record: prev.activity,
        extras: [
          prev.index,
          prev.startupTrack,
          prev.colorScheme,
          prev.snapshotReady,
          prev.sectionHighlights,
          prev.routeHighlight,
          prev.strengthData,
          prev.statLayout,
          prev.onStatLayoutChanged,
        ],
      },
      {
        record: next.activity,
        extras: [
          next.index,
          next.startupTrack,
          next.colorScheme,
          next.snapshotReady,
          next.sectionHighlights,
          next.routeHighlight,
          next.strengthData,
          next.statLayout,
          next.onStatLayoutChanged,
        ],
      }
    )
);

// The chips sit on the card, which is its own press target, so the slop only
// lifts their height and leaves the card's area beside them alone.
const CHIP_SLOP = slopToMinTapTarget(BADGE_HEIGHT.md);

// The header and footer sit over the press overlay so their own controls take
// the tap. The layer scale has no rung between raised and sticky.
const ABOVE_PRESS_OVERLAY = layers.raised + 1;

const TREND_BADGE = stackStyle({ row: true, gap: 'xs' });

const styles = StyleSheet.create({
  // Past the dense cap: name, map and stats stacked in the card's flow.
  flowContainer: {
    position: 'relative',
  },
  flowHeader: {
    paddingTop: spacing.smPlus,
    paddingHorizontal: spacing.smPlus,
    paddingBottom: spacing.sm,
    zIndex: ABOVE_PRESS_OVERLAY,
  },
  flowMap: {
    height: CARD_HEIGHT,
  },
  flowBottom: {
    paddingTop: spacing.xs,
    zIndex: ABOVE_PRESS_OVERLAY,
  },
  flowRouteChip: {
    alignSelf: 'flex-start',
    marginLeft: 0,
    marginTop: spacing.xs,
  },
  flowPrimaryRow: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    paddingTop: 0,
  },
  flowPrimaryStats: {
    flexWrap: 'wrap',
  },
  flowRightColumn: {
    alignItems: 'flex-start',
    marginLeft: 0,
    marginTop: spacing.xxs,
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
  // The title column gives up the width, so the chip's time is never cut.
  routeChip: {
    marginLeft: spacing.sm,
    flexShrink: 0,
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
  bottomSection: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: ABOVE_PRESS_OVERLAY,
  },
  primaryRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.smPlus,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxs,
  },
  rightColumn: {
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: spacing.xxs,
    marginLeft: spacing.sm,
    flexShrink: 1,
  },
  primaryStats: {
    alignItems: 'baseline',
    marginTop: 0,
    flexWrap: 'nowrap',
  },
  primaryStatValue: {
    ...typography.bodyBold,
    ...mapTextShadow,
  },
  statDot: {
    ...typography.body,
    marginHorizontal: spacing.xsPlus,
  },
  dividerLine: {
    marginHorizontal: spacing.smPlus,
  },
  secondaryRow: {
    // The record button floats over the feed's bottom right; the row ends short of it.
    marginRight: layout.recordFabSize + spacing.xl,
    paddingTop: spacing.xxs,
    paddingBottom: spacing.sm,
  },
  secondaryStats: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.smPlus,
    gap: spacing.smPlus,
  },
  secondaryStat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    // Lets a value shrink to its share of the row, where it would otherwise overflow.
    flexShrink: 1,
  },
  secondaryStatValue: {
    ...typography.captionBold,
  },
  compactContent: {
    padding: spacing.smPlus,
  },
  compactTitleColumn: {
    flex: 1,
    marginLeft: spacing.sm,
  },
  compactName: {
    ...typography.cardTitle,
    flex: 1,
  },
  compactNoMapIcon: {
    marginLeft: spacing.xsPlus,
  },
  compactDateSubtitle: {
    ...typography.caption,
    marginTop: spacing.xxs,
  },
  compactPrimaryRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingTop: spacing.xsPlus,
    paddingBottom: spacing.xxs,
  },
  compactStatValue: {
    ...typography.bodyBold,
  },
});
