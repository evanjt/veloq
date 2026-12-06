/**
 * The routes the athlete has today, repainted by the previewed grouping.
 *
 * Nothing is regrouped here. The lines are the ones the routes screen already
 * draws; what the preview decides is which of them share a group at the chosen
 * setting, and the paint says so: the most-ridden group opaque, a pair the
 * setting would merge in the merge colour, and a route whose ride falls out of
 * every group faded to the casing grey, each with its own legend row.
 *
 * Every source stays mounted with an empty FeatureCollection when it has
 * nothing to draw, so a knob move is a data swap and never a layer rebuild.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { decodeCoords } from 'veloqrs';
import { cameraMove, layout, mapPalette, spacing } from '@/theme';
import { useTheme } from '@/shared/app/useTheme';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { Stack } from '@/shared/ui/Stack';
import {
  AttributionOverlay,
  EMPTY_FEATURE_COLLECTION,
  MapKey,
  MapKeySwatch,
  MapSurface,
  boundsOfLngLat,
  type LngLat,
  type MapCameraSpec,
  type MapSourceSpec,
  type MapStyleType,
  type MapSurfaceRef,
  useSurfaceAttribution,
} from '@/features/maps';
import type { PaintedRoute } from '../../lib/groupingParams';
import { groupingLegendRows, groupingPreviewLayers } from '../../lib/groupingLegend';
import { groupingAreaBounds } from '../../lib/groupingAreaCamera';
import { previewAreaOutline } from '../../lib/previewAreaOutline';
import type { PreviewAreaCentre } from '../../lib/previewMapCamera';

/** One of today's routes, with the line the routes screen already holds. */
export interface GroupingRoute {
  groupId: string;
  encodedPolyline: ArrayBuffer;
  /** The route's own box, for framing. Absent on a route with no track. */
  bounds?: { minLat: number; maxLat: number; minLng: number; maxLng: number } | undefined;
}

interface GroupingPreviewMapProps {
  routes: GroupingRoute[];
  /** The riding area the routes were read around, which the camera frames. */
  centre: PreviewAreaCentre | null;
  /** The paint for each route, or empty until a preview has answered. */
  painted: PaintedRoute[];
  mapStyle: MapStyleType;
}

function collection(features: GeoJSON.Feature[]): GeoJSON.FeatureCollection {
  return features.length === 0 ? EMPTY_FEATURE_COLLECTION : { type: 'FeatureCollection', features };
}

// Keyed on the buffer, so a knob answer that rebuilds the route list decodes
// nothing again. The buffer is the route's own line and never changes.
const decodedLines = new WeakMap<ArrayBuffer, LngLat[] | null>();

function lineOf(encodedPolyline: ArrayBuffer): LngLat[] | null {
  let line = decodedLines.get(encodedPolyline);
  if (line === undefined) {
    const points = decodeCoords(encodedPolyline);
    line = points.length >= 2 ? points.map((p) => [p.longitude, p.latitude] as LngLat) : null;
    decodedLines.set(encodedPolyline, line);
  }
  return line;
}

