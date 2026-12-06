/**
 * Scenario: the athlete browses the satellite style, then loses signal.
 *
 * Expected behaviour: no page keeps a satellite raster, so it spends none of
 * the pool the vector basemap needs, and the map falls back to the vector
 * basemap rather than drawing a grey grid.
 */

import {
  TILE_CACHE_NAMES,
  LEGACY_SATELLITE_CACHE,
  dropRetiredTileCachesScript,
} from '@/features/maps/lib/tileCacheBudget';
import { tileProtocolsScript } from '@/features/maps/lib/htmlBuilders/shared';

describe('the satellite cache', () => {
  vaultIt('is not one of the caches the pages keep', () => {
    expect(TILE_CACHE_NAMES).not.toContain(LEGACY_SATELLITE_CACHE);
    expect(TILE_CACHE_NAMES.some((name) => name.includes('satellite'))).toBe(false);
  });

  vaultIt('is dropped on any install that still holds one', () => {
    expect(dropRetiredTileCachesScript()).toContain(`caches.delete('${LEGACY_SATELLITE_CACHE}')`);
    expect(tileProtocolsScript()).toContain(`caches.delete('${LEGACY_SATELLITE_CACHE}')`);
  });
});
