/**
 * Size measurement for the library and the caches the app writes outside Rust.
 * The storage figures settings and the cache screen read come from here.
 */

// Use legacy API for SDK 54 compatibility (new API uses File/Directory classes)
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import { getPlatformAppStorageStats } from '@/shared/native/appStorageStats';
import { basemapStore } from '@/shared/native/basemapStore';
import { getRouteDbPath } from '@/shared/native/engine';
import { readHeatmapTilesCacheSize } from '@/features/maps/lib/heatmapTiles';
import { getTerrainPreviewCacheSize } from '@/features/maps/lib/storage/terrainPreviewCache';

// =============================================================================
// Routes Database Size (Rust SQLite)
// =============================================================================

// Asked rather than spelled: since the database moved into the App Group
// container on iOS there is one answer and `engine.ts` holds it.
function routesDbPath(): string | null {
  const path = getRouteDbPath();
  return path === null ? null : `file://${path}`;
}

/**
 * Get the size of a single file, returning 0 if it doesn't exist.
 */
async function getFileSize(path: string): Promise<number> {
  try {
    const info = await FileSystem.getInfoAsync(path);
    if (info.exists && 'size' in info) {
      return info.size || 0;
    }
  } catch {
    // Ignore
  }
  return 0;
}

/**
 * Estimate routes SQLite database size in bytes.
 * Includes the main .db file plus WAL and SHM journal files,
 * which can be substantial in WAL mode.
 */
export async function estimateRoutesDatabaseSize(): Promise<number> {
  const path = routesDbPath();
  if (path === null) return 0;
  const [main, wal, shm] = await Promise.all([
    getFileSize(path),
    getFileSize(`${path}-wal`),
    getFileSize(`${path}-shm`),
  ]);
  return main + wal + shm;
}

/**
 * One bucket's bytes, or zero if it cannot answer. A bucket that throws is
 * not worth losing the other three over: the figure is a subtitle, and the
 * engine is not open on every screen that reads it.
 */
async function bucketSize(read: () => number | null | Promise<number | null>): Promise<number> {
  try {
    return (await read()) || 0;
  } catch {
    return 0;
  }
}

/** Bytes in the files directly inside `dir`, which holds a handful and no subdirectory. */
async function flatDirectorySize(dir: string): Promise<number> {
  const names = await FileSystem.readDirectoryAsync(dir).catch(() => [] as string[]);
  const sizes = await Promise.all(names.map((name) => getFileSize(`${dir}${name}`)));
  return sizes.reduce((total, size) => total + size, 0);
}

/**
 * The copies of the library and the backups kept beside it: the quarantined
 * and displaced databases with their sidecars, the backup directory older
 * builds wrote, the recordings, and the share, restore, read-back and snapshot
 * files in the cache. Each directory is small and flat, unlike the tile trees.
 */
async function athleteFilesSize(): Promise<number> {
  const documents = FileSystem.documentDirectory;
  const cache = FileSystem.cacheDirectory;
  const dbPath = getRouteDbPath();
  // Required lazily: the sidecar module reaches the native module at import.
  const { setAsideCopies } =
    require('@/features/settings/lib/backup/databaseSidecars') as typeof import('@/features/settings/lib/backup/databaseSidecars');
  const { SHARE_COPY_PREFIX, AUTOBACKUP_SNAPSHOT_PREFIX } =
    require('@/features/settings/lib/autobackup/backends/localBackend') as typeof import('@/features/settings/lib/autobackup/backends/localBackend');
  const { EXPORTS_DIR, RESTORES_DIR, READ_BACKS_DIR } =
    require('@/shared/storage/cacheFiles') as typeof import('@/shared/storage/cacheFiles');

  const reads: Promise<number>[] = [];
  if (dbPath !== null) {
    reads.push(
      setAsideCopies(dbPath)
        .then((uris) => Promise.all(uris.map(getFileSize)))
        .then(sum)
    );
  }
  if (documents) {
    reads.push(
      flatDirectorySize(`${documents}backups/`),
      flatDirectorySize(`${documents}recordings/`)
    );
  }
  if (cache) {
    reads.push(
      flatDirectorySize(`${cache}${EXPORTS_DIR}`),
      flatDirectorySize(`${cache}${RESTORES_DIR}`),
      flatDirectorySize(`${cache}${READ_BACKS_DIR}`)
    );
    reads.push(
      FileSystem.readDirectoryAsync(cache)
        .catch(() => [] as string[])
        .then((names) =>
          Promise.all(
            names
              .filter(
                (n) => n.startsWith(SHARE_COPY_PREFIX) || n.startsWith(AUTOBACKUP_SNAPSHOT_PREFIX)
              )
              .map((n) => getFileSize(`${cache}${n}`))
          )
        )
        .then(sum)
    );
  }
  return sum(await Promise.all(reads));
}

/**
 * Bytes held by the library copies, backups, recordings and share files, or
 * zero if they cannot be read. The one reader of that bucket: the settings hub
 * total and the cache screen's legend both take it from here.
 */
export function getAthleteFilesSize(): Promise<number> {
  return bucketSize(athleteFilesSize);
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * Total app storage usage. On Android it is the platform's own figure for the
 * app, data plus cache, so settings reads what Android's app info reads. Where
 * that is unavailable, and on iOS, it is the sum of the buckets that know their
 * own size.
 *
 * Three of them answer natively, the database is three files and the rest are
 * small flat directories, so nothing here touches the tile trees. Walking `documentDirectory` and `cacheDirectory`
 * instead cost one `getInfoAsync` round trip per tile, awaited in series on
 * the JS thread, over the two largest trees the app writes.
 */
export async function getAppStorageSize(): Promise<number> {
  const platform = await platformStorageTotal();
  if (platform !== null) return platform;
  return getBucketedStorageSize();
}

async function platformStorageTotal(): Promise<number | null> {
  if (Platform.OS !== 'android') return null;
  try {
    const stats = await getPlatformAppStorageStats();
    return stats ? stats.dataBytes + stats.cacheBytes : null;
  } catch {
    return null;
  }
}

/** The sum of the five buckets, each by its own length figure. */
export async function getBucketedStorageSize(): Promise<number> {
  const sizes = await Promise.all([
    bucketSize(estimateRoutesDatabaseSize),
    bucketSize(readHeatmapTilesCacheSize),
    bucketSize(() => basemapStore().getCacheSize()),
    bucketSize(getTerrainPreviewCacheSize),
    getAthleteFilesSize(),
  ]);
  return sizes.reduce((total, size) => total + size, 0);
}
