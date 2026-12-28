import { useCallback, useEffect, useMemo } from 'react';
import { decodeCoords, FfiFitTerrain, FfiNearbyKind, routes, type FfiPlanOwner } from 'veloqrs';

import type { NearbyRouteView } from '../lib/nearbyRouteView';
import { useRecordingLiveStore } from '../stores/RecordingLiveStore';
import { useRecordingStore } from '../stores/RecordingStore';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import type { ActivityType } from '@/types';
import { shortCoordsFromNative } from '@/shared/ffi/shortPoints';

interface NearbyRouteOverlayInput {
  activityType: ActivityType;
  location: { latitude: number; longitude: number } | null;
  /** False for a sport with no map, which draws and offers nothing. */
  enabled: boolean;
  /** The plan entry the ride was opened for, whose fitting routes the picker lists first. */
  plan?: { owner: FfiPlanOwner; key: string } | null;
}

const NO_LINES = { maxPoints: 2, packed: false } as const;

/** A fix is read again once it has moved by about this fraction of a degree (110 m). */
const FIX_GRID_DEGREES = 1000;

/**
 * The saved routes around the athlete and the one they follow. The engine's places read returns
 * the routes and sections that start within reach of the fix, nearest start first, with each
 * one's length, best time and line; only the routes are offered, since a section cannot be
 * followed. Nothing is followed until the athlete chooses. A choice, "no route" included, holds for that sport from
 * the entry screen through the ride, and is described by the same read wherever the route lies
 * once the ride is recording. Before the start, a remembered route beyond the radius of the fix
 * is stale: it is neither offered nor drawn, and the choice is forgotten.
 */
export function useNearbyRouteOverlay({
  activityType,
  location,
  enabled,
  plan = null,
}: NearbyRouteOverlayInput) {
  const choice = useRecordingLiveStore((s) => s.routeChoice);
  const setRouteChoice = useRecordingLiveStore((s) => s.setRouteChoice);
  const recording = useRecordingStore((s) => s.status !== 'idle');
  const chosenRouteId = choice && choice.activityType === activityType ? choice.routeId : null;

  const readGroups = useEngineRead(['groups']);
  const latitude = location
    ? Math.round(location.latitude * FIX_GRID_DEGREES) / FIX_GRID_DEGREES
    : null;
  const longitude = location
    ? Math.round(location.longitude * FIX_GRID_DEGREES) / FIX_GRID_DEGREES
    : null;

  const rows = useMemo(() => {
    if (!enabled || latitude === null || longitude === null) return [];
    const read =
      readGroups(() =>
        routes.getNearbyPlaces(
          latitude,
          longitude,
          activityType,
          [FfiNearbyKind.Route],
          chosenRouteId ?? undefined
        )
      ) ?? [];
    return read.filter((row) => row.kind === FfiNearbyKind.Route);
  }, [enabled, latitude, longitude, activityType, chosenRouteId, readGroups]);

  const planOwner = plan?.owner;
  const planKey = plan?.key;
  const fitting = useMemo<NearbyRouteView[]>(() => {
    if (!enabled || planOwner === undefined || planKey === undefined) return [];
    const answer = readGroups(() =>
      routes.getFittingPlaces(
        planOwner,
        planKey,
        latitude ?? undefined,
        longitude ?? undefined,
        FfiFitTerrain.All,
        NO_LINES
      )
    );
    return (answer?.places ?? [])
      .filter(({ place }) => place.kind === FfiNearbyKind.Route)
      .map(({ place }) => ({
        id: place.id,
        name: place.name,
        distanceMeters: place.distanceMeters,
        bestTimeSeconds: place.bestTimeSeconds ?? null,
        points: [],
      }));
  }, [enabled, planOwner, planKey, latitude, longitude, readGroups]);

  const stale =
    !recording &&
    chosenRouteId !== null &&
    rows.some((row) => row.id === chosenRouteId && !row.offered);
  const followedRouteId = stale ? null : chosenRouteId;
  useEffect(() => {
    if (stale) setRouteChoice(activityType, null);
  }, [stale, setRouteChoice, activityType]);

  const nearby = useMemo<NearbyRouteView[]>(() => {
    return rows
      .filter((row) => row.offered || (recording && row.id === chosenRouteId))
      .map((row) => ({
        id: row.id,
        name: row.name,
        distanceMeters: row.distanceMeters,
        bestTimeSeconds: row.bestTimeSeconds ?? null,
        points: shortCoordsFromNative(decodeCoords(row.encodedCoords)),
      }));
  }, [rows, recording, chosenRouteId]);

  const followed = useMemo(
    () => (enabled ? (nearby.find((route) => route.id === followedRouteId) ?? null) : null),
    [enabled, nearby, followedRouteId]
  );
  const choose = useCallback(
    (routeId: string | null) => setRouteChoice(activityType, routeId),
    [setRouteChoice, activityType]
  );
  const stopFollowing = useCallback(() => choose(null), [choose]);

  return { nearby, fitting, followed, followedRouteId, choose, stopFollowing };
}
