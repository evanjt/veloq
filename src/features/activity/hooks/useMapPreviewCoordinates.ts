import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getEngine } from '@/shared/native/engine';
import { useEngineReady } from '@/shared/native/useEngineReady';
import {
  PREVIEW_STREAM_TYPES,
  readStreams,
  requestStreams,
} from '@/features/activity/lib/engineStreams';
import { bodyNamed, useEngineBody } from '@/shared/native/engineBodies';
import { queryKeys } from '@/shared/query/queryKeys';
import { CACHE } from '@/shared/app/constants';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { activities, decodeCoords } from 'veloqrs';
import { previewLineFromStreams, previewLineOf } from '@/shared/geo/polyline';
import type { LatLng } from '@/shared/geo/polyline';
import type { ActivityStreams } from '@/types';
import type { PreviewTrack } from '@/features/home';
import { deleteCameraOverride, deleteTerrainPreviewsForActivity } from '@/features/maps';

/**
 * Drop the preview line of every activity whose stored track was replaced.
 *
 * Mounted once for the life of the app rather than per card: the announcement
 * names the ids, and a card that is not on screen has no query to invalidate.
 * This is what lets the read above be keyed on the activity alone.
 */
export function useMutatedPreviewTracks(): void {
  const queryClient = useQueryClient();
  const ready = useEngineReady();

  useEffect(() => {
    const engine = getEngine();
    if (!ready || !engine) return undefined;
    const unsubscribeMutated = engine.subscribe('gpsTracksMutated', (payload) => {
      if (!payload || !('activityIds' in payload)) return;
      for (const id of payload.activityIds) {
        queryClient.invalidateQueries({ queryKey: queryKeys.activities.previewTrack(id) });
        void deleteTerrainPreviewsForActivity(id);
      }
    });
    // A removal drops the pictures drawn from the track, which hold the route
    // whether the activity went or only its track. The saved camera is keyed on
    // the activity alone, so it goes only when the activity does.
    const unsubscribeRemoved = engine.subscribe('activitiesRemoved', (payload) => {
      if (!payload || !('activityIds' in payload)) return;
      const activityGone = 'activityGone' in payload && payload.activityGone === true;
      for (const id of payload.activityIds) {
        queryClient.invalidateQueries({ queryKey: queryKeys.activities.previewTrack(id) });
        void deleteTerrainPreviewsForActivity(id);
        if (activityGone) void deleteCameraOverride(id);
      }
    });
    return () => {
      unsubscribeMutated();
      unsubscribeRemoved();
    };
  }, [ready, queryClient]);
}

/**
 * Re-read the preview line of an activity whose track has just been stored.
 *
 * The twin of the hook above, and mounted beside it for the same reason: the
 * announcement names one id and a card that is not on screen has no query to
 * invalidate. The two channels are not the same event. `gpsTracksMutated`
 * names tracks that were *replaced*, which is a re-ingest; `gpsTrackStored`
 * names one arriving for the first time, which is the bulk GPS run filling a
 * fresh install. Only the first had a subscriber, so on a first launch the
 * head's tracks landed within seconds and no card asked for a render until its
 * own duplicate body arrived or the sync moved on.
 */
export function useStoredPreviewTracks(): void {
  const queryClient = useQueryClient();
  const ready = useEngineReady();

  useEffect(() => {
    const engine = getEngine();
    if (!ready || !engine) return undefined;
    return engine.subscribe('gpsTrackStored', (payload) => {
      if (!payload || !('activityId' in payload)) return;
      const { activityId } = payload as { activityId?: unknown };
      if (typeof activityId !== 'string' || !activityId) return;
      queryClient.invalidateQueries({ queryKey: queryKeys.activities.previewTrack(activityId) });
    });
  }, [ready, queryClient]);
}

/**
 * Provides GPS coordinates for activity map previews.
 *
 * Priority: startup pre-fetched data → engine SQLite → lightweight API fallback.
 * On warm startup, the startup data provides tracks instantly (no FFI or network).
 */
