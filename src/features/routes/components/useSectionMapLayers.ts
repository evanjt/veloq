import { useMemo } from 'react';

import type { FrequentSection, RoutePoint } from '@/types';
import { EMPTY_FEATURE_COLLECTION } from '@/features/maps';
import { isPositioned } from '@/shared/geo/routePreview';

type FeatureOrCollection = GeoJSON.FeatureCollection | GeoJSON.Feature;

interface SectionMapLayersInput {
  section: FrequentSection;
  displayPoints: RoutePoint[];
  shadowTrack?: [number, number][] | undefined;
  highlightedActivityId?: string | null | undefined;
  highlightedLapPoints?: RoutePoint[] | undefined;
  allActivityTraces?: Record<string, RoutePoint[]> | undefined;
  trimRange?: { start: number; end: number } | null | undefined;
  extensionTrack?: RoutePoint[] | null | undefined;
}

export interface SectionMapLayers {
  sectionGeoJSON: FeatureOrCollection;
  trimmedGeoJSON: FeatureOrCollection;
  shadowGeoJSON: FeatureOrCollection;
  extensionGeoJSON: FeatureOrCollection;
  allTracesFeatureCollection: GeoJSON.FeatureCollection;
  hasAllTraces: boolean;
  /** MapLibre filter expression, or undefined when nothing is highlighted. */
  highlightedTraceFilter: unknown[] | undefined;
  highlightedTraceGeoJSON: FeatureOrCollection;
  highlightedLapGeoJSON: FeatureOrCollection;
}

function isFinitePoint(p: RoutePoint): boolean {
  return isPositioned(p.lat, p.lng);
}

function lineFeature(
  points: RoutePoint[],
  properties: GeoJSON.GeoJsonProperties = {}
): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'LineString',
      coordinates: points.map((p) => [p.lng, p.lat]),
    },
  };
}

// Builds every GeoJSON overlay the section map renders: the section polyline,
// the trimmed/shadow/extension overlays for bounds editing,
// and the pre-loaded activity traces used for fast scrubbing.
export function useSectionMapLayers({
  section,
  displayPoints,
  shadowTrack,
  highlightedActivityId,
  highlightedLapPoints,
  allActivityTraces,
  trimRange,
  extensionTrack,
}: SectionMapLayersInput): SectionMapLayers {
  const sectionGeoJSON = useMemo<FeatureOrCollection>(() => {
    const validPoints = displayPoints.filter(isFinitePoint);
    if (validPoints.length < 2) return EMPTY_FEATURE_COLLECTION;
    return lineFeature(validPoints);
  }, [displayPoints]);

  // In expand mode trim indices are relative to extensionTrack, not the polyline.
  const trimmedGeoJSON = useMemo<FeatureOrCollection>(() => {
    if (!trimRange) return EMPTY_FEATURE_COLLECTION;
    const sourcePoints =
      extensionTrack && extensionTrack.length > 0 ? extensionTrack : displayPoints;
    if (sourcePoints.length < 2) return EMPTY_FEATURE_COLLECTION;
    const validPoints = sourcePoints
      .slice(trimRange.start, trimRange.end + 1)
      .filter(isFinitePoint);
    if (validPoints.length < 2) return EMPTY_FEATURE_COLLECTION;
    return lineFeature(validPoints);
  }, [displayPoints, extensionTrack, trimRange]);

  const shadowGeoJSON = useMemo<FeatureOrCollection>(() => {
    if (!shadowTrack || shadowTrack.length < 2) return EMPTY_FEATURE_COLLECTION;
    const validCoords = shadowTrack.filter(([lat, lng]) => isPositioned(lat, lng));
    if (validCoords.length < 2) return EMPTY_FEATURE_COLLECTION;
    return {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: validCoords.map(([lat, lng]) => [lng, lat]),
      },
    };
  }, [shadowTrack]);

  const extensionGeoJSON = useMemo<FeatureOrCollection>(() => {
    if (!extensionTrack || extensionTrack.length < 2) return EMPTY_FEATURE_COLLECTION;
    const validCoords = extensionTrack.filter(isFinitePoint);
    if (validCoords.length < 2) return EMPTY_FEATURE_COLLECTION;
    return lineFeature(validCoords);
  }, [extensionTrack]);

  const allTracesFeatureCollection = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!allActivityTraces || Object.keys(allActivityTraces).length === 0)
      return EMPTY_FEATURE_COLLECTION;
    const features = Object.entries(allActivityTraces)
      .map(([activityId, points]) => {
        if (!points) return null;
        const validPoints = points.filter(isFinitePoint);
        if (validPoints.length < 2) return null;
        return lineFeature(validPoints, { activityId, id: activityId });
      })
      .filter((f): f is NonNullable<typeof f> => f !== null);
    return { type: 'FeatureCollection', features };
  }, [allActivityTraces]);

  const hasAllTraces = allTracesFeatureCollection.features.length > 0;

  const highlightedTraceFilter = useMemo<unknown[] | undefined>(() => {
    if (!highlightedActivityId || !hasAllTraces) return undefined;
    return ['==', ['get', 'activityId'], highlightedActivityId];
  }, [highlightedActivityId, hasAllTraces]);

  // Fallback trace when allActivityTraces is not provided. Lap points win, then
  // the section's stored trace for the highlighted activity.
  const highlightedTraceGeoJSON = useMemo<FeatureOrCollection>(() => {
    if (hasAllTraces) return EMPTY_FEATURE_COLLECTION;

    if (highlightedLapPoints && highlightedLapPoints.length > 1) {
      const validPoints = highlightedLapPoints.filter(isFinitePoint);
      if (validPoints.length < 2) return EMPTY_FEATURE_COLLECTION;
      return lineFeature(validPoints, { id: 'highlighted-lap' });
    }

    if (highlightedActivityId && section.activityTraces) {
      const activityTrace = section.activityTraces[highlightedActivityId];
      if (activityTrace && activityTrace.length > 1) {
        const validPoints = activityTrace.filter(isFinitePoint);
        if (validPoints.length < 2) return EMPTY_FEATURE_COLLECTION;
        return lineFeature(validPoints, { id: highlightedActivityId });
      }
    }

    return EMPTY_FEATURE_COLLECTION;
  }, [highlightedActivityId, highlightedLapPoints, section.activityTraces, hasAllTraces]);

  const highlightedLapGeoJSON = useMemo<FeatureOrCollection>(() => {
    if (!highlightedLapPoints || highlightedLapPoints.length < 2) return EMPTY_FEATURE_COLLECTION;
    const validPoints = highlightedLapPoints.filter(isFinitePoint);
    if (validPoints.length < 2) return EMPTY_FEATURE_COLLECTION;
    return lineFeature(validPoints, { id: 'highlighted-lap' });
  }, [highlightedLapPoints]);

  return {
    sectionGeoJSON,
    trimmedGeoJSON,
    shadowGeoJSON,
    extensionGeoJSON,
    allTracesFeatureCollection,
    hasAllTraces,
    highlightedTraceFilter,
    highlightedTraceGeoJSON,
    highlightedLapGeoJSON,
  };
}
