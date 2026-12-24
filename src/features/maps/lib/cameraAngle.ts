/**
 * Calculate the camera angle for a route's 3D terrain preview.
 *
 * When altitude data is available, positions the camera on the LOW side
 * of the route looking TOWARD high terrain, so the high ground is in view
 * rather than behind the camera.
 * Falls back to perpendicular-to-route bearing when altitude is unavailable or flat.
 */

import { boundsOfLngLat } from './coordinates';

export interface TerrainCamera {
  center: [number, number]; // [lng, lat]
  zoom: number;
  bearing: number; // 0-360
  pitch: number; // degrees
}

interface TerrainCameraResult {
  camera: TerrainCamera;
  /** True when computeElevationCamera found meaningful terrain variation */
  hasInterestingTerrain: boolean;
  /** Elevation range in meters (max - min), undefined if no altitude data */
  elevationRange?: number;
}

/**
 * Height in metres between a route's lowest and highest point from which smart
 * mode draws it in 3D, and the total gain asked of an activity whose altitude
 * stream has not loaded. The settings and tour copy quote it.
 */
export const SMART_3D_MIN_RELIEF_M = 30;

/**
 * Smart mode draws a route in 3D from a relief of one part in this many of the ground
 * diagonal of the route's bounding box. Height alone passes
 * a long route whose climb the card shows as a few pixels.
 */
export const SMART_3D_RELIEF_PARTS = 20;
const SMART_3D_MIN_RELIEF_RATIO = 1 / SMART_3D_RELIEF_PARTS;

/**
 * Gain per kilometre asked of an activity whose altitude stream has not loaded, at any
 * distance. It stands in for the relief ratio and agrees with it on nearly every route.
 */
const SMART_3D_MIN_GAIN_PER_KM = 25;

/** Percentiles of the altitude samples whose difference is the relief, so one spike is not relief. */
const RELIEF_LOW_PERCENTILE = 0.02;
const RELIEF_HIGH_PERCENTILE = 0.98;

const METRES_PER_DEGREE = 111320;

