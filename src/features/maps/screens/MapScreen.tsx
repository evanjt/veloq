import { useTabFirstFrame } from '@/shared/debug/tabSwitchTiming';
import React, { useState, useMemo, useEffect, useRef, useDeferredValue, useCallback } from 'react';
import {
  View,
  StyleSheet,
  Keyboard,
  Platform,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import {
  DEFAULT_MAP_PERIOD,
  filterSheetBodyTakesDrag,
  filterSheetFootCover,
  filterSheetKeyboardLift,
  filterSheetPadding,
  filterSheetMaxHeight,
  filterSheetStops,
  getPeriodStart,
  MapEmptyState,
  mapDistanceBandOf,
  mapDistanceOptions,
  mapDistanceValue,
  MapNameSearch,
  type MapPeriod,
  PERIOD_OPTIONS,
  periodSelectLabelKey,
  RegionalMapView,
  SHEET_FOOT_PADDING_TOP,
  SHEET_FOOT_SLOP,
  SHEET_HANDLE_HEIGHT,
  SHEET_HANDLE_ROW_HEIGHT,
  SHEET_HANDLE_ROW_PADDING,
  sportChipOrder,
  SyncProgressBanner,
  useEngineMapActivities,
  useHeatmapPreference,
} from '@/features/maps';
import type { RegionalMapViewProps } from '../components/RegionalMapView';
import { mapStatusLine, resolveFocusActivityId } from '@/features/maps';
import { useActivityPreview } from '@/features/activity/light';
import {
  ComponentErrorBoundary,
  ErrorState,
  useBottomClearance,
  Shimmer,
  Button,
  SelectButton,
  TextLink,
  PressTarget,
} from '@/shared/ui';
import { Stack } from '@/shared/ui/Stack';
import { useFootCover } from '@/shared/ui/bottomPills';
import { useInScreenSheet } from '@/shared/ui/InScreenSheet';
import { MapSheetCreditLine } from '@/shared/ui/MapSheetCreditLine';
import { useMapSheetCreditStore } from '@/shared/app/mapSheetCredit';
import { logScreenRender } from '@/shared/debug/renderTimer';
import { useActivityBoundsCache } from '@/features/activity';
import { useTheme, useMetricSystem } from '@/shared/app';
import { MapDistanceBand } from 'veloqrs';
import {
  colors,
  colorWithOpacity,
  darkColors,
  ink,
  layers,
  layout,
  spacing,
  typography,
  opacity,
  SHEET_CORNER_RADIUS,
} from '@/theme';
import { SportChipRow } from '@/shared/ui/SportChipRow';
import {
  groupTypesByCategory,
  isSportFamily,
  SPORT_FAMILY_LABELS,
  SPORT_FAMILY_MEMBERS,
  type SportFamily,
} from '@/shared/activity/sportCategories';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { StagedPage } from '@/shared/ui/StagedPage';
import { formatMonthYear } from '@/shared/format/format';
import { openHistoryRange, useHistoryRangeOffered } from '@/shared/app/historyRange';
import { Txt } from '@/shared/ui/Txt';

// Stable date references: a new Date() in the component body would change the
// useEngineMapActivities memo key on every render and re-run the read.
const ALL_TIME_END = new Date('2099-12-31');

const MAX_SEARCH_RESULTS = 5;

/**
 * The frame the map page mounts on. The first visit commits the screen and its
 * sheet over the map's background, and the map with its WebView a frame later.
 */
const MAP_STAGE = 1;

interface MapScreenProps {
  /**
   * The routes feature's preview hooks and section switch, and the settings feature's jobs mark,
   * which the maps feature cannot import.
   */
  useRoutePreview: NonNullable<RegionalMapViewProps['useRoutePreview']>;
  useSectionPreview: NonNullable<RegionalMapViewProps['useSectionPreview']>;
  useJobsMark: NonNullable<RegionalMapViewProps['useJobsMark']>;
  sectionsEnabled: boolean;
}

function MapScreenContent({
  useRoutePreview,
  useSectionPreview,
  useJobsMark,
  sectionsEnabled,
}: MapScreenProps) {
  const historyRangeOffered = useHistoryRangeOffered();
  useTabFirstFrame('/map');
  // Performance timing
  const perfEndRef = useRef<(() => void) | null>(null);
  perfEndRef.current = logScreenRender('MapScreen');
  useEffect(() => {
    perfEndRef.current?.();
  });

  const { t } = useTranslation();
  const { isDark } = useTheme();
  const bottomClearance = useBottomClearance();
  const isMetric = useMetricSystem();

  // The map reports its credit as the style and viewport change. It is published to the credit
  // line in the sheet, its only reader, so a new credit does not re-render the map.
  const handleAttributionChange = useCallback((text: string) => {
    useMapSheetCreditStore.getState().set(MAP_TAB_CREDIT_KEY, text);
  }, []);
  useEffect(() => () => useMapSheetCreditStore.getState().clear(MAP_TAB_CREDIT_KEY), []);
  // The sheet's height moves on the UI thread with the finger and its settling, and the credit
  // line inside it moves with the sheet's frame. The height it last settled on is React state, which the bottom
  // pills and the map's popups read, so they move when the sheet settles.
  const [handleRowHeight, setHandleRowHeight] = useState(0);
  const [loweredRows, setLoweredRows] = useState(0);
  const [raisedRows, setRaisedRows] = useState(0);
  const [detailHeight, setDetailHeight] = useState(0);
  // The credit line sits inside the sheet under its handle, so the measured height of the line
  // is part of the sheet's stops and of its settled height, and the clearances below read it there.
  const [creditHeight, setCreditHeight] = useState(0);
  // The bottom pills rise over the sheet while the tab is in front.
  const pillClearance = useBottomClearance({ insetTaken: false });
  const focused = useIsFocused();
  // The raised sheet stops under the map's top controls and its filters scroll past that.
  const { top: insetTop, bottom: insetBottom } = useSafeAreaInsets();
  const [screenHeight, setScreenHeight] = useState(0);
  const handleScreenLayout = useCallback((event: LayoutChangeEvent) => {
    setScreenHeight(event.nativeEvent.layout.height);
  }, []);
  // The keyboard comes up over the foot of the screen with the name search in the raised sheet.
  // The window keeps its size on both platforms, so the sheet lifts onto the keyboard's top and
  // reaches up to the top controls while it is up, which keeps the field above it.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const keyboardLift = filterSheetKeyboardLift(Platform.OS, keyboardHeight, insetBottom);
  const sheetMaxHeight = filterSheetMaxHeight(screenHeight, insetTop, keyboardLift);

  // Get sync state from engine cache
  const { isReady, cacheStats } = useActivityBoundsCache();
  const oldestSyncedDate = cacheStats.oldestDate;
  const newestSyncedDate = cacheStats.newestDate;

  // Filter state. The chosen sports keep the order they were chosen in, which their chips lead with.
  const [selectedCategories, setSelectedCategories] = useState<SportFamily[]>([]);
  const [period, setPeriod] = useState<MapPeriod>(DEFAULT_MAP_PERIOD);
  const [distanceFilter, setDistanceFilter] = useState<MapDistanceBand>(MapDistanceBand.All);
  const [nameNeedle, setNameNeedle] = useState('');
  // The field shows each keystroke at once. The map reads the needle in a render React
  // defers behind it, and a keystroke that lands first replaces that render.
  const searchedNeedle = useDeferredValue(nameNeedle);
  const [focusActivityId, setFocusActivityId] = useState<string | undefined>(undefined);
  const [resultsOpen, setResultsOpen] = useState(false);
  // The filter sheet opens lowered, the sport chips and the period alone over the map.
  const [sheetExpanded, setSheetExpanded] = useState(false);
  // The causes and the range under the count line, open after a tap on it.
  const [statusOpen, setStatusOpen] = useState(false);

  // Lowered the sheet shows the handle, the rows under it and the foot line, raised it adds the
  // rows below the first ones. Nothing is placed before the lowered rows are measured.
  const sheetPadding = filterSheetPadding(bottomClearance, keyboardLift);
  const sheetMeasured = loweredRows > 0;
  const { lowered: loweredHeight, raised: raisedHeight } = filterSheetStops(
    handleRowHeight + creditHeight + loweredRows + detailHeight + sheetPadding,
    raisedRows,
    sheetMaxHeight
  );
  // At the raised stop under the top controls a vertical drag over the filters scrolls them, and
  // only the handle moves the sheet.
  const filtersScroll = sheetExpanded && raisedHeight < loweredHeight + raisedRows;
  const filtersRef = useRef<ScrollViewInstance>(null);
  // The filter list's offset on the UI thread, which decides whether a downward drag on it moves
  // the sheet or is left to the list.
  const filtersOffset = useSharedValue(0);
  const filtersScrolled = useAnimatedScrollHandler((event) => {
    filtersOffset.value = event.contentOffset.y;
  });

  // The sheet's height moves on the UI thread with the finger and its settling, and the credit
  // line inside it moves with the sheet's frame. The bottom pills and the map's popups read the
  // height it last settled on, so they move when the sheet settles.
  const {
    style: sheetStyle,
    settledHeight,
    drag: sheetDrag,
  } = useInScreenSheet({
    measured: sheetMeasured,
    lowered: loweredHeight,
    raised: raisedHeight,
    expanded: sheetExpanded,
    onExpandedChange: setSheetExpanded,
  });
  useFootCover('mapSheet', focused ? filterSheetFootCover(settledHeight, pillClearance) : null);

  // A lowered sheet shows its first rows, so filters scrolled at the raised stop go back to the top.
  useEffect(() => {
    if (!sheetExpanded) filtersRef.current?.scrollTo({ y: 0, animated: true });
  }, [sheetExpanded]);

  // Memoize period start date to keep reference stable across renders
  const periodStart = useMemo(() => getPeriodStart(period), [period]);

  const showRoutes = useHeatmapPreference((s) => s.routesVisible);
  const showSections = useHeatmapPreference((s) => s.sectionsVisible);

  const selectedTypes = useMemo(
    () => new Set(selectedCategories.flatMap((category) => SPORT_FAMILY_MEMBERS[category])),
    [selectedCategories]
  );
  const selectedCategorySet = useMemo(() => new Set(selectedCategories), [selectedCategories]);

  const {
    activities: displayActivities,
    availableTypes,
    categoryCounts,
    totalCount,
    unmapped,
    routeCount,
    routeLines,
    sectionCount,
    sections,
    sectionsGeoJSON,
    emptyReason,
    isError: isMapReadError,
    error: mapReadError,
    refetch: refetchMapRead,
  } = useEngineMapActivities({
    startDate: periodStart,
    endDate: ALL_TIME_END,
    selectedTypes,
    distanceBand: distanceFilter,
    isMetric,
    nameNeedle: searchedNeedle,
    showRoutes,
    showSections,
    sectionsEnabled,
    enabled: isReady,
  });

  const {
    activity: selectActivityId,
    section: selectSectionId,
    focus: linkedFocusId,
  } = useLocalSearchParams<{
    activity?: string;
    section?: string;
    focus?: string;
  }>();

  // Format synced date range for display
  const dateRangeLabel = useMemo(() => {
    if (!oldestSyncedDate || !newestSyncedDate) return '';
    return `${formatMonthYear(oldestSyncedDate)} – ${formatMonthYear(newestSyncedDate)}`;
  }, [oldestSyncedDate, newestSyncedDate]);

  // The count line on the sheet's foot, with the causes it names behind a tap. The whole sentence
  // is what a screen reader reads for the map.
  const mapStatus = mapStatusLine(
    {
      totalCount,
      mapped: displayActivities.length,
      unmapped,
      dateRange: dateRangeLabel,
    },
    t
  );

  // The engine counts chips before sport and distance filters, so they stay put.
  const categorySorted = useMemo(() => {
    const groups = groupTypesByCategory(availableTypes);
    const counts = new Map(categoryCounts.map(({ category, count }) => [category, count]));
    return sportChipOrder(
      Array.from(groups.keys()).map((category) => ({
        category,
        count: counts.get(category) ?? 0,
      })),
      selectedCategories
    );
  }, [availableTypes, categoryCounts, selectedCategories]);

  // The sports the map draws: those in the window, narrowed to the chosen ones.
  const keyCategories = useMemo(
    () =>
      categorySorted
        .filter(
          ({ category, count }) =>
            count > 0 && (selectedCategorySet.size === 0 || selectedCategorySet.has(category))
        )
        .map(({ category }) => category),
    [categorySorted, selectedCategorySet]
  );

  const changeNeedle = (text: string) => {
    setNameNeedle(text);
    setFocusActivityId(undefined);
    setResultsOpen(text.trim().length > 0);
  };

  // The chosen activity is shown on the map, so the keyboard goes and the sheet lowers over it.
  const chooseResult = (id: string) => {
    Keyboard.dismiss();
    setResultsOpen(false);
    setSheetExpanded(false);
    setFocusActivityId(id);
  };

  const results = resultsOpen ? displayActivities.slice(0, MAX_SEARCH_RESULTS) : [];

  // The distance band chosen, named as its list draws it.
  const distanceOptions = mapDistanceOptions(isMetric, t);
  const distanceFilterNames = distanceOptions
    .filter(
      ({ value }) =>
        distanceFilter !== MapDistanceBand.All && value === mapDistanceValue(distanceFilter)
    )
    .map(({ label }) => label);
  // The lowered sheet shows the sport chips and the period, so it names the distance and the
  // typed name it hides.
  const typedNeedle = nameNeedle.trim();
  const hiddenFilterNames = typedNeedle
    ? [...distanceFilterNames, typedNeedle]
    : distanceFilterNames;

  const clearHiddenFilters = () => {
    setDistanceFilter(MapDistanceBand.All);
    changeNeedle('');
  };

  const clearFilters = () => {
    setSelectedCategories([]);
    clearHiddenFilters();
  };

  const toggleCategory = (key: string) => {
    if (!isSportFamily(key)) return;
    const category = key;
    setSelectedCategories((previous) =>
      previous.includes(category)
        ? previous.filter((chosen) => chosen !== category)
        : [...previous, category]
    );
  };

  // A drag on the filter list is the body's: once the list scrolls it moves the sheet only when
  // it is at its top and the drag goes down, and otherwise the list takes the drag.
  const bodyClaims = (translationY: number) => {
    'worklet';
    return !filtersScroll || filterSheetBodyTakesDrag(filtersOffset.value, translationY);
  };
  const handleDrag = sheetDrag('map-filter-handle-drag');
  // The filter list scrolls on the native gesture, and the body drag runs beside it.
  const filtersNative = Gesture.Native();
  const filtersDrag = Gesture.Simultaneous(sheetDrag('map-filter-drag', bodyClaims), filtersNative);

  // A failed map read is named over the map and its sheet rather than taking
  // the tab away, so the period and filters stay to retry from.
  const mapReadFailure = isMapReadError ? (
    <ErrorState
      variant="inline"
      error={mapReadError}
      onRetry={refetchMapRead}
      testID="map-activities-failed"
    />
  ) : null;

  // Show loading state if not ready
  if (!isReady) {
    return (
      <View
        testID="map-screen"
        style={[styles.loadingContainer, isDark && styles.loadingContainerDark]}
      >
        <Shimmer width="100%" height={220} style={styles.loadingShimmer} />
        <Txt style={[styles.loadingText, isDark && styles.loadingTextDark]}>
          {t('mapScreen.loadingActivities')}
        </Txt>
        {mapReadFailure}
        <View style={styles.loadingBannerContainer}>
          <SyncProgressBanner visible={focused} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container} testID="map-screen" onLayout={handleScreenLayout}>
      {/* Main map view, a frame after the screen and its sheet on the first visit */}
      <StagedPage last={MAP_STAGE}>
        {(stage) =>
          stage < MAP_STAGE ? null : (
            <ComponentErrorBoundary part="map" debugName="Map">
              {/* map-screen also sits on the loading branch and before the map
                  page mounts, so a flow that needs the map waits on this. It
                  fills the page beneath the map and is never collapsed, since
                  Android drops an empty view and a flow never sees one with
                  no area. */}
              <View
                testID="regional-map-ready"
                collapsable={false}
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
              />
              <RegionalMapView
                useRoutePreview={useRoutePreview}
                useSectionPreview={useSectionPreview}
                useActivityPreview={useActivityPreview}
                useJobsMark={useJobsMark}
                activities={displayActivities}
                routeCount={routeCount}
                routeLines={routeLines}
                sectionCount={sectionCount}
                sections={sections}
                sectionsGeoJSON={sectionsGeoJSON}
                onAttributionChange={handleAttributionChange}
                selectActivityId={selectActivityId}
                focusActivityId={resolveFocusActivityId(focusActivityId, linkedFocusId)}
                sectionsEnabled={sectionsEnabled}
                selectSectionId={sectionsEnabled ? selectSectionId : undefined}
                keyCategories={keyCategories}
                bottomClearance={settledHeight}
                mapLabel={mapStatus.sentence}
              />
            </ComponentErrorBoundary>
          )
        }
      </StagedPage>

      {emptyReason && !isMapReadError ? (
        <MapEmptyState
          reason={emptyReason}
          allTime={period === DEFAULT_MAP_PERIOD}
          onShowAllTime={() => setPeriod(DEFAULT_MAP_PERIOD)}
          onExpandRange={historyRangeOffered ? openHistoryRange : undefined}
          onClearFilters={clearFilters}
        />
      ) : null}

      {/* Filter sheet: lowered it shows the sport chips and the period, raised every filter */}
      <Animated.View
        testID="map-filter-sheet"
        style={[
          styles.sheet,
          sheetMaxHeight !== undefined && { maxHeight: sheetMaxHeight },
          { bottom: keyboardLift },
          sheetStyle,
        ]}
        pointerEvents="box-none"
      >
        <View
          testID="map-filter-sheet-body"
          style={[styles.infoBar, { paddingBottom: sheetPadding }, isDark && styles.infoBarDark]}
        >
          <GestureDetector gesture={handleDrag}>
            {/* press-area: the filter sheet's drag handle, a gesture surface that also toggles the sheet */}
            <PressTarget
              testID="map-filter-handle"
              onPress={() => setSheetExpanded((expanded) => !expanded)}
              onLayout={(event) => setHandleRowHeight(event.nativeEvent.layout.height)}
              accessibilityRole="button"
              accessibilityLabel={
                sheetExpanded ? t('mapScreen.hideFilters') : t('mapScreen.showFilters')
              }
              accessibilityState={{ expanded: sheetExpanded }}
              hitSlop={HANDLE_SLOP}
              style={styles.handleRow}
            >
              <View style={[styles.handle, isDark && styles.handleDark]} />
            </PressTarget>
          </GestureDetector>

          {/* The credit under the handle, in the sheet's own colours, so it moves with the sheet's
            frame on every drag. Its measured height is part of the stops. */}
          <View
            testID="map-sheet-credit"
            onLayout={(event) => setCreditHeight(event.nativeEvent.layout.height)}
          >
            <MapSheetCreditLine sheetKey={MAP_TAB_CREDIT_KEY} />
          </View>

          <GestureDetector gesture={filtersDrag}>
            <Animated.ScrollView
              ref={filtersRef}
              testID="map-filter-scroll"
              focusable={false}
              style={styles.filterScroll}
              scrollEnabled={filtersScroll}
              showsVerticalScrollIndicator={filtersScroll}
              bounces={false}
              keyboardShouldPersistTaps="handled"
              onScroll={filtersScrolled}
              scrollEventThrottle={16}
            >
              {/* The rows the lowered sheet shows, directly under the handle */}
              <View
                testID="map-filter-lowered"
                onLayout={(event) => setLoweredRows(event.nativeEvent.layout.height)}
              >
                {mapReadFailure}

                {/* Sport chips taking the free width, the period pinned at the row's end */}
                <Stack testID="map-filter-controls" row gap="sm">
                  <SportChipRow
                    chips={categorySorted.map(({ category, count }) => ({
                      key: category,
                      label: SPORT_FAMILY_LABELS[category],
                      count,
                      testID: `map-sport-${category}`,
                    }))}
                    selected={selectedCategorySet}
                    onToggle={toggleCategory}
                    style={styles.sportChips}
                  />
                  <SelectButton
                    testID="map-period-select"
                    size="compact"
                    style={styles.periodSelect}
                    accessibilityLabel={t('settings.dateRange')}
                    options={PERIOD_OPTIONS.map(({ id }) => ({
                      value: id,
                      label: t(periodSelectLabelKey(id) as never),
                    }))}
                    value={period}
                    onChange={setPeriod}
                  />
                </Stack>

                {!sheetExpanded && hiddenFilterNames.length > 0 ? (
                  <View style={styles.infoRow}>
                    <Txt
                      testID="map-filter-summary"
                      role="bodyCompact"
                      tone="secondary"
                      style={styles.filterSummary}
                    >
                      {t('mapScreen.searchFilteredBy', {
                        filters: hiddenFilterNames.join(', '),
                      })}
                    </Txt>
                    <Button
                      label={t('mapScreen.emptyClearFilters')}
                      variant="ghost"
                      size="sm"
                      onPress={clearHiddenFilters}
                    />
                  </View>
                ) : null}
              </View>

              {/* The rows rising reveals. Lowered they sit under the sheet's edge, out of reach of
                touch and of the screen reader. */}
              <View
                testID="map-filter-raised"
                onLayout={(event) => setRaisedRows(event.nativeEvent.layout.height)}
                pointerEvents={sheetExpanded ? 'auto' : 'none'}
                accessibilityElementsHidden={!sheetExpanded}
                importantForAccessibility={sheetExpanded ? 'auto' : 'no-hide-descendants'}
              >
                {/* The name search with the distance on the field's line */}
                <View style={styles.searchControls}>
                  <MapNameSearch
                    needle={nameNeedle}
                    onChangeNeedle={changeNeedle}
                    results={results}
                    onChoose={chooseResult}
                    fieldAccessory={
                      <View style={styles.distanceSelect}>
                        <SelectButton
                          testID="map-distance-select"
                          accessibilityLabel={t('mapScreen.distanceFilter')}
                          options={distanceOptions}
                          value={mapDistanceValue(distanceFilter)}
                          onChange={(value) => setDistanceFilter(mapDistanceBandOf(value))}
                        />
                      </View>
                    }
                  />
                </View>
              </View>
            </Animated.ScrollView>
          </GestureDetector>

          {/* The foot line: the count and the synced span, then the details that join them, last
            in the sheet at either stop with the rows rising above it */}
          <View
            testID="map-sheet-detail"
            style={styles.sheetDetail}
            onLayout={(event) => setDetailHeight(event.nativeEvent.layout.height)}
          >
            {/* press-area: the status line, a caption that opens its detail beneath it */}
            <PressTarget
              testID="map-status-line"
              accessibilityRole="button"
              accessibilityLabel={mapStatus.sentence}
              accessibilityState={{ expanded: statusOpen }}
              disabled={mapStatus.detail.length === 0}
              hitSlop={SHEET_FOOT_SLOP}
              onPress={() => setStatusOpen((open) => !open)}
              style={styles.statusLine}
            >
              <Txt role="caption" tone="secondary">
                {mapStatus.line}
              </Txt>
              {statusOpen && mapStatus.detail.length > 0 ? (
                <Txt testID="map-status-detail" role="caption" tone="secondary">
                  {mapStatus.detail.join(' · ')}
                </Txt>
              ) : null}
            </PressTarget>
            {historyRangeOffered ? (
              <TextLink
                label={t('mapScreen.expandRange', 'Expand range')}
                size="caption"
                onPress={() => openHistoryRange()}
              />
            ) : null}
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

const HANDLE_HEIGHT = SHEET_HANDLE_HEIGHT;
const HANDLE_ROW_PADDING = SHEET_HANDLE_ROW_PADDING;
const HANDLE_ROW_HEIGHT = SHEET_HANDLE_ROW_HEIGHT;
// The handle's target reaches the floor mostly upward, over the sheet's edge,
// and only a little downward, where the filter chips start.
const HANDLE_SLOP = {
  top: layout.minTapTarget - HANDLE_ROW_HEIGHT - spacing.xs,
  bottom: spacing.xs,
};

// The filter sheet covers the map and its empty state, which stack at the base. The layer scale
// has no row for a sheet over a map.
const FILTER_SHEET_LAYER = layers.raised;
// The key the Map tab publishes its basemap credit under, read by the credit line in its sheet.
const MAP_TAB_CREDIT_KEY = 'map-tab';

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: darkColors.surfacePage,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surfacePage,
  },
  loadingContainerDark: {
    backgroundColor: darkColors.surfacePage,
  },
  loadingShimmer: {
    alignSelf: 'stretch',
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  loadingText: {
    ...typography.body,
    marginTop: spacing.md,
    color: colors.textSecondary,
  },
  loadingTextDark: {
    color: darkColors.textSecondary,
  },
  loadingBannerContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  // The sheet's frame takes the animated height and draws nothing, so the credit on its top
  // edge stands outside the clip of the body below it.
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: FILTER_SHEET_LAYER,
  },
  infoBar: {
    flexGrow: 1,
    flexShrink: 1,
    backgroundColor: colorWithOpacity(ink.white, opacity.solid),
    borderTopLeftRadius: SHEET_CORNER_RADIUS,
    borderTopRightRadius: SHEET_CORNER_RADIUS,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    // The sheet clips to its height, so rising reveals the rows under those already showing.
    overflow: 'hidden',
  },
  // The filters keep their own height until the sheet's bound squeezes them.
  filterScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  handleRow: {
    alignItems: 'center',
    paddingVertical: HANDLE_ROW_PADDING,
  },
  handle: {
    width: spacing.xl,
    height: HANDLE_HEIGHT,
    borderRadius: layout.borderRadiusFull,
    backgroundColor: colorWithOpacity(ink.black, opacity.tint4),
  },
  handleDark: {
    backgroundColor: colorWithOpacity(ink.white, opacity.tint4),
  },
  infoBarDark: {
    backgroundColor: colorWithOpacity(darkColors.surfaceInput, opacity.solid),
  },
  // The scroller's own style holds it at its content's width, so the grow is stated in full.
  sportChips: {
    flexGrow: 1,
    flexShrink: 1,
  },
  periodSelect: {
    flexShrink: 0,
  },
  // The row keeps a gap to the foot line under it.
  searchControls: {
    paddingBottom: spacing.md,
  },
  // A fixed share of the field's line, so a longer band does not narrow the field. The button's
  // own style lands inside its menu's anchor, so this wrapper holds the share.
  distanceSelect: {
    flex: 2,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  filterSummary: {
    flexShrink: 1,
  },
  // The foot line wraps, so a long span or a later detail takes a second line rather than an
  // ellipsis.
  sheetDetail: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.sm,
    paddingTop: SHEET_FOOT_PADDING_TOP,
  },
  statusLine: {
    justifyContent: 'center',
    flexShrink: 1,
  },
});

export const MapScreen = withScreenBoundary(MapScreenContent, 'Map');
