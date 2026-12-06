/**
 * Scenario: every engine sport type is drawn from one icon set, and a sub-sport
 * that shares a base glyph is told apart by a badge from the same set.
 *
 * Expected behaviour: each type has a glyph and each badge is in the glyph map,
 * and the sub-sports named below carry their badge while a plain sport has none.
 */
// The runtime glyph map is mocked in Jest, so read the shipped file.
import glyphMap from '@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json';
import { ACTIVITY_TYPES } from '@/shared/native/sportTaxonomy.generated';
import { sportIcon } from '@/shared/activity/sportIcon';

const BADGES: Record<string, string> = {
  VirtualRide: 'monitor',
  VirtualRun: 'monitor',
  VirtualRow: 'monitor',
  Treadmill: 'home',
  MountainBikeRide: 'image-filter-hdr',
  EMountainBikeRide: 'image-filter-hdr',
  BackcountrySki: 'image-filter-hdr',
  OpenWaterSwim: 'image-filter-hdr',
  GravelRide: 'road-variant',
  RollerSki: 'road-variant',
  TrackRide: 'flag-checkered',
};

describe('sportIcon', () => {
  it('names a glyph from the set for every engine sport type', () => {
    for (const type of ACTIVITY_TYPES) {
      const { glyph, badge } = sportIcon(type);
      expect(glyphMap).toHaveProperty(glyph);
      if (badge) expect(glyphMap).toHaveProperty(badge);
    }
  });

  it('gives each badged sub-sport its badge and no other sport one', () => {
    for (const type of ACTIVITY_TYPES) {
      expect(sportIcon(type).badge).toBe(BADGES[type]);
    }
  });

  it('keeps the base glyph of a sub-sport equal to its parent sport', () => {
    expect(sportIcon('GravelRide').glyph).toBe(sportIcon('Ride').glyph);
    expect(sportIcon('VirtualRun').glyph).toBe(sportIcon('Run').glyph);
  });

  it('gives every engine sport except Other a glyph of its own', () => {
    const fallback = ACTIVITY_TYPES.filter(
      (type) => type !== 'Other' && sportIcon(type).glyph === 'heart-pulse'
    );
    expect(fallback).toEqual([]);
  });

  it('takes the fallback glyph for an unknown type, with no badge', () => {
    expect(sportIcon('SomethingNew')).toEqual({ glyph: 'heart-pulse' });
  });
});
