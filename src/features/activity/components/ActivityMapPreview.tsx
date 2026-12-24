import { useDrawnMapStyle } from '@/features/maps';
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { View, Image, StyleSheet } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { getMapLibreBounds } from '@/shared/geo/polyline';
import { useMapPreferences } from '@/features/settings';
import {
  atTerrainPose,
  terrainPoseRedrawOwed,
  calculateFlatCamera,
  deleteSupersededTerrainPreviews,
  deleteTerrainPreview,
  getTerrainPreviewUri,
  getTerrainPreviewPose,
  hasTerrainPreview,
  resolveTerrain3D,
  isTerrainCacheInitialised,
  isTerrainPreviewDowngraded,
  onTerrainCacheReady,
  subscribeSnapshot,
  subscribeSnapshotFailure,
  useTerrainPose,
  type TerrainSnapshotWebViewRef,
} from '@/features/maps';
import { elevatedGround } from '@/shared/ui/elevatedGround';
import { StaticCompassArrow, Spinner, useLargeText } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { useIsOnline } from '@/shared/app/NetworkContext';
import { terrainPoseWindowClass } from '@/shared/app/screenHeaders';
import { useSheetWindow } from '@/shared/app/TopSafeAreaContext';
import { useReconnect } from '@/shared/app/useRetryTriggers';
import { useSyncState, useTrackStep } from '@/shared/native/useSyncStatus';
import { useMapPreviewCoordinates } from '../hooks/useMapPreviewCoordinates';
import { isWithinPreviewRange, onPreviewRangeChange } from '../lib/previewRange';
import { mapPreviewState, tracksOwed } from '../lib/mapPreviewState';
import { useTheme } from '@/shared/app';
import { colorWithOpacity, iconSize, layout, opacity, spacing } from '@/theme';
import {
  CARD_FIT_INSET,
  CARD_FIT_INSET_CLEAR,
  CARD_FOOTER_CLEARANCE,
} from '@/features/activity/lib/cardLayout';
import type { FeedCard } from '@/types';
import { toActivityType } from '@/types';
import { terrain3DModeFor } from '../lib/terrain3DModeFor';
import type { PreviewTrack } from '@/features/home';
import { debug } from '@/shared/debug/debug';
import { freshLoginTimeline } from '@/shared/debug/freshLoginTimeline';

const log = debug.create('ActivityMapPreview');

interface ActivityMapPreviewProps {
  activity: FeedCard;
  height?: number | undefined;
  index?: number | undefined;
  /** Ref to the shared snapshot WebView for requesting 3D terrain previews */
  snapshotRef?: React.RefObject<TerrainSnapshotWebViewRef | null> | undefined;
  /** Pre-fetched GPS track from startup data (avoids individual FFI/API calls) */
  startupTrack?: PreviewTrack | undefined;
  /** Whether the snapshot WebView workers are mounted and ready */
  snapshotReady?: boolean | undefined;
}

