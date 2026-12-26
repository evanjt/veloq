import { sweepUnstoredActivities } from '@/features/maps/lib/storage/sweepUnstoredActivities';
import {
  deleteCameraOverride,
  heldCameraOverrideIds,
} from '@/features/maps/lib/storage/terrainCameraOverrides';
import {
  deleteTerrainPreviewsForActivity,
  heldPreviewActivityIds,
} from '@/features/maps/lib/storage/terrainPreviewCache';

jest.mock('@/features/maps/lib/storage/terrainCameraOverrides', () => ({
  deleteCameraOverride: jest.fn(async () => {}),
  heldCameraOverrideIds: jest.fn(async () => []),
}));
jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () => ({
  deleteTerrainPreviewsForActivity: jest.fn(async () => {}),
  heldPreviewActivityIds: jest.fn(async () => []),
}));

/**
 * Scenario: a census removed activities while the app was closed, so the
 * announcement never reached the picture index or the saved cameras.
 *
 * Expected behaviour: the engine is asked about every held id once, and the
 * pictures and camera of each id it no longer stores are dropped, nothing else.
 */
describe('sweepUnstoredActivities', () => {
  beforeEach(() => jest.clearAllMocks());

  it('drops the picture and the camera of an activity the engine no longer stores', async () => {
    jest.mocked(heldPreviewActivityIds).mockResolvedValue(['a1', 'gone']);
    jest.mocked(heldCameraOverrideIds).mockResolvedValue(['gone', 'cam-gone']);
    const findUnstored = jest.fn((held: string[]) => held.filter((id) => id.includes('gone')));

    const swept = await sweepUnstoredActivities(findUnstored);

    expect(findUnstored).toHaveBeenCalledWith(['a1', 'gone', 'cam-gone']);
    expect(swept).toBe(2);
    expect(deleteCameraOverride).toHaveBeenCalledWith('gone');
    expect(deleteCameraOverride).toHaveBeenCalledWith('cam-gone');
    expect(deleteTerrainPreviewsForActivity).toHaveBeenCalledWith('gone');
    expect(deleteTerrainPreviewsForActivity).not.toHaveBeenCalledWith('a1');
  });

  it('asks the engine nothing when nothing is held', async () => {
    jest.mocked(heldPreviewActivityIds).mockResolvedValue([]);
    jest.mocked(heldCameraOverrideIds).mockResolvedValue([]);
    const findUnstored = jest.fn(() => []);

    expect(await sweepUnstoredActivities(findUnstored)).toBe(0);
    expect(findUnstored).not.toHaveBeenCalled();
  });
});
