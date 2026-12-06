/**
 * Scenario: the capture run draws an entry at a text scale of 1.3, and the type roles read no
 * override, so the pixels stay at the system size.
 * Expected behaviour: a `Txt` inside a text scale override draws its role's size and line
 * height times that scale and no longer grows again with the system font scale; outside one it
 * draws the role unchanged.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { Txt } from '@/shared/ui/Txt';
import { TextScaleOverride } from '@/shared/ui/TextScaleOverride';
import { typography } from '@/theme';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const drawn = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);

describe('text scale override', () => {
  it('draws a role at the override times its size and line height', () => {
    render(
      <TextScaleOverride scale={1.3}>
        <Txt testID="t" role="body">
          Sample
        </Txt>
      </TextScaleOverride>
    );
    const style = drawn('t');
    expect(style.fontSize).toBeCloseTo(typography.body.fontSize * 1.3);
    expect(style.lineHeight).toBeCloseTo(typography.body.lineHeight * 1.3);
    expect(screen.getByTestId('t').props.allowFontScaling).toBe(false);
  });

  it('leaves a role unchanged outside an override', () => {
    render(
      <Txt testID="t" role="body">
        Sample
      </Txt>
    );
    expect(drawn('t').fontSize).toBe(typography.body.fontSize);
    expect(screen.getByTestId('t').props.allowFontScaling).not.toBe(false);
  });

  it('leaves a role unchanged at a scale of 1', () => {
    render(
      <TextScaleOverride scale={1}>
        <Txt testID="t" role="caption">
          Sample
        </Txt>
      </TextScaleOverride>
    );
    expect(drawn('t').fontSize).toBe(typography.caption.fontSize);
  });
});
