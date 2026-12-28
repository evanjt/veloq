import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useMetricSystem, useTheme } from '@/shared/app';
import { replaceTo, navigateTo } from '@/shared/app/navigation';
import { useBackIntercept } from '@/shared/app/useBackIntercept';
import { useBottomClearance, Spinner } from '@/shared/ui';
import {
  parsePairedEventId,
  parseRecordingType,
  screenRecordingMode,
  useRecordingStore,
  useRecordingLiveStore,
  useRecordingPreferences,
  fieldsForMode,
  RecordingMap,
  MapWaitingStrip,
  positionOf,
  ConnectedDataFieldGrid,
  ControlBar,
  ManualEntry,
  MapCollapseControl,
  TimerHeader,
  StatusSlot,
  UnlockTrack,
  useLocationPermission,
  useRecordingScreenState,
  useRecordingScreenColors,
  useRecordingColumnLayout,
  tileModeOf,
  useRecordingLock,
  useStatusPulseAnimation,
  useGpsWarningClearEffect,
  useKmSplitBannerEffect,
  useLapBanner,
  useGpsSessionEffect,
  useInitRecordingEffect,
  RecordingCloseButton,
  RecordingGate,
  StrengthRecorder,
  WorkoutGuide,
  canStartAfterScopeWarning,
  useAlwaysLocationPrompt,
  useCanRecord,
  usePermissionUpgrade,
  useSwitchToApiKey,
  useUploadPermissionStore,
  useRecordingKeepAwake,
  useRecordingHandlers,
  useNearbyRouteOverlay,
  plannedEntryRef,
  useRecordingOwner,
  recordingBackAction,
  styles,
} from '@/features/recording';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { useSensorIssue, useSensorStore } from '@/features/sensors';
import { useSuppliedMetrics } from '../hooks/useSuppliedMetrics';
import { spacing, themePalette } from '@/theme';
import type { ActivityType } from '@/types';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { useAnnounceOnAppear } from '@/shared/ui/useAnnounceOnAppear';

const NO_HEADER = { headerShown: false };

function RecordingScreenContent() {
  const { type } = useLocalSearchParams<{ type: string }>();
  // Any app or web page can open a recording link, so a sport the recorder does
  // not know goes to the picker and starts nothing.
  const activityType = parseRecordingType(type);
  const recordingAthleteId = useRecordingStore((s) => s.athleteId);
  const signedInAthleteId = useRecordingOwner();
  useEffect(() => {
    if (activityType === null) replaceTo('/record');
  }, [activityType]);
  if (activityType === null) return null;
  if (recordingAthleteId && recordingAthleteId !== signedInAthleteId) return null;
  return <RecordingContent activityType={activityType} />;
}

