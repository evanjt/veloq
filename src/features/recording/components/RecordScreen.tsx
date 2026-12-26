import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, ScrollView, StyleSheet, Platform } from 'react-native';
import { Text } from 'react-native-paper';
import {
  Button,
  ICON_BUTTON_GAP,
  IconButton,
  ScreenSafeAreaView,
  PressTarget,
  useBottomClearance,
  Spinner,
  WorkoutStepBar,
  composeAccessibilityLabel,
} from '@/shared/ui';
import { selectedChipPaint } from '@/shared/ui/Button';
import { Stack as UiStack } from '@/shared/ui/Stack';
import { Icon } from '@/shared/ui/Icon';
import {
  OpenSettingsButton,
  SIGNAL_LINE_RADIUS,
  SignalStatus,
  signalColor,
  type SignalLevel,
} from '@/shared/ui';
import { Stack } from 'expo-router';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import * as haptics from '@/shared/ui/haptics';
import { useTranslation } from 'react-i18next';
import { lineName } from '@/features/fitness';
import { useMetricSystem, useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import { canTurnOnLocationServices } from '@/shared/app/permissions/locationServices';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  layout,
  spacing,
  typography,
  stroke,
  opacity,
} from '@/theme';
import { SportIcon } from '@/shared/activity/SportIcon';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { getRecordingMode } from '../lib/recordingModes';
import {
  entrySportChips,
  planStartSport,
  recordingEntryHref,
  startableLines,
  startableWorkouts,
  type EntryGpsState,
} from '../lib/recordEntry';
import { locationServicesOffMessage } from '../lib/locationServicesCopy';
import { useRecordingStore } from '../stores/RecordingStore';
import { useRecordingLiveStore } from '../stores/RecordingLiveStore';
import { useRecordingPreferences } from '../stores/RecordingPreferencesStore';
import { useRecordingVisitStore } from '../stores/RecordingVisitStore';
import { useUploadPermissionStore } from '../stores/UploadPermissionStore';
import { useEntryLocation } from '../hooks/useEntryLocation';
import { useForgetAbandonedRouteChoice } from '../hooks/useForgetAbandonedRouteChoice';
import { useCanRecord } from '../hooks/useCanRecord';
import { useLibrarySports } from '../hooks/useLibrarySports';
import { useHeldEntrySport } from '../hooks/useHeldEntrySport';
import { usePermissionUpgrade } from '../hooks/usePermissionUpgrade';
import { useSwitchToApiKey } from '../hooks/useSwitchToApiKey';
import { promptInterruptedRecording } from '../lib/interruptedRecording';
import { sessionReturnRoute } from '../lib/sessionReturnRoute';
import { useLargeText } from '@/shared/ui/useLargeText';
import { BatteryOptimisationNudge } from './BatteryOptimisationNudge';
import { OutsideAppNotice } from './OutsideAppNotice';
import { RecordingGate } from './RecordingGate';
import { MAP_OVERLAY_RIGHT_INSET, RecordingMap } from './RecordingMap';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { useNearbyRouteOverlay } from '../hooks/useNearbyRouteOverlay';
import { getEngine } from '@/shared/native/engine';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';
import { readPlannedWorkouts, refreshPlannedWorkouts } from '@/features/home/light';
import { replaceTo, navigateTo, returnTo } from '@/shared/app/navigation';
import { formatDuration, formatElevation } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import { AddSensorChip, SessionSensorList, useEntrySensors } from '@/features/sensors';
import { fitness, strength, type FfiPlannedEvent, type FfiWeekPlanLine } from 'veloqrs';
import type { ActivityType } from '@/types';
import { toActivityType } from '@/types';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { NameText } from '@/shared/ui/NameText';
import { SectionTitle } from '@/shared/ui/SectionTitle';

const NO_TRACK: [number, number][] = [];

