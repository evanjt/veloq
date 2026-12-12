import { isNorthUpFlat } from '@/features/maps/lib/northUpFlat';

// Scenario: the map reports its bearing and pitch on every frame of a gesture or an ease.
// Expected behaviour: a map facing north and lying flat is north-up flat, whichever way the
// bearing is written. Half a degree either way still counts as north, and anything past it does not.
describe('isNorthUpFlat', () => {
  vaultIt.each([
    [0, 0],
    [0.4, 0],
    [-0.4, 0],
    [359.6, 0],
    [-359.6, 0],
    [360, 0],
    [0, 0.4],
  ])('reads bearing %p and pitch %p as north-up flat', (bearing, pitch) => {
    expect(isNorthUpFlat(bearing, pitch)).toBe(true);
  });

  vaultIt.each([
    [30, 0],
    [-30, 0],
    [180, 0],
    [0.6, 0],
    [359.4, 0],
    [0, 20],
    [0, -0.6],
    [30, 40],
  ])('reads bearing %p and pitch %p as off north-up flat', (bearing, pitch) => {
    expect(isNorthUpFlat(bearing, pitch)).toBe(false);
  });
});
