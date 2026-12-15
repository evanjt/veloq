import type { MapStyleChoice } from '@/features/maps';
import type { ActivityType, Terrain3DMode } from '@/types';

type GroupColumnState<T extends string> = { mixed: true } | { mixed: false; value: T };

function unanimous<T extends string>(values: T[]): GroupColumnState<T> {
  const first = values[0];
  if (first === undefined) return { mixed: true };
  return values.every((v) => v === first) ? { mixed: false, value: first } : { mixed: true };
}

export function groupStyleState(
  types: readonly ActivityType[],
  byType: Partial<Record<ActivityType, MapStyleChoice>>
): GroupColumnState<MapStyleChoice | 'default'> {
  return unanimous(types.map((tp) => byType[tp] ?? 'default'));
}

export function groupTerrainState(
  types: readonly ActivityType[],
  byType: Partial<Record<ActivityType, Terrain3DMode>>,
  globalMode: Terrain3DMode
): GroupColumnState<Terrain3DMode> {
  return unanimous(types.map((tp) => byType[tp] ?? globalMode));
}