/**
 * The record entry screen: the recording, before it begins.
 *
 * The map is the screen, with the live position and its accuracy acquiring.
 * One Start begins the sport it names, the recent sports sit beside it as
 * chips with the full list behind More, and today's planned workout is a card
 * only when there is one. An indoor or manual sport swaps the map for its own
 * surface and keeps the layout.
 *
 * Start only navigates. The recording screen begins the ride on arrival with
 * the map in view, and every prompt this screen needs is raised on arrival
 * rather than by the tap.
 *
 * The panel under the map holds what the ride will start with: the GPS fix and
 * its accuracy, and each paired sensor, which this screen connects on arrival
 * and the recording screen takes over on Start. The workouts and sensors scroll
 * above Start, so a long list takes the panel's height and not the map's.
 */
function RecordScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const bottomClearance = useBottomClearance({ insetTaken: true });
  const stacked = useLargeText();
  const { canRecord, reason } = useCanRecord();
  const ridingWithoutScope = useUploadPermissionStore((s) => s.recordingWithoutScope);
  const continueWithoutScope = useUploadPermissionStore((s) => s.continueWithoutScope);
  const {
    upgradePermissions,
    isUpgrading,
    error: upgradeError,
    offersApiKey,
  } = usePermissionUpgrade();
  const apiKey = useSwitchToApiKey();
  const recentTypes = useRecordingPreferences((s) => s.recentActivityTypes);
  const isLoaded = useRecordingPreferences((s) => s.isLoaded);
  const sessionStatus = useRecordingStore((s) => s.status);

  // Null until the athlete chooses; the default is held from the first read that names a sport.
  const [chosenSport, setChosenSport] = useState<ActivityType | null>(null);
  const librarySports = useLibrarySports();
  const defaultSport = useHeldEntrySport(recentTypes, librarySports);
  const sport = chosenSport ?? defaultSport;
  const mode = getRecordingMode(sport);
  const chips = useMemo(
    () => entrySportChips(recentTypes, sport, librarySports),
    [recentTypes, sport, librarySports]
  );
  const [gpsWarningDismissed, setGpsWarningDismissed] = useState(false);

  // Read at first render rather than in an effect. An engine that is not open
  // yet answers empty either way, and the subscriptions below recover it.
  const [todayEvents, setTodayEvents] = useState<FfiPlannedEvent[]>(() => {
    const today = formatLocalDate(new Date());
    return startableWorkouts(readPlannedWorkouts(today, today));
  });

  // The athlete's own lines for today and the week, read apart from the source's
  // workouts: a start from one carries its key and no paired event.
  const [todayLines, setTodayLines] = useState<FfiWeekPlanLine[]>(() =>
    startableLines(fitness.getWeekPlan(formatLocalDate(new Date())), formatLocalDate(new Date()))
  );

  const gps = useEntryLocation(mode === 'gps' && sessionStatus === 'idle');
  useEntrySensors(gps.promptSettled);
  const route = useNearbyRouteOverlay({
    activityType: sport,
    location: gps.location,
    enabled: mode === 'gps',
  });

  // A session is already under way (cold navigation, notification tap, FAB
  // while recording, a stopped ride not saved yet, or a live strength workout):
  // go straight back to it instead of the entry screen.
  useEffect(() => {
    const auth = useAuthStore.getState();
    const session = useRecordingStore.getState();
    const owner = recordingOwnerId();
    if (!auth.isAuthenticated || !owner) return;
    const ride = session.athleteId === owner ? session : null;
    const route = sessionReturnRoute({
      status: ride?.status ?? 'idle',
      activityType: ride?.activityType ?? null,
      savedToLibrary: ride?.savedToLibrary ?? false,
      strengthLive: strength.getLiveFocusState() != null,
    });
    if (route) returnTo(route);
  }, []);

  useEffect(() => {
    if (!isLoaded) {
      useRecordingPreferences.getState().initialise();
    }
  }, [isLoaded]);

  // Crash recovery check
  useEffect(() => {
    void promptInterruptedRecording();
  }, []);

  // A visit's dialogs end with it, so the next visit's battery line is not held back by them.
  useEffect(() => () => useRecordingVisitStore.getState().endVisit(), []);

  // Today's planned workouts. The stored day is read in the initialiser above,
  // so the first paint has it; this asks Rust to refresh the day. The refresh
  // stores a `calendar` body and announces that alone, and a full sync rewrites
  // the calendar and settles on `activities`, so both re-read. A source connected
  // or removed announces `settings`, which changes whether the stored plan is offered.
  useEffect(() => {
    const today = formatLocalDate(new Date());
    const engine = getEngine();
    if (!engine) return undefined;
    const reread = () => {
      setTodayEvents(startableWorkouts(readPlannedWorkouts(today, today)));
      setTodayLines(startableLines(fitness.getWeekPlan(today), today));
    };
    const offCalendar = engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      if (payloadKind(payload) !== 'calendar') return;
      reread();
    });
    const offActivities = engine.subscribe('activities', reread);
    const offSettings = engine.subscribe('settings', reread);
    const offPlan = engine.subscribe('calendar', reread);
    refreshPlannedWorkouts(today, today);
    return () => {
      offCalendar();
      offActivities();
      offSettings();
      offPlan();
    };
  }, []);

  const started = useRef(false);
  useForgetAbandonedRouteChoice(started);
  const start = useCallback(
    (type: ActivityType, pairedEventId?: number, lineId?: string) => {
      haptics.medium();
      started.current = true;
      // The fix this screen holds opens the live map in memory, until the ride's own fix lands.
      useRecordingLiveStore.getState().setEntryFix(gps.location);
      // The live screen takes this screen's place, so back from a ride under way never lands on
      // a Start button for a ride that is already recording.
      replaceTo(recordingEntryHref(type, pairedEventId, lineId));
    },
    [gps.location]
  );

  const openSheet = useSheetOpener();
  const chooseFromSheet = useCallback(async () => {
    const result = await openSheet('sheets/activity-type', {
      selectedType: sport,
      mode: 'recording',
    });
    if (result.kind === 'selected') setChosenSport(result.value);
  }, [openSheet, sport]);

  const chooseRoute = route.choose;
  const openRoutePicker = useCallback(async () => {
    const result = await openSheet('sheets/route-overlay', {
      activityType: sport,
      selectedRouteId: route.followedRouteId,
      nearby: route.nearby,
    });
    if (result.kind === 'selected') chooseRoute(result.value);
  }, [openSheet, sport, route.followedRouteId, route.nearby, chooseRoute]);

  // The icon, spoken label and Start of a plan row all read this one sport.
  const planRowSport = (planned: string) => planStartSport(chosenSport, toActivityType(planned));
  const sportNameOf = (type: ActivityType) => t(`activityTypes.${type}` as never, type) as string;

  const chipPaint = selectedChipPaint(isDark);
  const chipPalette = isDark ? darkColors : colors;
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const surface = isDark ? darkColors.surface : colors.surface;
  const border = isDark ? darkColors.border : colors.border;

  // Permission gate: the reason decides which one, and both live in the feature
  // because the recording screen has to render the same answer.
  //
  // `checking` is shown as the scope gate here on purpose. The recording screen
  // waits for it, because a one-tap start arrives before the store and the
  // athlete has already committed. This screen is reached by an athlete who has
  // not tapped Start yet, so the safe default costs nothing and flips to the
  // entry screen the moment the answer lands.
  // A missing scope warns rather than refuses, here as on the recording screen:
  // continuing arms a sport and the ride stays on the device. `checking` gets no
  // continue, because nothing is known to be missing yet.
  const warnedPastScope = reason === 'no_permission' && ridingWithoutScope;
  if (!canRecord && reason !== 'ok' && !warnedPastScope) {
    return (
      <ScreenSafeAreaView>
        <RecordingGate
          reason={reason === 'checking' ? 'no_permission' : reason}
          onGrantAccess={upgradePermissions}
          onUseApiKey={offersApiKey ? apiKey.switchToApiKey : undefined}
          onContinue={reason === 'no_permission' ? continueWithoutScope : undefined}
          isUpgrading={isUpgrading}
          error={upgradeError}
        />
        {apiKey.keySheet}
      </ScreenSafeAreaView>
    );
  }

  const sportLabel = t(`activityTypes.${sport}` as never, sport) as string;
  const showGpsWarning =
    mode === 'gps' &&
    !gpsWarningDismissed &&
    (gps.state === 'weak' ||
      gps.state === 'approximate' ||
      gps.state === 'none' ||
      gps.state === 'servicesOff');

  return (
    <ScreenSafeAreaView>
      <Stack.Screen
        options={{
          headerRight: () => (
            <UiStack row style={styles.headerActions}>
              <IconButton
                testID="record-library"
                onPress={() => navigateTo('/recordings')}
                accessibilityLabel={t('recording.library.title', 'My recordings')}
              >
                <Icon name="folder-play-outline" size={iconSize.lg} color={textSecondary} />
              </IconButton>
              <IconButton
                testID="record-settings"
                onPress={() => navigateTo('/recording-settings')}
                accessibilityLabel={t('recording.settings')}
              >
                <Icon name="cog-outline" size={iconSize.lg} color={textSecondary} />
              </IconButton>
            </UiStack>
          ),
        }}
      />

      {/* The surface: the map for a GPS sport, the sport's own face otherwise */}
      <View style={styles.surface}>
        {mode === 'gps' ? (
          <>
            <RecordingMap
              coordinates={NO_TRACK}
              currentLocation={gps.location}
              accuracy={gps.accuracy}
              nearbyRoutes={route.nearby}
              followedRoute={route.followed}
              onFollowRoute={chooseRoute}
              onStopFollowing={route.stopFollowing}
              onOpenRoutePicker={openRoutePicker}
              style={styles.map}
            />
          </>
        ) : (
          <SportSurface sport={sport} mode={mode} surface={surface} textSecondary={textSecondary} />
        )}

        {/* Notices over the map: one line each, only when true */}
        <View style={styles.warnings}>
          {/* Android 13+ drops the foreground-service notification without the
              permission. The notice asks on arrival once the location question
              is behind the athlete, and never by Start: a dialog raised by the
              tap lands over the recording it began. A live session sends the
              athlete straight back to it, so it asks nothing. */}
          {sessionStatus === 'idle' && <OutsideAppNotice askOnArrival={gps.promptSettled} />}
          <BatteryOptimisationNudge settled={gps.promptSettled} />
        </View>
      </View>

      <View
        style={[
          styles.panel,
          {
            backgroundColor: surface,
            borderTopColor: border,
            paddingBottom: bottomClearance,
          },
        ]}
      >
        {/* Readiness: the GPS state, the way to add a sensor, the day's plan and the paired sensors */}
        <View testID="record-readiness" style={styles.group}>
          <UiStack row={!stacked} align={stacked ? 'start' : undefined} gap="sm">
            <View style={!stacked && styles.readinessGps}>
              {mode === 'gps' ? (
                <GpsStatusLine
                  state={gps.state}
                  accuracy={gps.accuracy}
                  warning={showGpsWarning}
                  onTurnOnServices={gps.turnOnServices}
                  onUpgradePrecision={gps.upgradePrecision}
                  onDismiss={() => setGpsWarningDismissed(true)}
                  surface={surface}
                />
              ) : null}
            </View>
            <AddSensorChip testID="record-sensor-chip" />
          </UiStack>

          <ScrollView
            testID="record-panel-scroll"
            style={styles.panelScroll}
            contentContainerStyle={styles.panelScrollContent}
          >
            {/* Today's planned workout - only when something is planned */}
            {todayEvents.map((event) => (
              <UiStack
                key={event.id}
                row={!stacked}
                align={stacked ? 'stretch' : undefined}
                gap="sm"
                testID={`record-event-${event.id}`}
              >
                <UiStack row gap="sm" style={!stacked && styles.eventDetails}>
                  <SportIcon
                    type={planRowSport(event.sport)}
                    size={iconSize.lg}
                    color={sportMarkColour(planRowSport(event.sport), isDark)}
                    style={styles.eventIcon}
                  />
                  <View style={styles.eventDetails}>
                    <UiStack row={!stacked} gap="sm" align={stacked ? 'start' : 'baseline'}>
                      <NameText
                        style={[styles.eventName, { color: textPrimary }]}
                        {...(stacked && { numberOfLines: 0 })}
                      >
                        {event.name}
                      </NameText>
                      {event.movingTime != null && (
                        <Text style={[styles.eventMeta, { color: textSecondary }]}>
                          {formatDuration(event.movingTime)}
                        </Text>
                      )}
                    </UiStack>
                    <WorkoutStepBar blocks={event.bar} height={spacing.md} />
                  </View>
                </UiStack>
                <Button
                  testID={`record-event-start-${event.id}`}
                  label={t('recording.startWithPlan')}
                  variant="secondary"
                  size="sm"
                  onPress={() => start(planRowSport(event.sport), event.id)}
                  accessibilityLabel={composeAccessibilityLabel(
                    event.name,
                    event.movingTime != null ? formatDuration(event.movingTime) : undefined,
                    t('recording.startWithPlan'),
                    sportNameOf(planRowSport(event.sport))
                  )}
                />
              </UiStack>
            ))}

            {/* The athlete's own lines for today and the week */}
            {todayLines.map((line) => {
              const name = lineName(line, t);
              return (
                <UiStack
                  key={line.id}
                  row={!stacked}
                  align={stacked ? 'stretch' : undefined}
                  gap="sm"
                  testID={`record-line-${line.id}`}
                >
                  <UiStack row gap="sm" style={!stacked && styles.eventDetails}>
                    <SportIcon
                      type={planRowSport(line.sport)}
                      size={iconSize.lg}
                      color={sportMarkColour(planRowSport(line.sport), isDark)}
                      style={styles.eventIcon}
                    />
                    <View style={styles.eventDetails}>
                      <NameText
                        style={[styles.eventName, { color: textPrimary }]}
                        {...(stacked && { numberOfLines: 0 })}
                      >
                        {name}
                      </NameText>
                    </View>
                  </UiStack>
                  <Button
                    testID={`record-line-start-${line.id}`}
                    label={t('recording.startWithPlan')}
                    variant="secondary"
                    size="sm"
                    onPress={() => start(planRowSport(line.sport), undefined, line.id)}
                    accessibilityLabel={composeAccessibilityLabel(
                      name,
                      t('recording.startWithPlan'),
                      sportNameOf(planRowSport(line.sport))
                    )}
                  />
                </UiStack>
              );
            })}

            {/* The paired sensors, when there are any */}
            <SessionSensorList />
          </ScrollView>
        </View>

        {/* Choice: the sport, recent ones as chips with the full list behind More, and Start */}
        <View testID="record-sport-choice" style={styles.group}>
          <UiStack row={!stacked} align={stacked ? 'stretch' : undefined} gap="sm">
            <UiStack row align="stretch" gap="xs" testID="record-sport-row" style={styles.chipRow}>
              {chips.map((type) => {
                const selected = type === sport;
                const name = sportNameOf(type);
                return (
                  <PressTarget
                    key={type}
                    testID={`record-type-${type}`}
                    accessibilityRole="button"
                    accessibilityLabel={name}
                    accessibilityState={{ selected }}
                    fade={false}
                    onPress={() => setChosenSport(type)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: selected ? chipPaint.fill : chipPalette.fillNeutral,
                        borderColor: selected ? chipPaint.outline : 'transparent',
                      },
                    ]}
                  >
                    <SportIcon
                      type={type}
                      size={iconSize.md}
                      color={selected ? chipPaint.ink : sportMarkColour(type, isDark)}
                      ground={selected ? chipPaint.fill : chipPalette.fillNeutral}
                    />
                  </PressTarget>
                );
              })}
            </UiStack>
            <Button
              testID="record-sport-more"
              label={t('recording.moreSports')}
              variant="secondary"
              size="sm"
              opensMenu
              onPress={chooseFromSheet}
            />
          </UiStack>

          {/* One Start, labelled with what it starts */}
          <Button
            testID="record-start"
            label={t('recording.startSport', { sport: sportLabel })}
            onPress={() => start(sport)}
            icon={mode === 'manual' && sport !== 'WeightTraining' ? 'pencil' : 'play'}
            style={styles.startButton}
          />
        </View>
      </View>
    </ScreenSafeAreaView>
  );
}

