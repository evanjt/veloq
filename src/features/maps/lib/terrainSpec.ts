import type { MapTerrainSpec } from '@/features/maps/lib/htmlBuilders/mapSurface';
import { TERRAIN_3D_CONFIG } from '@/features/maps/components/mapStyles';

interface SubjectTerrainInput {
  /** The geojson source holding the line the camera must keep in view. */
  subjectSource: string;
  /**
   * The line's vertices as `[lng, lat]`. Needed when the source's data is a URL, which the page
   * cannot read back; thinned to what a sight check scores.
   */
  subjectPoints?: [number, number][] | undefined;
  /** The tilt to ease to, in degrees. Defaults to the shared 3D tilt. */
  pitch?: number | undefined;
  /** A camera the athlete chose or one already shown, which a ridge never turns. */
  pinned?: boolean | undefined;
}

const MAX_SUBJECT_POINTS = 400;

/** At most `MAX_SUBJECT_POINTS` of the points, evenly spaced, first and last kept. */
function thin(points: [number, number][]): [number, number][] {
  if (points.length <= MAX_SUBJECT_POINTS) return points;
  const out: [number, number][] = [];
  const last = points.length - 1;
  for (let i = 0; i < MAX_SUBJECT_POINTS; i++) {
    out.push(points[Math.round((i * last) / (MAX_SUBJECT_POINTS - 1))]);
  }
  return out;
}

/**
 * The terrain spec every detail map in 3D hands the surface, so the line that
 * must stay visible, the tilt and the pin are written once.
 */
export function buildSubjectTerrain({
  subjectSource,
  subjectPoints,
  pitch = TERRAIN_3D_CONFIG.defaultPitch,
  pinned = false,
}: SubjectTerrainInput): MapTerrainSpec {
  return {
    exaggeration: TERRAIN_3D_CONFIG.defaultExaggeration,
    pitch,
    subjectSource,
    ...(subjectPoints && subjectPoints.length > 1
      ? { subjectPoints: thin(subjectPoints) }
      : {}),
    cameraPinned: pinned,
  };
}
