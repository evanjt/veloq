import { deleteCameraOverride, heldCameraOverrideIds } from './terrainCameraOverrides';
import { deleteTerrainPreviewsForActivity, heldPreviewActivityIds } from './terrainPreviewCache';

/**
 * Drop the pictures and saved cameras of activities no longer stored. The
 * removal announcement only reaches a running app, so a census made while the
 * app was closed leaves both behind. The engine names which of the held ids it
 * no longer has, and `findUnstored` is that read.
 */
export async function sweepUnstoredActivities(
  findUnstored: (heldIds: string[]) => string[]
): Promise<number> {
  const [pictures, cameras] = await Promise.all([
    heldPreviewActivityIds(),
    heldCameraOverrideIds(),
  ]);
  const held = [...new Set([...pictures, ...cameras])];
  if (held.length === 0) return 0;
  const unstored = findUnstored(held);
  for (const id of unstored) {
    await deleteCameraOverride(id);
    await deleteTerrainPreviewsForActivity(id);
  }
  return unstored.length;
}
