import glyphMap from '@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json';
import { ACTIVITY_TYPES } from '@/shared/native/sportTaxonomy.generated';
import { sportIcon } from '@/shared/activity/sportIcon';
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { Icon } from '@/shared/ui/Icon';
import { SportIcon } from '@/shared/activity/SportIcon';
import { colourTokens } from '@/theme/colourTokens.generated';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [() => jest.requireActual('@/shared/app'), () => ({ useTheme: () => ({ isDark: false }) })],
    1
  )
);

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

afterAll(settleVariants);

describe('sportIcon', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: every engine sport type is drawn from one icon set, and a sub-sport
   * that shares a base glyph is told apart by a badge from the same set.
   *
   * Expected behaviour: each type has a glyph and each badge is in the glyph map,
   * and the sub-sports named below carry their badge while a plain sport has none.
   */
  // The runtime glyph map is mocked in Jest, so read the shipped file.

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
});

vaultDescribe('sportIcon', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
  });

  /**
   * Scenario: a badged sub-sport drawn on a chosen surface.
   *
   * Expected behaviour: the badge sits on a disc filled with that surface's
   * colour (default `surface`), a plain sport draws one glyph and no disc.
   */

  describe('SportIcon', () => {
    it('draws two glyphs for a gravel ride and one for a ride', async () => {
      const { UNSAFE_getAllByType, unmount } = await render(
        <SportIcon type="GravelRide" size={24} color="#000" />
      );
      expect(UNSAFE_getAllByType(Icon).map((i) => i.props.name)).toEqual(['bike', 'road-variant']);
      unmount();
      const plain = await render(<SportIcon type="Ride" size={24} color="#000" />);
      expect(plain.UNSAFE_getAllByType(Icon).map((i) => i.props.name)).toEqual(['bike']);
      expect(screen.queryByTestId('sport-icon-badge-ground')).toBeNull();
    });

    it('fills the badge ground with the surface the icon sits on', async () => {
      await render(<SportIcon type="GravelRide" size={24} color="#000" surface="surface-raised" />);
      const ground = screen.getByTestId('sport-icon-badge-ground');
      expect(StyleSheet.flatten(ground.props.style)).toEqual(
        expect.objectContaining({
          backgroundColor: colourTokens.light['surface-raised'],
        })
      );
    });

    it('defaults the ground to the surface colour', async () => {
      await render(<SportIcon type="TrackRide" size={24} color="#000" />);
      const ground = screen.getByTestId('sport-icon-badge-ground');
      expect(StyleSheet.flatten(ground.props.style)).toEqual(
        expect.objectContaining({ backgroundColor: colourTokens.light.surface })
      );
    });
  });
});