function RecordingContent({ activityType }: { activityType: ActivityType }) {
  useRecordingKeepAwake();

  const insets = useSafeAreaInsets();
  const bottomClearance = useBottomClearance();
  const isMetric = useMetricSystem();
  const params = useLocalSearchParams<{
    pairedEventId?: string;
    lineId?: string;
    from?: string;
  }>();
  const pairedEventId = parsePairedEventId(params.pairedEventId);
  const lineId = typeof params.lineId === 'string' && params.lineId ? params.lineId : undefined;
  const { from } = params;

  // Every one-tap surface deep-links here rather than to the picker, so the gate
  // the picker applies has to be applied here too or it is not a gate at all.
  const { canRecord, reason } = useCanRecord();
  const {
    upgradePermissions,
    isUpgrading,
    error: upgradeError,
    offersApiKey,
  } = usePermissionUpgrade();
  const apiKey = useSwitchToApiKey();
  const ridingWithoutScope = useUploadPermissionStore((s) => s.recordingWithoutScope);
  const continueWithoutScope = useUploadPermissionStore((s) => s.continueWithoutScope);
  const warnedPastScope = reason === 'no_permission' && ridingWithoutScope;
  const canRecordAfterWarning = canStartAfterScopeWarning(canRecord, reason, ridingWithoutScope);

  const status = useRecordingStore((s) => s.status);
  const storeMode = useRecordingStore((s) => s.mode);
  const storeActivityType = useRecordingStore((s) => s.activityType);
  // The sport can change after the tap that opened the screen, so the layout
  // follows the store rather than the route param.
  const mode = screenRecordingMode(
    { status, mode: storeMode, activityType: storeActivityType },
    activityType
  );
  // Subscribe to per-stream lengths rather than the whole streams object or the
  // mutated-in-place arrays (whose identity is stable, so a direct array
  // selector would never notify). Each GPS point changes only the relevant
  // length, so only the consumers that need it re-render.
  const latlngLength = useRecordingStore((s) => s.streams.latlng.length);
  const distanceLength = useRecordingStore((s) => s.streams.distance.length);

  // The map gets the store's own track, which grows in place, and the length
  // this render saw. It flips only the points past the last length, so a fix
  // costs one point rather than a copy of the ride.
  const coordinates = useRecordingStore((s) => s.streams.latlng);

  const {
    gpsWarning,
    gpsWarningOpensSettings,
    gpsWarningDetail,
    gpsWarningActions,
    setGpsWarning,
    splitBanner,
    setSplitBanner,
  } = useRecordingScreenState();

  const { textPrimary, textSecondary, bg, surface } = useRecordingScreenColors();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);

  const dataFields = useRecordingPreferences((s) => s.dataFields);
  const setSlotField = useRecordingPreferences((s) => s.setSlotField);
  const mapCollapsedByMode = useRecordingPreferences((s) => s.mapCollapsed);
  const setMapCollapsed = useRecordingPreferences((s) => s.setMapCollapsed);

  const statusPulse = useStatusPulseAnimation(status);
  const { isLocked, lock, unlock } = useRecordingLock(status);

  // The location watch, the indoor tick, auto-pause and the crash backup are
  // owned by the recording session, so the screen only reads what they publish.
  const currentLocation = useRecordingLiveStore((s) => s.currentLocation);
  const entryFix = useRecordingLiveStore((s) => s.entryFix);
  const accuracy = useRecordingLiveStore((s) => s.accuracy);
  const autoPaused = useRecordingLiveStore((s) => s.autoPaused);
  const backgroundTrackingFailed = useRecordingLiveStore((s) => s.backgroundTrackingFailed);
  const backupFailing = useRecordingLiveStore((s) => s.backupFailures > 0);
  const { t } = useTranslation();
  const { hasPermission, precision, requestPermission, upgradePrecision } = useLocationPermission();
  useAnnounceOnAppear(t(isLocked ? 'recording.controlsLocked' : 'recording.controlsUnlocked'));

  useGpsWarningClearEffect(currentLocation, gpsWarning, setGpsWarning, precision);

  const startTime = useRecordingStore((s) => s.startTime);
  useKmSplitBannerEffect({ mode, status, distanceLength, startTime, isMetric, setSplitBanner });
  const lapBanner = useLapBanner();

  const { handlePause, handleResume, handleLap, handleStop, handleChangeType } =
    useRecordingHandlers();

  useGpsSessionEffect({
    mode,
    status,
    hasPermission,
    precision,
    requestPermission,
    upgradePrecision,
    setGpsWarning,
  });
  const { startNow } = useInitRecordingEffect(
    status,
    activityType,
    pairedEventId,
    canRecordAfterWarning,
    from,
    mode,
    lineId
  );

  // Nothing to ask for on a ride that never started.
  useAlwaysLocationPrompt(canRecordAfterWarning && from === 'quickstart', status);
  const sensorIssue = useSensorIssue();

  // Saved-route overlay on the live map (GPS mode only, session-scoped)
  // Stable handles and styles let memoised children hold when store updates
  // do not change the values they draw.
  const openReview = useCallback(() => navigateTo('/recording/review'), []);
  const openSensorPairing = useCallback(() => navigateTo('/sensor-settings'), []);
  const dismissGpsWarning = useCallback(() => setGpsWarning(null), [setGpsWarning]);
  const bottomPadding = bottomClearance;
  const unlockTrackStyle = useMemo(
    () => ({ paddingTop: spacing.sm, paddingBottom: bottomPadding }),
    [bottomPadding]
  );
  const controlBarStyle = useMemo(() => ({ paddingBottom: bottomPadding }), [bottomPadding]);
  const currentActivityType = storeActivityType ?? activityType;

  const {
    nearby: nearbyRoutes,
    fitting: fittingRoutes,
    followed: followedRoute,
    followedRouteId,
    choose: chooseRoute,
    stopFollowing,
  } = useNearbyRouteOverlay({
    activityType: currentActivityType,
    location: currentLocation,
    enabled: mode === 'gps',
    plan: plannedEntryRef(pairedEventId, lineId),
  });
  // The default tiles are fixed when the recording starts, so a sensor that
  // connects mid-ride moves none of them.
  const pairedSupplied = useSuppliedMetrics();
  const sensorsLoaded = useSensorStore((s) => s.isLoaded);
  const [supplied, setSupplied] = useState(pairedSupplied);
  if ((status === 'idle' || !sensorsLoaded) && supplied !== pairedSupplied) {
    setSupplied(pairedSupplied);
  }
  const effectiveFields = useMemo(
    () => fieldsForMode(dataFields, mode, currentActivityType, supplied),
    [dataFields, mode, currentActivityType, supplied]
  );
  const mapCollapsed = mapCollapsedByMode[mode] ?? false;
  const toggleMapCollapsed = useCallback(
    () => setMapCollapsed(mode, !mapCollapsed),
    [setMapCollapsed, mode, mapCollapsed]
  );
  // Until a fix lands there is nothing to place the map on: the slot takes the
  // collapsed height under a waiting strip, and the athlete's own choice returns
  // with the first fix.
  const waitingForFix = positionOf(currentLocation) === null && positionOf(entryFix) === null;
  const column = useRecordingColumnLayout({
    mode,
    fieldCount: effectiveFields.length,
    mapCollapsed: mapCollapsed || waitingForFix,
  });

  // In-place tile customisation (long-press a tile while unlocked)
  const openSheet = useSheetOpener();
  const editField = useCallback(
    async (index: number) => {
      const result = await openSheet('sheets/field-picker', {
        selectedField: effectiveFields[index] ?? null,
      });
      if (result.kind === 'selected')
        setSlotField(mode, index, result.value, currentActivityType, supplied);
    },
    [openSheet, effectiveFields, mode, currentActivityType, setSlotField, supplied]
  );

  const openTypePicker = useCallback(async () => {
    const result = await openSheet('sheets/activity-type', {
      selectedType: currentActivityType,
      mode: 'recording',
    });
    if (result.kind === 'selected') handleChangeType(result.value);
  }, [openSheet, currentActivityType, handleChangeType]);

  const openRoutePicker = useCallback(async () => {
    const result = await openSheet('sheets/route-overlay', {
      activityType: currentActivityType,
      selectedRouteId: followedRouteId,
      nearby: nearbyRoutes,
      fitting: fittingRoutes,
    });
    if (result.kind === 'selected') chooseRoute(result.value);
  }, [openSheet, currentActivityType, followedRouteId, nearbyRoutes, fittingRoutes, chooseRoute]);

  // The manual and strength forms take the platform's header, titled with the
  // sport. Swipe-back is off on this route, so its back is the way off. The
  // live recorder, its gate and its wait draw their own close control and take
  // none. Every branch sets it, because options set by one outlive it.
  const formHeader = (
    <Stack.Screen
      options={{
        headerShown: true,
        title: t(`activityTypes.${currentActivityType}`, currentActivityType),
      }}
    />
  );
  const noHeader = <Stack.Screen options={NO_HEADER} />;

  // An answer that has not arrived is not a refusal. A cold start from a widget,
  // tile, shortcut or Siri can beat the permission store, and gating there shows
  // the athlete a wall for a permission they may well have.
  const checking = reason === 'checking';
  // A missing account is the only refusal: that ride has nowhere to go. A missing
  // scope stops the upload rather than the ride, so it warns once and the athlete
  // decides, and the ride they take that way stays on the device.
  const gated = !canRecord && reason !== 'ok' && !warnedPastScope;

  // The lock covers the system back control too, which the screen's swipe setting
  // does not reach on Android. Back while locked nudges the unlock track instead.
  const lockShown = isLocked && !checking && !gated && mode !== 'manual';
  const [unlockHint, setUnlockHint] = useState(0);
  const hintUnlock = useCallback(() => setUnlockHint((n) => n + 1), []);
  useBackIntercept(
    recordingBackAction({ status, isLocked: lockShown, isProcessing: false }) === 'consume',
    hintUnlock
  );

  if (checking) {
    return (
      <View
        style={[styles.container, styles.centred, { backgroundColor: bg, paddingTop: insets.top }]}
        testID="recording-checking"
      >
        {noHeader}
        <Spinner size="large" label={t('common.loading')} />
        <RecordingCloseButton />
      </View>
    );
  }

  if (gated) {
    return (
      <View style={[styles.container, { backgroundColor: bg, paddingTop: insets.top }]}>
        {noHeader}
        <RecordingGate
          reason={reason}
          onGrantAccess={upgradePermissions}
          onUseApiKey={offersApiKey ? apiKey.switchToApiKey : undefined}
          onContinue={continueWithoutScope}
          isUpgrading={isUpgrading}
          error={upgradeError}
        />
        {apiKey.keySheet}
        <RecordingCloseButton />
      </View>
    );
  }

  if (mode === 'manual' && currentActivityType === 'WeightTraining') {
    return (
      <>
        {formHeader}
        <StrengthRecorder
          activityType={currentActivityType}
          pairedEventId={pairedEventId}
          lineId={lineId}
        />
      </>
    );
  }

  if (mode === 'manual') {
    return (
      <>
        {formHeader}
        <ManualEntry
          activityType={currentActivityType}
          pairedEventId={pairedEventId}
          lineId={lineId}
        />
      </>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: bg, paddingTop: insets.top }]}>
      {noHeader}
      {/* The bottom slot sits outside this region, so a short window shrinks the
          map and then scrolls the region rather than losing the controls. */}
      <ScrollView
        testID="recording-column-region"
        style={styles.columnRegion}
        contentContainerStyle={styles.columnContent}
        scrollEnabled={column.scrolls ? !isLocked : false}
        showsVerticalScrollIndicator={column.scrolls}
        bounces={false}
        onLayout={column.onRegionLayout}
      >
        <View testID="recording-column-head" onLayout={column.onHeadLayout}>
          <TimerHeader
            currentActivityType={currentActivityType}
            status={status}
            statusPulse={statusPulse}
            mode={mode}
            accuracy={accuracy}
            autoPaused={autoPaused}
            isLocked={isLocked}
            textPrimary={textPrimary}
            textSecondary={textSecondary}
            onOpenTypePicker={openTypePicker}
            onLock={lock}
          />

          <StatusSlot
            backgroundTrackingWarning={
              backgroundTrackingFailed ? t('recording.gpsTrackingError') : null
            }
            backupWarning={backupFailing ? t('recording.backupFailing') : null}
            gpsWarning={gpsWarning}
            gpsWarningOpensSettings={gpsWarningOpensSettings}
            gpsWarningDetail={gpsWarningDetail}
            gpsWarningActions={gpsWarningActions}
            sensorIssue={sensorIssue}
            splitBanner={splitBanner}
            lapBanner={lapBanner}
            onDismissGpsWarning={dismissGpsWarning}
          />

          <WorkoutGuide
            isMetric={isMetric}
            isLocked={isLocked}
            textPrimary={textPrimary}
            textSecondary={textSecondary}
            accent={palette.actionPrimary}
          />
        </View>

        {/* The map stays mounted at zero height rather than unmounting */}
        <View
          testID="recording-map-slot"
          style={[
            styles.mapSlot,
            column.mapHeight === null ? styles.mainContent : { height: column.mapHeight },
          ]}
          pointerEvents={isLocked ? 'none' : 'auto'}
        >
          {mode === 'gps' ? (
            <>
              <RecordingMap
                coordinates={coordinates}
                coordinateCount={latlngLength}
                currentLocation={currentLocation}
                entryFix={entryFix}
                nearbyRoutes={nearbyRoutes}
                followedRoute={followedRoute}
                onFollowRoute={chooseRoute}
                onStopFollowing={stopFollowing}
                onOpenRoutePicker={openRoutePicker}
                style={styles.map}
              />
              {waitingForFix ? <MapWaitingStrip surface={surface} color={textSecondary} /> : null}
              {column.mapHeight && !waitingForFix ? (
                <MapCollapseControl
                  collapsed={mapCollapsed}
                  onToggle={toggleMapCollapsed}
                  surface={surface}
                  color={textPrimary}
                />
              ) : null}
            </>
          ) : null}
        </View>

        <View testID="recording-column-tiles">
          <ConnectedDataFieldGrid
            fields={effectiveFields}
            rowHeight={column.tileRowHeight}
            isMetric={isMetric}
            activityType={currentActivityType}
            mode={tileModeOf(mode)}
            onLongPressField={isLocked ? undefined : editField}
            onEmptySensorTap={isLocked ? undefined : openSensorPairing}
          />
        </View>
      </ScrollView>

      {/* Controls, or the unlock track while locked */}
      {isLocked ? (
        <View testID="recording-unlock-slot" style={unlockTrackStyle}>
          <UnlockTrack onUnlock={unlock} hint={unlockHint} />
        </View>
      ) : (
        <ControlBar
          status={status}
          mode={mode}
          onPause={handlePause}
          onResume={handleResume}
          onStart={startNow}
          onStop={handleStop}
          onLap={handleLap}
          onReview={openReview}
          style={controlBarStyle}
        />
      )}
    </View>
  );
}

export const LiveRecordingScreen = withScreenBoundary(RecordingScreenContent, 'Recording');