/** Linear-interpolated percentile (0..1) of an ascending-sorted array. */
function percentileSorted(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Ground length in metres of the diagonal of the box around the points. */
function groundDiagonalMetres(coordinates: [number, number][], len: number): number {
  const box = boundsOfLngLat(coordinates.slice(0, len));
  if (!box) return 0;
  const [minLng, minLat] = box.sw;
  const [maxLng, maxLat] = box.ne;
  const dLat = (maxLat - minLat) * METRES_PER_DEGREE;
  const dLng = (maxLng - minLng) * METRES_PER_DEGREE * groundLngScale((minLat + maxLat) / 2);
  return Math.hypot(dLat, dLng);
}

/** Elevation ranges for adaptive pitch */
const MEDIUM_ELEVATION = 100;
const MOUNTAINOUS_ELEVATION = 400;

/**
 * Ground length of one degree of longitude, as a fraction of one degree of latitude,
 * at a latitude. Bearings are taken over ground distances, so a longitude offset is
 * scaled by this before it is compared with a latitude offset.
 */
function groundLngScale(lat: number): number {
  return Math.cos((lat * Math.PI) / 180);
}

/** Bounds midpoint + seed zoom for a route, shared by the 3D and flat cameras. */
function computeBoundsAndZoom(coordinates: [number, number][]): {
  centerLng: number;
  centerLat: number;
  zoom: number;
} | null {
  const box = boundsOfLngLat(coordinates);
  if (!box) return null;

  const [minLng, minLat] = box.sw;
  const [maxLng, maxLat] = box.ne;

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  const latSpan = maxLat - minLat;
  const lngSpan = maxLng - minLng;

  // The zoom is a seed: the page's fit replaces it, and it is chosen so the route
  // is inside the frame at pitch 0.
  let zoom: number;
  if (latSpan < 0.0001 && lngSpan < 0.0001) {
    zoom = 14;
  } else {
    const paddingFactor = 2.0;
    const latZoom = Math.log2(180 / (latSpan * paddingFactor || 0.001));
    const lngZoom = Math.log2(360 / (lngSpan * paddingFactor || 0.001));
    zoom = Math.min(latZoom, lngZoom);
  }
  zoom = Math.max(8, Math.min(15, isFinite(zoom) ? zoom : 10));

  return { centerLng, centerLat, zoom };
}

/**
 * Calculate terrain camera parameters for a route.
 *
 * Algorithm:
 * 1. Compute bounding box, its midpoint as the centre, and the seed zoom
 * 2. If altitude data with sufficient range is available:
 *    - Compute elevation gradient vector (weighted sum of point offsets from center)
 *    - Camera bearing points toward high terrain (MapLibre positions camera opposite)
 *    - Adaptive pitch: flatter for mountainous terrain (avoids exaggerated peaks)
 *    - Centre and zoom are the midpoint and the seed zoom
 * 3. Fallback: perpendicular to start→end bearing, 60° pitch
 */
export function calculateTerrainCamera(
  coordinates: [number, number][],
  altitude?: ArrayLike<number>
): TerrainCameraResult {
  if (coordinates.length === 0) {
    return {
      camera: { center: [0, 0], zoom: 10, bearing: 0, pitch: 60 },
      hasInterestingTerrain: false,
    };
  }

  if (coordinates.length === 1) {
    return {
      camera: { center: coordinates[0], zoom: 13, bearing: 0, pitch: 60 },
      hasInterestingTerrain: false,
    };
  }

  const bounds = computeBoundsAndZoom(coordinates);
  if (!bounds) {
    return {
      camera: { center: [0, 0], zoom: 10, bearing: 0, pitch: 60 },
      hasInterestingTerrain: false,
    };
  }

  const { centerLng, centerLat, zoom } = bounds;

  // Try elevation-aware camera
  const elevationResult = computeElevationCamera(coordinates, altitude, centerLng, centerLat);

  if (elevationResult) {
    return {
      camera: {
        center: [centerLng, centerLat],
        zoom,
        bearing: elevationResult.bearing,
        pitch: elevationResult.pitch,
      },
      hasInterestingTerrain: true,
      elevationRange: elevationResult.elevationRange,
    };
  }

  // Fallback: perpendicular to route direction
  const start = coordinates[0];
  const end = coordinates[coordinates.length - 1];
  const dLng = (end[0] - start[0]) * groundLngScale(centerLat);
  const dLat = end[1] - start[1];
  const routeBearing = (Math.atan2(dLng, dLat) * 180) / Math.PI;
  const bearing = (routeBearing + 90 + 360) % 360;

  return {
    camera: {
      center: [centerLng, centerLat],
      zoom,
      bearing,
      pitch: 60,
    },
    hasInterestingTerrain: false,
  };
}

/**
 * Top-down camera for flat basemap previews: bounds midpoint, fitted zoom,
 * north-up, no pitch. Used for feed cards whose activity doesn't get the 3D
 * terrain drape.
 */
export function calculateFlatCamera(coordinates: [number, number][]): TerrainCamera {
  if (coordinates.length === 0) {
    return { center: [0, 0], zoom: 10, bearing: 0, pitch: 0 };
  }
  if (coordinates.length === 1) {
    return { center: coordinates[0], zoom: 13, bearing: 0, pitch: 0 };
  }

  const bounds = computeBoundsAndZoom(coordinates);
  if (!bounds) {
    return { center: [0, 0], zoom: 10, bearing: 0, pitch: 0 };
  }

  return {
    center: [bounds.centerLng, bounds.centerLat],
    zoom: bounds.zoom,
    bearing: 0,
    pitch: 0,
  };
}

/**
 * Compute elevation-aware bearing and pitch from altitude data.
 *
 * Uses an elevation gradient vector: for each GPS point, compute a vector
 * from center to that point weighted by (altitude - mean), with longitude
 * scaled to ground distance. The sum points toward high terrain. Camera
 * bearing faces that direction so MapLibre positions the camera on the low side.
 * Returns bearing, pitch and elevation range, or null if altitude data is insufficient.
 */
function computeElevationCamera(
  coordinates: [number, number][],
  altitude: ArrayLike<number> | undefined,
  centerLng: number,
  centerLat: number
): { bearing: number; pitch: number; elevationRange: number } | null {
  if (!altitude || altitude.length === 0) return null;

  // Use only points where both coordinate and altitude are valid
  const len = Math.min(coordinates.length, altitude.length);
  if (len < 2) return null;

  const samples: number[] = [];
  let altSum = 0;
  for (let i = 0; i < len; i++) {
    const alt = altitude[i];
    if (!isFinite(alt)) continue;
    samples.push(alt);
    altSum += alt;
  }
  const validCount = samples.length;
  if (validCount < 2) return null;

  samples.sort((a, b) => a - b);
  const elevationRange =
    percentileSorted(samples, RELIEF_HIGH_PERCENTILE) -
    percentileSorted(samples, RELIEF_LOW_PERCENTILE);
  if (elevationRange < SMART_3D_MIN_RELIEF_M) return null;

  const diagonal = groundDiagonalMetres(coordinates, len);
  if (!(elevationRange / diagonal >= SMART_3D_MIN_RELIEF_RATIO)) return null;

  const meanAlt = altSum / validCount;

  // Compute elevation gradient vector over ground distances
  const lngScale = groundLngScale(centerLat);
  let gradLng = 0;
  let gradLat = 0;

  for (let i = 0; i < len; i++) {
    const alt = altitude[i];
    const [lng, lat] = coordinates[i];
    if (!isFinite(alt) || !isFinite(lng) || !isFinite(lat)) continue;

    const weight = alt - meanAlt;
    gradLng += (lng - centerLng) * lngScale * weight;
    gradLat += (lat - centerLat) * weight;
  }

  // Check if gradient is meaningful (non-zero)
  const gradMagnitude = Math.sqrt(gradLng * gradLng + gradLat * gradLat);
  if (gradMagnitude < 1e-12) return null;

  // Bearing toward high terrain (atan2 with lng as x, lat as y for compass bearing)
  const bearing = (Math.atan2(gradLng, gradLat) * 180) / Math.PI;
  const normalisedBearing = (bearing + 360) % 360;

  // Adaptive pitch based on elevation range
  // With 1.5x terrain exaggeration, lower pitch for mountainous terrain
  let pitch: number;
  if (elevationRange < MEDIUM_ELEVATION) {
    pitch = 62; // Flat-ish: more top-down, shows route layout
  } else if (elevationRange < MOUNTAINOUS_ELEVATION) {
    pitch = 58; // Medium: balanced
  } else {
    pitch = 52; // Mountainous: more horizontal
  }

  return { bearing: normalisedBearing, pitch, elevationRange };
}

/**
 * Quick check using Activity-level data (no altitude stream needed). The gain floor
 * and the gain per kilometre stand in for the relief and its ratio to the route's
 * extent; the full camera analysis (calculateTerrainCamera) decides once altitude loads.
 */
export function isLikelyInterestingTerrain(
  totalElevationGain: number,
  distanceMeters: number
): boolean {
  if (!Number.isFinite(totalElevationGain) || totalElevationGain < SMART_3D_MIN_RELIEF_M)
    return false;
  if (Number.isFinite(distanceMeters) && distanceMeters > 0) {
    const gainPerKm = totalElevationGain / (distanceMeters / 1000);
    if (gainPerKm < SMART_3D_MIN_GAIN_PER_KM) return false;
  }
  return true;
}

interface Terrain3DInput {
  mode: 'off' | 'always' | 'smart';
  /** [lng, lat] points of the track, empty before it loads */
  coordinates: [number, number][];
  altitude: ArrayLike<number> | undefined;
  gain: number;
  distance: number;
  /** The athlete's saved camera for this activity, if any */
  override: TerrainCamera | null;
}

interface Terrain3DVerdict {
  show3D: boolean;
  camera: TerrainCamera | null;
  /**
   * The camera is the athlete's saved override, so a surface keeps the 3D view on
   * rather than turning it off for a ridge that hides the line. Always false on a
   * flat verdict, since there is no camera to keep.
   */
  pinned: boolean;
}

/**
 * The one decision every surface shows for whether an activity renders in 3D.
 * In smart mode a saved camera wins, then the altitude analysis when there is
 * altitude. Only without altitude does the gain prefilter decide, since it is a
 * coarse stand-in and never a veto over the analysis.
 */
export function resolveTerrain3D(input: Terrain3DInput): Terrain3DVerdict {
  const { mode, coordinates, altitude, gain, distance, override } = input;
  if (mode !== 'always' && mode !== 'smart') {
    return { show3D: false, camera: null, pinned: false };
  }

  const hasTrack = coordinates.length >= 2;
  const hasAltitude = !!altitude && altitude.length > 0;

  if (mode === 'always') {
    const camera =
      override ?? (hasTrack ? calculateTerrainCamera(coordinates, altitude).camera : null);
    return { show3D: true, camera, pinned: override !== null };
  }

  if (override) return { show3D: true, camera: override, pinned: true };
  if (hasAltitude) {
    if (!hasTrack) return { show3D: false, camera: null, pinned: false };
    const result = calculateTerrainCamera(coordinates, altitude);
    return { show3D: result.hasInterestingTerrain, camera: result.camera, pinned: false };
  }
  if (!isLikelyInterestingTerrain(gain, distance))
    return { show3D: false, camera: null, pinned: false };
  return {
    show3D: true,
    camera: hasTrack ? calculateTerrainCamera(coordinates, altitude).camera : null,
    pinned: false,
  };
}

/** The bearing and pitch, in degrees, the engine chose for an activity's 3D picture. */
export interface TerrainPose {
  bearing: number;
  pitch: number;
}

/** Degrees two angles may differ by and still be one angle. */
const POSE_TOLERANCE_DEGREES = 1.5;

/**
 * Whether a picture drawn at `drawn` is at the engine's `stored` angle. A bearing is compared
 * round the circle, since the picture records the map's -180 to 180 and the engine keeps 0 to 360.
 */
export function isAtStoredPose(drawn: TerrainPose, stored: TerrainPose): boolean {
  const turn = (((drawn.bearing - stored.bearing) % 360) + 540) % 360;
  return (
    Math.abs(turn - 180) <= POSE_TOLERANCE_DEGREES &&
    Math.abs(drawn.pitch - stored.pitch) <= POSE_TOLERANCE_DEGREES
  );
}

/** What a cached 3D picture records about the angle it was drawn at. */
interface DrawnPose extends TerrainPose {
  windowClass?: string | undefined;
}

/**
 * Whether a held 3D picture is owed a redraw at the engine's angle: it is drawn at an angle that
 * is not the engine's for this window class. A picture drawn for another class is left, since the
 * class has its own angle and a redraw at each fold would never settle. One drawn at the request
 * angle, or saved before the class was recorded, is compared as it is.
 */
export function terrainPoseRedrawOwed(
  drawn: DrawnPose | null,
  stored: TerrainPose | null,
  windowClass: string
): boolean {
  if (!stored) return false;
  if (!drawn) return true;
  if (drawn.windowClass !== undefined && drawn.windowClass !== windowClass) return false;
  return !isAtStoredPose(drawn, stored);
}

/**
 * The verdict drawn at the angle the engine stored for the activity, so the card, its stand-in
 * and the activity's map face one way. Only the bearing and pitch are the stored angle: the centre
 * and zoom stay the verdict's, since each surface fits them to its own frame. A saved camera is the
 * athlete's and is never re-posed, and a flat verdict has no camera to turn.
 */
export function atTerrainPose(
  verdict: Terrain3DVerdict,
  pose: TerrainPose | null | undefined
): Terrain3DVerdict {
  if (!pose || !verdict.show3D || verdict.pinned || !verdict.camera) return verdict;
  return { ...verdict, camera: { ...verdict.camera, bearing: pose.bearing, pitch: pose.pitch } };
}
