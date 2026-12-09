import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, ScrollView, StyleSheet, Platform } from 'react-native';
import { Text } from 'react-native-paper';
import {
  Button,
  ICON_BUTTON_GAP,
  IconButton,
  ScreenSafeAreaView,
  ToggleButton,
  useBottomClearance,
  Spinner,
  Card,
  composeAccessibilityLabel,
} from '@/shared/ui';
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
import { useMetricSystem, useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { recordingOwnerId } from '@/shared/app/recordingOwner';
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
import {
  getRecordingMode,
  defaultEntrySport,
  entrySportChips,
  recordingEntryHref,
  locationServicesOffMessage,
  type EntryGpsState,
  useRecordingStore,
  useEntryLocation,
  useForgetAbandonedRouteChoice,
  BatteryOptimisationNudge,
  OutsideAppNotice,
  RecordingGate,
  RecordingMap,
  useCanRecord,
  useRecordingPreferences,
  useLibrarySports,
  usePermissionUpgrade,
  useSwitchToApiKey,
  useUploadPermissionStore,
  promptInterruptedRecording,
  sessionReturnRoute,
} from '@/features/recording';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { useNearbyRouteOverlay } from '@/shared/app/useNearbyRouteOverlay';
import type { RouteOverlaySheetInput } from '@/app/sheets/route-overlay';
import { getEngine } from '@/shared/native/engine';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';
import { readPlannedWorkouts } from '@/features/home';
import { replaceTo, navigateTo } from '@/shared/app/navigation';
import { formatDuration, formatElevation } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import { SessionSensorList, useEntrySensors } from '@/features/sensors';
import type { ActivityTypeSheetInput } from '@/app/sheets/activity-type';
import { sync, type FfiPlannedEvent } from 'veloqrs';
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

  // Null until the athlete chooses, so the default follows the recent list
  // once preferences load rather than freezing on the first empty read.
  const [chosenSport, setChosenSport] = useState<ActivityType | null>(null);
  const sport = chosenSport ?? defaultEntrySport(recentTypes);
  const mode = getRecordingMode(sport);
  const librarySports = useLibrarySports();
  const chips = useMemo(
    () => entrySportChips(recentTypes, sport, librarySports),
    [recentTypes, sport, librarySports]
  );
  const [gpsWarningDismissed, setGpsWarningDismissed] = useState(false);

  // Read at first render rather than in an effect. An engine that is not open
  // yet answers empty either way, and the subscriptions below recover it.
  const [todayEvents, setTodayEvents] = useState<FfiPlannedEvent[]>(() => {
    const today = formatLocalDate(new Date());
    return readPlannedWorkouts(today, today);
  });

  const gps = useEntryLocation(mode === 'gps' && sessionStatus === 'idle');
  useEntrySensors(gps.promptSettled);
  const route = useNearbyRouteOverlay({
    activityType: sport,
    location: gps.location,
    enabled: mode === 'gps',
  });

  // A session is already in the store (cold navigation, notification tap, FAB
  // while recording, or a stopped ride not saved yet) - go straight back to it
  // instead of the entry screen.
  useEffect(() => {
    const auth = useAuthStore.getState();
    const session = useRecordingStore.getState();
    const owner = recordingOwnerId();
    if (!auth.isAuthenticated || !owner || session.athleteId !== owner) return;
    const route = sessionReturnRoute(session);
    if (route) replaceTo(route);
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

  // Today's planned workouts. The stored day is read in the initialiser above,
  // so the first paint has it; this asks Rust to refresh the day. The refresh
  // stores a `calendar` body and announces that alone, and a full sync rewrites
  // the calendar and settles on `activities`, so both re-read.
  useEffect(() => {
    const today = formatLocalDate(new Date());
    const engine = getEngine();
    if (!engine) return undefined;
    const reread = () => setTodayEvents(readPlannedWorkouts(today, today));
    const offCalendar = engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      if (payloadKind(payload) !== 'calendar') return;
      reread();
    });
    const offActivities = engine.subscribe('activities', reread);
    sync.syncCalendarEvents(today, today);
    return () => {
      offCalendar();
      offActivities();
    };
  }, []);

  const started = useRef(false);
  useForgetAbandonedRouteChoice(started);
  const start = useCallback((type: ActivityType, pairedEventId?: number) => {
    haptics.medium();
    started.current = true;
    // The live screen takes this screen's place, so back from a ride under way never lands on
    // a Start button for a ride that is already recording.
    replaceTo(recordingEntryHref(type, pairedEventId));
  }, []);

  const openSheet = useSheetOpener();
  const chooseFromSheet = useCallback(async () => {
    const result = await openSheet<ActivityTypeSheetInput, ActivityType>('sheets/activity-type', {
      selectedType: sport,
      mode: 'recording',
    });
    if (result.kind === 'selected') setChosenSport(result.value);
  }, [openSheet, sport]);

  const chooseRoute = route.choose;
  const openRoutePicker = useCallback(async () => {
    const result = await openSheet<RouteOverlaySheetInput, string | null>('sheets/route-overlay', {
      activityType: sport,
      selectedRouteId: route.followedRouteId,
      nearby: route.nearby,
    });
    if (result.kind === 'selected') chooseRoute(result.value);
  }, [openSheet, sport, route.followedRouteId, route.nearby, chooseRoute]);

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
          error={upgradeError ?? apiKey.error}
        />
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
          <BatteryOptimisationNudge />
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
        {/* The GPS state, once: the fix with its accuracy, or the warning in its place */}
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

        <ScrollView
          testID="record-panel-scroll"
          style={styles.panelScroll}
          contentContainerStyle={styles.panelScrollContent}
        >
          {/* Today's planned workout - only when something is planned */}
          {todayEvents.map((event) => (
            <Card
              key={event.id}
              variant="outline"
              testID={`record-event-${event.id}`}
              style={eventCardLayout}
              onPress={() => start(toActivityType(event.sport), event.id)}
              accessibilityRole="button"
              accessibilityLabel={composeAccessibilityLabel(
                event.name,
                event.movingTime != null ? formatDuration(event.movingTime) : undefined,
                t('recording.followWorkout')
              )}
            >
              <SportIcon
                type={toActivityType(event.sport)}
                size={iconSize.lg}
                color={sportMarkColour(toActivityType(event.sport), isDark)}
                style={styles.eventIcon}
              />
              <View style={styles.eventDetails}>
                <NameText style={[styles.eventName, { color: textPrimary }]}>{event.name}</NameText>
                {event.movingTime != null && (
                  <Text style={[styles.eventMeta, { color: textSecondary }]}>
                    {formatDuration(event.movingTime)}
                  </Text>
                )}
              </View>
              <Text
                style={[
                  styles.followLabel,
                  { color: isDark ? darkColors.actionLink : colors.actionLink },
                ]}
              >
                {t('recording.followWorkout')}
              </Text>
            </Card>
          ))}

          {/* The paired sensors, or the way to add one */}
          <SessionSensorList />
        </ScrollView>

        {/* The sport: recent ones as chips, the full list behind More */}
        <ScrollView
          testID="record-sport-row"
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipScroll}
          contentContainerStyle={styles.chipRow}
        >
          {chips.map((type) => {
            const selected = type === sport;
            return (
              <ToggleButton
                key={type}
                testID={`record-type-${type}`}
                label={t(`activityTypes.${type}` as never, type) as string}
                selected={selected}
                onPress={() => setChosenSport(type)}
                // The sport's own colour is part of how its chip is told apart.
                icon={{ sport: type, ink: sportMarkColour(type, isDark) }}
              />
            );
          })}
          <Button
            testID="record-sport-more"
            label={t('recording.moreSports')}
            variant="secondary"
            size="sm"
            opensMenu
            onPress={chooseFromSheet}
          />
        </ScrollView>

        {/* One Start, labelled with what it starts */}
        <Button
          testID="record-start"
          label={t('recording.startSport', { sport: sportLabel })}
          onPress={() => start(sport)}
          icon={mode === 'manual' ? 'pencil' : 'play'}
          style={styles.startButton}
        />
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
        {mode === 'indoor' ? t('recording.entryIndoorCaption') : t('recording.entryManualCaption')}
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

const eventCardLayout = { flexDirection: 'row', alignItems: 'center' } as const;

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
    right: spacing.md,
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
    gap: spacing.md,
    // The panel takes at most half the screen, so the map keeps the rest.
    maxHeight: '50%',
  },
  panelScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  panelScrollContent: {
    gap: spacing.md,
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
    marginTop: spacing.xxs,
  },
  followLabel: {
    ...typography.bodyBold,
    marginLeft: spacing.sm,
  },
  chipScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  chipRow: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  startButton: {
    flexShrink: 0,
    minHeight: layout.minTapTarget + spacing.md,
  },
});

export default withScreenBoundary(RecordScreenContent, 'Record');
