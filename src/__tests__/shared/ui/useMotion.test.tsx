/**
 * Scenario: a feed card that mounts while another screen covers the feed can lose its fade and
 * stay invisible while holding its space, leaving a blank gap.
 *
 * Expected behaviour: a view mounted while its screen is not in front gets no entering or exiting
 * animation. One mounted in front, or outside any screen, keeps the preset.
 */
import React from 'react';
import { render } from '@testing-library/react-native';
import { NavigationContext } from 'expo-router/react-navigation';

import { useMotion } from '@/shared/ui/reduceMotion';
import { motionPresets } from '@/theme/motion';

function Probe({ onMotion }: { onMotion: (m: unknown) => void }) {
  onMotion(useMotion('card'));
  return null;
}

function motionWhen(focused: boolean | null) {
  let seen: unknown;
  const probe = <Probe onMotion={(m) => (seen = m)} />;
  render(
    focused === null ? (
      probe
    ) : (
      <NavigationContext.Provider value={{ isFocused: () => focused } as never}>
        {probe}
      </NavigationContext.Provider>
    )
  );
  return seen;
}

describe('useMotion', () => {
  it('gives no entering animation to a view mounted behind another screen', () => {
    expect(motionWhen(false)).toEqual({});
  });

  it('keeps the preset for a focused screen and for one outside navigation', () => {
    expect(motionWhen(true)).toBe(motionPresets.card);
    expect(motionWhen(null)).toBe(motionPresets.card);
  });
});
