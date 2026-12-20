import { buildActivityTerrain, buildSubjectTerrain } from '@/features/maps/lib/terrainSpec';
import { TERRAIN_3D_CONFIG } from '@/features/maps/components/mapStyles';

describe('buildSubjectTerrain', () => {
  it('names the subject line and the default tilt, unpinned', () => {
    expect(buildSubjectTerrain({ subjectSource: 'route' })).toEqual({
      exaggeration: TERRAIN_3D_CONFIG.defaultExaggeration,
      pitch: TERRAIN_3D_CONFIG.defaultPitch,
      subjectSource: 'route',
      cameraPinned: false,
    });
  });

  it('carries a restored tilt and a pinned camera', () => {
    expect(buildSubjectTerrain({ subjectSource: 'ride', pitch: 41, pinned: true })).toEqual(
      expect.objectContaining({ pitch: 41, cameraPinned: true, subjectSource: 'ride' })
    );
  });
});

describe('buildActivityTerrain', () => {
  it('holds the stored angle and keeps the route as the subject a refit fits', () => {
    const route: [number, number][] = [
      [5.1, 45.2],
      [5.12, 45.21],
    ];

    expect(buildActivityTerrain({ subjectPoints: route, pitch: 35, pinned: false })).toEqual({
      exaggeration: TERRAIN_3D_CONFIG.defaultExaggeration,
      pitch: 35,
      subjectSource: 'route',
      subjectPoints: route,
      cameraPinned: false,
      holdAngle: true,
    });
  });
});