export function useMapPreviewCoordinates(
  activityId: string,
  hasGpsData: boolean,
  startupTrack?: PreviewTrack | undefined
): {
  coordinates: LatLng[];
  altitude: ArrayLike<number> | undefined;
  isLoading: boolean;
} {
  // 1. Use startup pre-fetched data if available (zero cost)
  // 2. Try the engine's preview line (instant for synced activities)
  //
  // The preview line is the cached signature, about a hundred points, and the
  // same one the startup bundle hands the first cards. Reading the stored
  // track here instead decoded the whole blob and boxed one record per point
  // for a thumbnail that draws at a hundred.
  //
  // Keyed on the activity rather than on the coarse `activities` trigger,
  // which every card followed: a sync settling re-read and re-boxed the track
  // of every card on screen and invalidated the camera memos under it. A
  // preview line does move for an activity that already has one, because a
  // re-ingest with different points recomputes the signature, so the engine
  // names those ids and `useMutatedPreviewTracks` drops exactly their keys.
  const previewEnabled = hasGpsData && !startupTrack && !!activityId;
  const { data: previewPoints, status: previewStatus } = useQuery({
    queryKey: queryKeys.activities.previewTrack(activityId),
    queryFn: () => {
      const track = activities.getPreviewTrack(activityId);
      if (!track) return null;
      const points = decodeCoords(track.encodedCoords);
      return points.length > 0 ? points : null;
    },
    enabled: previewEnabled,
    staleTime: Infinity,
    gcTime: CACHE.HOUR,
  });
  const engineResult = previewPoints ?? null;

  // 3. Lightweight API fallback - only fires when neither startup nor engine has data
  const needsFetch = hasGpsData && !startupTrack && previewStatus !== 'pending' && !engineResult;

  // The bulk GPS run fetches the same `latlng` and `altitude` off the same
  // endpoint for the ids it holds, so a card asking for its own while the run
  // is on it is the second download of one track, on the Interactive lane the
  // rest of the app's taps use. The track's own arrival fills the card
  // instead, through `useStoredPreviewTracks` above. The set is empty whenever
  // no run is going, so this costs a card outside one nothing.
  const bulkRunHasIt = useSyncDateRange((s) => s.gpsSyncPendingIds.has(activityId));
  const { data: streams, isLoading: isFetching } = useQuery<ActivityStreams | null>({
    queryKey: queryKeys.activities.mapPreview(activityId),
    queryFn: () => readStreams(activityId, PREVIEW_STREAM_TYPES),
    staleTime: Infinity,
    gcTime: 1000 * 60 * 10,
    enabled: needsFetch,
  });

  // Presence comes from the query rather than a second read in the render
  // body: this hook runs once per feed card, so the probe was a body read and
  // a parse per card per render for a boolean the query already has.
  useEngineBody(
    streams != null,
    () => requestStreams(activityId, PREVIEW_STREAM_TYPES),
    queryKeys.activities.mapPreview(activityId),
    needsFetch && streams !== undefined && !bulkRunHasIt,
    bodyNamed(['streams'], activityId)
  );

  // 4. One line for every source. Startup and engine hand over decoded points
  // with their elevations and both turn into coordinates and altitude through
  // `previewLineOf`, so a card and a detail reading the same stored line get
  // the same camera input. Only the API fallback builds them from the streams.
  const line = useMemo((): { coordinates: LatLng[]; altitude: ArrayLike<number> | undefined } => {
    const points = startupTrack?.points ?? engineResult;
    if (points) return previewLineOf(points);
    if (streams?.latlng && streams.latlng.length > 0) {
      return previewLineFromStreams(streams.latlng, streams.altitude);
    }
    return { coordinates: [], altitude: undefined };
  }, [startupTrack, engineResult, streams]);
  const { coordinates, altitude } = line;

  return {
    coordinates,
    altitude,
    isLoading: (previewEnabled && previewStatus === 'pending') || (needsFetch && isFetching),
  };
}
