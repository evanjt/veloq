import { lifecycle } from '@/shared/app/lifecycleSteps';

import { readHeatmapTilesCacheSize } from './heatmapTiles';
import { forgetMapCameraState } from './storage/mapCameraState';
import { forgetCameraOverrides } from './storage/terrainCameraOverrides';
import { clearTerrainPreviews, getTerrainPreviewCacheSize } from './storage/terrainPreviewCache';

/** The maps feature's part of the library wipe and the storage figures. */
export function registerMapsLifecycle(): void {
  const { wipe, size } = lifecycle;
  wipe.parallel.register('maps-terrain-previews', () => clearTerrainPreviews());
  wipe.parallel.register('maps-camera-overrides', () => forgetCameraOverrides());
  wipe.parallel.register('maps-camera-state', () => forgetMapCameraState());
  size.buckets.register('maps-heatmap-tiles', () => readHeatmapTilesCacheSize());
  size.buckets.register('maps-terrain-previews', () => getTerrainPreviewCacheSize());
}