/** The face an indoor or manual sport shows where the map would be. */
function SportSurface({
  sport,
  mode,
  surface,
  textSecondary,
}: {
  sport: ActivityType;
  mode: 'indoor' | 'manual';
  surface: string;
  textSecondary: string;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  return (
    <View
      testID={`record-surface-${mode}`}
      style={[styles.sportSurface, { backgroundColor: colorWithOpacity(surface, opacity.pressed) }]}
    >
      <SportIcon type={sport} size={iconSize.xxl} color={sportMarkColour(sport, isDark)} />
      <SectionTitle style={styles.sportSurfaceTitle}>
        {t(`activityTypes.${sport}` as never, sport) as string}
      </SectionTitle>
      <Text style={[styles.sportSurfaceCaption, { color: textSecondary }]}>
        {mode === 'indoor'
          ? t('recording.entryIndoorCaption')
          : sport === 'WeightTraining'
            ? t('recording.entryStrengthCaption')
            : t('recording.entryManualCaption')}
      </Text>
    </View>
  );
}

const GPS_STATUS: Record<
  EntryGpsState,
  {
    icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
    level: SignalLevel;
  }
> = {
  checking: { icon: 'crosshairs-question', level: 'idle' },
  ready: { icon: 'crosshairs-gps', level: 'ok' },
  weak: { icon: 'crosshairs', level: 'warn' },
  approximate: { icon: 'map-marker-radius', level: 'warn' },
  none: { icon: 'crosshairs-off', level: 'bad' },
  servicesOff: { icon: 'map-marker-off', level: 'bad' },
};

function useGpsStateLabel(state: EntryGpsState): string {
  const { t } = useTranslation();
  return {
    checking: t('recording.gpsAcquiring'),
    ready: t('recording.gpsReady'),
    weak: t('recording.gpsWeak'),
    approximate: t('recording.gpsApproximate'),
    none: t('recording.gpsNone', 'Location denied'),
    servicesOff: t('recording.gpsServicesOff'),
  }[state];
}

/**
 * The GPS state, once, in the panel: the fix with its accuracy in the athlete's
 * units, or while the state warrants one, the warning in its place. Dismissing
 * the warning returns the line to the fix. The device's location switch has its
 * own action: Android turns it on from here, and iOS has no way in to it, so the
 * line names where it is and offers no button, since the app's settings page
 * does not hold it.
 */
function GpsStatusLine({
  state,
  accuracy,
  warning,
  onTurnOnServices,
  onUpgradePrecision,
  onDismiss,
  surface,
}: {
  state: EntryGpsState;
  accuracy: number | null;
  warning: boolean;
  onTurnOnServices: () => Promise<void>;
  onUpgradePrecision: () => void;
  onDismiss: () => void;
  surface: string;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { icon, level } = GPS_STATUS[state];
  const stateLabel = useGpsStateLabel(state);
  const tint = signalColor(level, isDark);

  if (!warning) {
    const label =
      accuracy == null ? stateLabel : `${stateLabel} · ${formatElevation(accuracy, isMetric)}`;
    return (
      <SignalStatus testID="record-gps-status" level={level} icon={icon} label={label}>
        {state === 'checking' && <Spinner inControl color={tint} />}
      </SignalStatus>
    );
  }

  const canTurnOn = canTurnOnLocationServices();
  const label =
    state === 'servicesOff'
      ? locationServicesOffMessage(t)
      : state === 'none'
        ? t('recording.gpsNone', 'Location denied')
        : state === 'approximate'
          ? t('recording.gpsApproximateWarning')
          : t('recording.gpsWeakWarning');
  return (
    <View style={[styles.warningLine, { backgroundColor: surface }]}>
      <View style={styles.warningBody}>
        <SignalStatus
          testID="record-gps-status"
          variant="line"
          level={level}
          icon={icon}
          label={label}
        >
          {state === 'servicesOff' && canTurnOn ? (
            <Button
              testID="record-gps-turn-on"
              onPress={() => void onTurnOnServices()}
              label={t('recording.gpsServicesTurnOn')}
              variant="ghost"
              size="sm"
            />
          ) : null}
          {state === 'none' && <OpenSettingsButton testID="record-gps-settings" />}
          {state === 'approximate' && (
            <Button
              testID="record-gps-allow-precise"
              onPress={onUpgradePrecision}
              label={t(
                Platform.OS === 'android' ? 'recording.gpsApproximateAllow' : 'common.openSettings'
              )}
              variant="ghost"
              size="sm"
            />
          )}
        </SignalStatus>
      </View>
      <IconButton
        testID="record-gps-warning-dismiss"
        onPress={onDismiss}
        accessibilityLabel={t('common.close')}
      >
        <Icon name="close" size={iconSize.md} color={tint} />
      </IconButton>
    </View>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    gap: ICON_BUTTON_GAP,
  },
  surface: {
    flex: 1,
  },
  map: {
    flex: 1,
  },
  warnings: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.md,
    right: MAP_OVERLAY_RIGHT_INSET,
    gap: spacing.xs,
  },
  warningLine: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: SIGNAL_LINE_RADIUS,
    overflow: 'hidden',
    paddingRight: spacing.xs,
  },
  warningBody: {
    flex: 1,
  },
  sportSurface: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  sportSurfaceTitle: {
    marginTop: spacing.md,
  },
  sportSurfaceCaption: {
    ...typography.body,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  panel: {
    borderTopWidth: stroke.hairline,
    paddingTop: spacing.md,
    paddingHorizontal: spacing.md,
    // The readiness and choice groups sit a step apart.
    gap: spacing.lg,
    // The panel takes at most half the screen, so the map keeps the rest.
    maxHeight: '50%',
  },
  panelScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  panelScrollContent: {
    gap: spacing.sm,
  },
  group: {
    flexShrink: 1,
    gap: spacing.sm,
  },
  readinessGps: {
    flex: 1,
  },
  eventIcon: {
    marginRight: spacing.sm,
  },
  eventDetails: {
    flex: 1,
  },
  eventName: {
    ...typography.bodyBold,
  },
  eventMeta: {
    ...typography.caption,
  },
  chipRow: {
    flexGrow: 1,
    flexShrink: 1,
  },
  chip: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minHeight: layout.minTapTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: layout.borderRadiusMd,
    borderWidth: stroke.one,
  },
  startButton: {
    flexShrink: 0,
    minHeight: layout.minTapTarget + spacing.sm,
  },
});

export const RecordScreen = withScreenBoundary(RecordScreenContent, 'Record');