export const ActivityMapPreview = React.memo(function ActivityMapPreview({
  activity,
  height = 160,
  index = 0,
  snapshotRef,
  snapshotReady = false,
  startupTrack,
}: ActivityMapPreviewProps) {
  const mapPreviewStart = __DEV__ && index < 3 ? performance.now() : 0;
  // Read focus locally so a tab switch re-renders only this leaf preview, not the
  // whole ActivityCard. The snapshot effect below defers requests when unfocused.
  const screenFocused = useIsFocused();
  // The large-text card draws its header and stats outside the map.
  const fitInset = useLargeText() ? CARD_FIT_INSET_CLEAR : CARD_FIT_INSET;
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { getStyleForActivity, getTerrain3DMode, hasActivityOverride, getActivityCamera } =
    useMapPreferences();
  // A body with no sport falls back to Other in every helper, as it always has.
  const sport = toActivityType(activity.sportType);
  const mapStyle = useDrawnMapStyle(getStyleForActivity(sport, activity.id), activity.imagerySharp);
  const activityColor = sportMarkColour(sport, isDark);
  const terrain3DMode = terrain3DModeFor(getTerrain3DMode, activity);
  const savedCamera = getActivityCamera(activity.id) ?? null;

  const [cacheReady, setCacheReady] = useState(() => isTerrainCacheInitialised());
  useEffect(() => {
    if (cacheReady) return undefined;
    return onTerrainCacheReady(() => setCacheReady(true));
  }, [cacheReady]);

  // Check if activity has GPS data available
  const hasGpsData = activity.hasGps;

  // Engine-first GPS coordinates (startup pre-fetched → engine SQLite → API fallback)
  const {
    coordinates: validCoordinates,
    altitude,
    isLoading,
  } = useMapPreviewCoordinates(activity.id, !!hasGpsData, startupTrack);

  const bounds = useMemo(() => getMapLibreBounds(validCoordinates), [validCoordinates]);

  // A running sync can still deliver a track this card does not hold yet, so
  // the state is the pair and not the absence alone.
  const syncState = useSyncState();
  const trackStep = useTrackStep();
  const previewState = mapPreviewState({
    hasGpsData: !!hasGpsData,
    isLoading,
    hasTrack: !!bounds && validCoordinates.length > 0,
    isSyncing: tracksOwed(syncState, trackStep),
  });

  const lngLatCoords = useMemo(
    () => validCoordinates.map((c) => [c.longitude, c.latitude] as [number, number]),
    [validCoordinates]
  );

  // The same verdict the context menu and the detail view show.
  const verdict = useMemo(
    () =>
      resolveTerrain3D({
        mode: terrain3DMode,
        coordinates: lngLatCoords,
        altitude,
        gain: activity.elevationGain ?? NaN,
        distance: activity.distance ?? NaN,
        override: savedCamera,
      }),
    [terrain3DMode, lngLatCoords, altitude, activity.elevationGain, activity.distance, savedCamera]
  );
  const { show3D, pinned: cameraPinned } = verdict;
  const flat = !show3D || !verdict.camera;

  // Mounted is not the same as near enough to be worth rendering. The list
  // keeps two to three screens either side alive for smooth scrolling; a render
  // is only worth starting for a card on screen or one screen from it, and this
  // re-asks that question when the feed says the viewport moved.
  const [inRange, setInRange] = useState(() => isWithinPreviewRange(index));
  useEffect(() => {
    const update = () => setInRange(isWithinPreviewRange(index));
    update();
    return onPreviewRangeChange(update);
  }, [index]);

  // The angle the engine keeps for this activity, which the stand-in, the drape and the
  // activity's map all draw. It is asked for only when the drape is about to be drawn.
  const holdsDrape =
    hasTerrainPreview(activity.id, mapStyle, true) &&
    !isTerrainPreviewDowngraded(activity.id, mapStyle, true);
  const windowClass = terrainPoseWindowClass(useSheetWindow());
  // The angle the held drape was drawn at. One drawn with no engine angle records no window
  // class, so the card asks the engine again once for this mount, which the engine's own backoff
  // bounds.
  const drawnPose = holdsDrape ? getTerrainPreviewPose(activity.id, mapStyle, true) : null;
  const drawnAtFallback = holdsDrape && drawnPose !== null && drawnPose.windowClass === undefined;
  const { pose, settled: poseSettled } = useTerrainPose(activity.id, {
    windowClass,
    stored: windowClass === 'panel' ? activity.terrainPosePanel : activity.terrainPose,
    wanted:
      !flat &&
      !cameraPinned &&
      screenFocused &&
      inRange &&
      validCoordinates.length >= 2 &&
      (!holdsDrape || drawnAtFallback),
  });
  // The held drape is at an angle that is not the activity's stored one: redraw it in the
  // background and keep it on screen meanwhile.
  const poseRedrawOwed =
    holdsDrape && !flat && !cameraPinned && terrainPoseRedrawOwed(drawnPose, pose, windowClass);
  // The angle a redraw was asked at, so one that comes back at another angle is not asked for
  // again in a loop.
  const redrawnAtRef = useRef<string | null>(null);
  const terrainCamera = useMemo(() => atTerrainPose(verdict, pose).camera, [verdict, pose]);

  // The camera the snapshot is taken with, and the one the credit line is
  // derived from: satellite sources are regional, so the text has to name the
  // imagery actually baked into the image.
  const snapshotCamera = useMemo(
    () => (!flat && terrainCamera ? terrainCamera : calculateFlatCamera(lngLatCoords)),
    [flat, lngLatCoords, terrainCamera]
  );

  // Cached basemap snapshot for this activity, style and render. The drape and
  // the flat basemap are two entries, so a 3D toggle is a miss rather than a
  // flag the process has to survive.
  const [terrainImageUri, setTerrainImageUri] = useState<string | null>(() =>
    hasTerrainPreview(activity.id, mapStyle, !flat)
      ? getTerrainPreviewUri(activity.id, mapStyle, !flat)
      : null
  );

  // The snapshot pipeline gave up on this activity: every rung of the failover
  // ladder is exhausted. Distinguished from pending because the two cards are
  // different, a spinner against the "nothing to draw" mark, and a spinner
  // that will never resolve is dishonest.
  const [snapshotFailed, setSnapshotFailed] = useState(false);

  // Cached images this card could not decode, for the render it is on. The
  // first is dropped and drawn again; a second means the redraw is broken too,
  // and asking again would loop, so the card settles on the failed mark.
  const [brokenImages, setBrokenImages] = useState(0);

  // Every rung of the ladder needs the network, so offline there is nothing to
  // wait for. Without this the card spins until a terminal failure arrives,
  // which is the pipeline's staleness watchdog or the failure event at the end
  // of the retry ladder. Read each render rather than latched at mount, so the
  // network coming back puts the card back on the spinner it belongs on.
  const isOnline = useIsOnline();

  // Reset image when map style or 3D preference changes
  useEffect(() => {
    setBrokenImages(0);
    if (hasTerrainPreview(activity.id, mapStyle, !flat)) {
      setTerrainImageUri(getTerrainPreviewUri(activity.id, mapStyle, !flat));
    } else {
      setTerrainImageUri(null);
    }
  }, [mapStyle, activity.id, cacheReady, flat]);

  // Subscribe to snapshot completion/failure events for this activity.
  //
  // A card the athlete has overridden keeps one render. The renders it
  // supersedes go once the new one has landed, never before, so a failed
  // re-render leaves the card with the image it already had.
  useEffect(() => {
    return subscribeSnapshot(activity.id, (uri, identity) => {
      // A render queued before the style or mode changed can finish after it.
      // It is saved under its own key and is not what this card is showing.
      if (identity && (identity.mapStyle !== mapStyle || identity.is3D !== !flat)) return;
      setSnapshotFailed(false);
      setTerrainImageUri(uri);
      if (hasActivityOverride(activity.id)) {
        void deleteSupersededTerrainPreviews(activity.id, mapStyle, !flat);
      }
    });
  }, [activity.id, hasActivityOverride, mapStyle, flat]);

  useEffect(() => {
    return subscribeSnapshotFailure(activity.id, () => {
      setSnapshotFailed(true);
    });
  }, [activity.id]);

  // A render that failed offline failed for want of tiles, and nothing in the
  // pipeline asks again when they become reachable. The reconnect edge clears
  // the mark and re-runs the request below for a card that would ask at all:
  // in range, with no stored preview and a redraw that is not itself broken.
  // The pool keeps its own cap, so a feed of failed cards does not flood it.
  const [reconnects, setReconnects] = useState(0);
  useReconnect(() => {
    if (!snapshotFailed || !inRange || terrainImageUri || brokenImages > 1) return;
    setSnapshotFailed(false);
    setReconnects((n) => n + 1);
  });

  // This mount drew a stand-in at the request angle before the engine answered, so the drape
  // it then asks for is the one that follows a first paint.
  const standInAtRequestAngleRef = useRef(false);

  // Request a basemap snapshot for every card with coordinates - the 3D
  // terrain drape when the activity qualifies, a flat top-down basemap
  // otherwise. FlatList windowing is the throttle: only near-viewport cards
  // mount.
  // Deferred until the feed screen is focused - avoids competing with the detail view's map
  useEffect(() => {
    if (!screenFocused) return;
    if (!inRange) return;
    if (validCoordinates.length < 2) return;
    if (brokenImages > 1) return;
    // What is on screen and what to ask for are two decisions. A flat stand-in
    // is served either way, because a card is never blanked to redraw it, but
    // it is not the render that was asked for, so the card asks again. The pool
    // caps how often.
    const downgraded = isTerrainPreviewDowngraded(activity.id, mapStyle, !flat);
    const redrawKey = pose ? `${windowClass}:${pose.bearing}:${pose.pitch}` : null;
    const redraw = poseRedrawOwed && !downgraded && redrawKey !== redrawnAtRef.current;
    if (hasTerrainPreview(activity.id, mapStyle, !flat)) {
      setTerrainImageUri(getTerrainPreviewUri(activity.id, mapStyle, !flat));
      if (!downgraded && !redraw) return;
    }

    // If WebView workers aren't available yet, skip - they'll mount shortly (500ms deferred)
    // and the effect re-runs when snapshotReady changes
    if (!snapshotRef?.current) return;

    const request = {
      activityId: activity.id,
      coordinates: lngLatCoords,
      camera: snapshotCamera,
      fitInset,
      cameraPinned,
      windowClass: pose ? windowClass : undefined,
      mapStyle,
      // The athlete changed this one card's map, so it does not wait behind
      // every card the feed has mounted.
      priority: hasActivityOverride(activity.id),
    };
    if (flat) {
      log.log(`Requesting flat snapshot for ${activity.id}`);
      snapshotRef.current.requestSnapshot({
        ...request,
        flat: true,
        standIn: false,
        firstPaint: false,
        upgrade: downgraded,
      });
      return;
    }
    // The drape is drawn at the activity's angle, so until the engine has answered the card
    // draws only its stand-in, at the request angle, and asks for the drape once it knows.
    if (!poseSettled) {
      if (downgraded) return;
      log.log(`Requesting stand-in for ${activity.id} while its 3D angle is chosen`);
      standInAtRequestAngleRef.current = true;
      snapshotRef.current.requestSnapshot({
        ...request,
        flat: true,
        standIn: true,
        firstPaint: true,
        awaitsPose: true,
        upgrade: false,
      });
      return;
    }
    if (standInAtRequestAngleRef.current || redraw) {
      log.log(`Requesting 3D snapshot for ${activity.id} at its chosen angle`);
      if (redraw) redrawnAtRef.current = redrawKey;
      snapshotRef.current.requestSnapshot({
        ...request,
        flat: false,
        standIn: false,
        firstPaint: false,
        backgroundUpgrade: true,
        upgrade: false,
      });
      return;
    }
    log.log(`Requesting 3D snapshot for ${activity.id}`);
    snapshotRef.current.requestSnapshot({
      ...request,
      flat: !downgraded,
      standIn: !downgraded,
      firstPaint: !downgraded,
      upgrade: downgraded,
    });
  }, [
    screenFocused,
    flat,
    poseSettled,
    snapshotCamera,
    savedCamera,
    cameraPinned,
    lngLatCoords,
    validCoordinates,
    activity.id,
    mapStyle,
    snapshotRef,
    snapshotReady,
    hasActivityOverride,
    inRange,
    brokenImages,
    reconnects,
    fitInset,
    poseRedrawOwed,
    pose,
    windowClass,
  ]);

  if (__DEV__ && mapPreviewStart && index < 3) {
    const hookTime = performance.now() - mapPreviewStart;
    const source = startupTrack
      ? 'startup'
      : validCoordinates.length > 0
        ? 'engine'
        : isLoading
          ? 'loading'
          : 'none';
    const render3d = terrainImageUri ? 'cached' : show3D ? '3D-pending' : 'flat-pending';
    log.log(
      `    🗺️ MapPreview[${index}] hooks: ${hookTime.toFixed(0)}ms | coords: ${validCoordinates.length} | source: ${source} | ${render3d}`
    );
  }

  // No GPS data available for this activity: it recorded no latlng stream
  if (previewState === 'noGps') {
    return (
      <View
        style={[
          styles.placeholder,
          { height, backgroundColor: colorWithOpacity(activityColor, opacity.tint2) },
        ]}
      >
        <Icon name="map-marker-off" size={iconSize.xl} color={activityColor} />
      </View>
    );
  }

  // Still loading streams, or a sync that can still deliver this one.
  if (previewState === 'loading') {
    return (
      <View
        style={[
          styles.placeholder,
          { height, backgroundColor: colorWithOpacity(activityColor, opacity.tint1) },
        ]}
      >
        <Spinner color={activityColor} label={t('common.loading')} />
      </View>
    );
  }

  // The server says this ride has a track and a settled sync left the device
  // with none of it, which is a download owed rather than a ride without GPS.
  // The two drew the same mark, so scrolling back past what has been ingested
  // made every ride there look like an indoor session. The mark is
  // `StrengthTab`'s, which already stands for "awaiting download" on a body
  // the sync has not reached.
  if (previewState === 'awaitingDownload') {
    return (
      <View
        style={[
          styles.placeholder,
          { height, backgroundColor: colorWithOpacity(activityColor, opacity.tint2) },
        ]}
      >
        <Icon name="cloud-download-outline" size={iconSize.xl} color={activityColor} />
      </View>
    );
  }

  // Show the cached basemap snapshot (3D drape or flat) when available
  if (terrainImageUri) {
    // The bearing the picture was drawn with. A flat verdict keeps the analysis's
    // camera for its 3D view but draws the basemap north-up, so `terrainCamera`
    // would point the compass at a bearing the image does not have.
    // An unpinned drape reads the angle its render reported, which is the one
    // drawn even when it was drawn before the activity's angle was stored; a
    // preview that reported none shows no compass.
    const bearing =
      !flat && !cameraPinned
        ? (getTerrainPreviewPose(activity.id, mapStyle, true)?.bearing ?? 0)
        : snapshotCamera.bearing;
    return (
      <View
        style={[styles.container, { height }]}
        testID={`activity-map-preview-ready-${activity.id}`}
      >
        <Image
          accessibilityIgnoresInvertColors
          source={{ uri: terrainImageUri }}
          fadeDuration={0}
          style={styles.terrainImage}
          resizeMode="cover"
          onLoad={() => freshLoginTimeline.markMap(activity.id)}
          onError={({ nativeEvent }) => {
            // Left indexed, the broken file is served again on every mount and
            // the request effect never asks for a new one, so the card spins
            // forever.
            log.log(
              `terrain image failed (${terrainImageUri}): ${nativeEvent?.error ?? 'unknown'} - dropping it`
            );
            void deleteTerrainPreview(activity.id, mapStyle, !flat);
            setTerrainImageUri(null);
            if (brokenImages > 0) setSnapshotFailed(true);
            setBrokenImages((n) => n + 1);
          }}
        />
        {Math.abs(bearing) > 5 && (
          <View
            style={[styles.compassOverlay, elevatedGround('mapOverlay', isDark)]}
            testID="activity-map-preview-compass"
          >
            <StaticCompassArrow bearing={bearing} size={iconSize.sm} />
          </View>
        )}
      </View>
    );
  }

  // Snapshot pending. A card waits on the spinner however long the queue takes:
  // only the pipeline saying it gave up moves it off, so a slow render is never
  // dressed up as a failed one.
  if (!snapshotFailed && isOnline) {
    return (
      <View
        style={[
          styles.placeholder,
          { height, backgroundColor: colorWithOpacity(activityColor, opacity.tint1) },
        ]}
      >
        <Spinner color={activityColor} label={t('common.loading')} />
      </View>
    );
  }

  // Every rung of the ladder is exhausted, or offline and out of reach. The
  // card has a track and cannot draw it, which is the same thing as having no
  // track to draw, so it takes the settled mark for that rather than a spinner
  // nothing will ever resolve.
  return (
    <View
      style={[
        styles.placeholder,
        { height, backgroundColor: colorWithOpacity(activityColor, opacity.tint2) },
      ]}
    >
      <Icon name="map-marker-off" size={iconSize.xl} color={activityColor} />
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
  terrainImage: {
    flex: 1,
  },
  compassOverlay: {
    position: 'absolute',
    bottom: CARD_FOOTER_CLEARANCE,
    right: spacing.smPlus,
    borderRadius: layout.borderRadiusFull,
    width: spacing.lg,
    height: spacing.lg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  placeholder: {
    justifyContent: 'center',
    alignItems: 'center',
  },
});
