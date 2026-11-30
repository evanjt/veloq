import { toActivityType } from '@/types';
import type { ActivityType, Terrain3DMode } from '@/types';

type TerrainModeReader = (activityType: ActivityType, activityId?: string) => Terrain3DMode;

/**
 * The terrain mode an activity reads on every surface that shows it. A body with no sport, or
 * one the app does not know, is `Other`, the same fallback every other per-sport read takes, so
 * the card, its menu and the detail cannot disagree.
 */
export function terrain3DModeFor(
  read: TerrainModeReader,
  activity: { id: string; sportType?: string | null | undefined }
): Terrain3DMode {
  return read(toActivityType(activity.sportType), activity.id);
}
