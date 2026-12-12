import type { LngLat, LngLatBounds } from '@/features/maps';
import { isPositioned } from '@/shared/geo/routePreview';

/** Zoom held while the camera follows a position. */
export const FOLLOW_ZOOM = 15;

/** Where a recording map's camera opens, before anything moves it. */
export type InitialRecordingCamera =
  | { kind: 'review'; bounds: LngLatBounds }
  | { kind: 'follow'; center: LngLat; zoom: number }
  | { kind: 'waiting' };

interface InitialCameraInput {
  /** The finished track's bounds on the review map, null on the live map. */
  reviewBounds: LngLatBounds | null;
  /** The live position, once a fix has landed. */
  followTarget: LngLat | null;
  /** The fix the entry screen held when the athlete tapped Start. */
  entryFix: LngLat | null;
}

/**
 * Where the camera opens: the review bounds, else the live position, else the
 * entry fix, all but the bounds at `FOLLOW_ZOOM`. With none of them there is no
 * place to open on, and the camera is `waiting`: the screen covers the map
 * until the first fix lands rather than showing the world.
 */
export function initialRecordingCamera({
  reviewBounds,
  followTarget,
  entryFix,
}: InitialCameraInput): InitialRecordingCamera {
  if (reviewBounds) return { kind: 'review', bounds: reviewBounds };
  if (followTarget) return { kind: 'follow', center: followTarget, zoom: FOLLOW_ZOOM };
  if (entryFix) return { kind: 'follow', center: entryFix, zoom: FOLLOW_ZOOM };
  return { kind: 'waiting' };
}

/**
 * A fix as the map's `[lng, lat]`, or null when there is none or its position
 * is not a real one.
 */
export function positionOf(
  fix: { latitude: number; longitude: number } | null | undefined
): LngLat | null {
  return fix && isPositioned(fix.latitude, fix.longitude) ? [fix.longitude, fix.latitude] : null;
}