export function GroupingPreviewMap({ routes, centre, painted, mapStyle }: GroupingPreviewMapProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const surfaceRef = useRef<MapSurfaceRef>(null);
  const screenFocused = useIsFocused();

  const lines = useMemo(() => {
    const byId = new Map<string, LngLat[]>();
    for (const route of routes) {
      const line = lineOf(route.encodedPolyline);
      if (line) byId.set(route.groupId, line);
    }
    return byId;
  }, [routes]);

  const features = useMemo(() => {
    const paintOf = new Map(painted.map((p) => [p.groupId, p]));
    const largest: GeoJSON.Feature[] = [];
    const merging: GeoJSON.Feature[] = [];
    const other: GeoJSON.Feature[] = [];
    const dropped: GeoJSON.Feature[] = [];

    for (const route of routes) {
      const coords = lines.get(route.groupId);
      if (!coords) continue;
      const feature: GeoJSON.Feature = {
        type: 'Feature',
        id: route.groupId,
        properties: { groupId: route.groupId },
        geometry: { type: 'LineString', coordinates: coords },
      };
      const paint = paintOf.get(route.groupId);
      // Before the first answer every route draws as itself, which is the
      // routes screen's own picture rather than a claim about the setting.
      if (!paint) other.push(feature);
      else if (paint.previewKey === null) dropped.push(feature);
      else if (paint.isLargest) largest.push(feature);
      else if (paint.mergesWithAnother) merging.push(feature);
      else other.push(feature);
    }
    return { largest, merging, other, dropped };
  }, [routes, lines, painted]);

  // The map frames itself from the area it was given, so the screen never has
  // to reach into the map feature to build a camera. Without an area the
  // routes frame themselves.
  const framing = useMemo(() => {
    if (centre) return groupingAreaBounds(centre, routes);
    const corners: LngLat[] = [];
    for (const route of routes) {
      if (!route.bounds) continue;
      corners.push([route.bounds.minLng, route.bounds.minLat]);
      corners.push([route.bounds.maxLng, route.bounds.maxLat]);
    }
    return boundsOfLngLat(corners);
  }, [centre, routes]);

  // The routes arrive after the push transition, so the first camera is the
  // area's point at a riding zoom rather than the world, and the fit follows.
  const initialCamera: MapCameraSpec = useMemo(
    () =>
      centre
        ? { center: [centre.lng, centre.lat], zoom: 11 }
        : framing
          ? { bounds: framing, padding: spacing.lg }
          : { center: [0, 0], zoom: 2 },
    // The first camera is a mount-time value; later moves go through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The initial camera is captured once on mount.
    []
  );

  // The framing is a new object on every answer, so the refit keys on its
  // value. A knob move repaints the same routes and leaves the viewport alone.
  // A new area, or the routes read for it landing, moves the camera.
  const framingKey = framing ? `${framing.sw.join(',')};${framing.ne.join(',')}` : null;
  const framedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!framing || framedKey.current === framingKey) return;
    framedKey.current = framingKey;
    surfaceRef.current?.fitBounds(framing, spacing.lg, cameraMove.brisk);
  }, [framing, framingKey]);

  const area = useMemo(() => previewAreaOutline(centre), [centre]);
  const hasArea = area.features.length > 0;

  const sources: Record<string, MapSourceSpec> = useMemo(
    () => ({
      'preview-area': { kind: 'geojson', data: area },
      'grouping-dropped': {
        kind: 'geojson',
        data: collection(features.dropped),
      },
      'grouping-other': { kind: 'geojson', data: collection(features.other) },
      'grouping-merging': {
        kind: 'geojson',
        data: collection(features.merging),
      },
      'grouping-largest': {
        kind: 'geojson',
        data: collection(features.largest),
      },
    }),
    [features, area]
  );

  const palette = mapPalette(mapStyle);
  const layers = useMemo(() => groupingPreviewLayers(palette), [palette]);
  const { attributionRef, initialAttribution, trackAttribution } = useSurfaceAttribution(mapStyle, {
    center: centre ? [centre.lng, centre.lat] : null,
  });

  return (
    <View style={styles.container}>
      <MapSurface
        ref={surfaceRef}
        mapStyle={mapStyle}
        initialCamera={initialCamera}
        sources={sources}
        layers={layers}
        released={!screenFocused}
        onRegionDidChange={trackAttribution}
        testID="grouping-preview-map"
      />
      <AttributionOverlay ref={attributionRef} initialAttribution={initialAttribution} />
      <MapKey style={styles.legend} testID="grouping-preview-key">
        <Stack row wrap gap="sm" testID="grouping-preview-key-rows">
          {groupingLegendRows(palette, hasArea).map((row) => (
            <LegendRow
              key={row.kind}
              kind={row.kind}
              dashed={row.dashed === true}
              colour={row.colour}
              opacity={row.opacity}
              label={t(row.labelKey)}
              isDark={isDark}
            />
          ))}
        </Stack>
      </MapKey>
    </View>
  );
}

/** A dashed row's dashes and gaps, each a multiple of the key's line width. */
const DASH: readonly [number, number] = [1, 1];
/** Three dashes, as the map draws the line this row keys. */
const DASHES = 3;

function LegendRow({
  kind,
  dashed,
  colour,
  opacity,
  label,
  isDark,
}: {
  kind: string;
  dashed: boolean;
  colour: string;
  opacity: number;
  label: string;
  isDark: boolean;
}) {
  return (
    <View style={{ opacity }} testID={`grouping-legend-${kind}`}>
      {dashed ? (
        <MapKeySwatch
          swatch={Array.from({ length: DASHES }, () => colour)}
          dash={DASH}
          label={label}
          isDark={isDark}
        />
      ) : (
        <MapKeySwatch swatch={colour} label={label} isDark={isDark} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, overflow: 'hidden', borderRadius: layout.borderRadius },
  legend: { left: spacing.sm, right: spacing.sm, top: spacing.sm },
});
