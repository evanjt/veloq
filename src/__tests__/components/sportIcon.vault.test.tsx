/**
 * Scenario: a badged sub-sport drawn on a chosen surface.
 *
 * Expected behaviour: the badge sits on a disc filled with that surface's
 * colour (default `surface`), a plain sport draws one glyph and no disc.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { Icon } from '@/shared/ui/Icon';
import { SportIcon } from '@/shared/activity/SportIcon';
import { colourTokens } from '@/theme/colourTokens.generated';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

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
