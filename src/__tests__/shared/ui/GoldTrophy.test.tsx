/**
 * Scenario: the gold trophy is the one PR mark, drawn shining or still.
 * Expected behaviour: a still mark is the font glyph with no canvas, a shining one plays a band and,
 * from `iconSize.md` up, stars; reduce motion draws neither; a label makes the mark an image and no
 * label hides it from the reader.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { GoldTrophy } from '@/shared/ui';
import { SPARKLE_PATH, SPARKLES } from '@/shared/ui/goldTrophyShape';
import { iconSize } from '@/theme';

let mockReduceMotion = false;
jest.mock('@/shared/ui/reduceMotion', () => ({
  ...jest.requireActual('@/shared/ui/reduceMotion'),
  useReduceMotion: () => mockReduceMotion,
}));

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useIsFocused: () => true,
}));

jest.mock('@shopify/react-native-skia', () => {
  const ReactLib = require('react');
  const { View: HostView } = require('react-native');
  const { mockSkia } = require('../../__shared__/nativeViewStandIns');
  return {
    ...mockSkia(),
    Canvas: ({ children, ...props }: { children?: React.ReactNode }) =>
      ReactLib.createElement(HostView, props, children),
    Group: ({ children }: { children?: React.ReactNode }) =>
      ReactLib.createElement(HostView, null, children),
    Path: ({ path, children }: { path: string; children?: React.ReactNode }) =>
      ReactLib.createElement(HostView, { testID: 'skia-path', path }, children),
    LinearGradient: ({ colors }: { colors: string[] }) =>
      ReactLib.createElement(HostView, { testID: 'skia-gradient', colors }),
    vec: (x: number, y: number) => ({ x, y }),
  };
});

// The unlabelled mark is hidden from a reader on purpose, so every query reaches hidden nodes.
const hidden = { includeHiddenElements: true };

async function mount(props: Partial<React.ComponentProps<typeof GoldTrophy>> = {}) {
  await render(<GoldTrophy size={iconSize.md} testID="mark" {...props} />);
}

function measure() {
  fireEvent(screen.getByTestId('mark-canvas', hidden), 'layout', {
    nativeEvent: { layout: { width: 20, height: 20 } },
  });
}

const stars = () =>
  screen.queryAllByTestId('skia-path', hidden).filter((node) => node.props.path === SPARKLE_PATH);
const bands = () =>
  screen
    .queryAllByTestId('skia-gradient', hidden)
    .filter((node) => (node.props.colors as string[]).length === 3);

describe('GoldTrophy', () => {
  beforeEach(() => {
    mockReduceMotion = false;
  });

  it('draws a still mark as the glyph with no canvas', async () => {
    await mount({ shine: false });
    expect(screen.getByTestId('mark-glyph', hidden)).toBeTruthy();
    expect(screen.queryByTestId('mark-canvas', hidden)).toBeNull();
  });

  it('shows the glyph until a shining canvas has measured', async () => {
    await mount();
    expect(screen.getByTestId('mark-glyph', hidden)).toBeTruthy();
    measure();
    expect(screen.queryByTestId('mark-glyph', hidden)).toBeNull();
  });

  it('draws the band and no stars below the medium size', async () => {
    await mount({ size: iconSize.sm });
    measure();
    expect(bands()).toHaveLength(1);
    expect(stars()).toHaveLength(0);
  });

  it('draws the band and every star from the medium size', async () => {
    await mount({ size: iconSize.md });
    measure();
    expect(bands()).toHaveLength(1);
    expect(stars()).toHaveLength(SPARKLES.length);
  });

  it('draws neither band nor stars under reduce motion', async () => {
    mockReduceMotion = true;
    await mount();
    measure();
    expect(screen.getByTestId('mark-canvas', hidden)).toBeTruthy();
    expect(bands()).toHaveLength(0);
    expect(stars()).toHaveLength(0);
  });

  it.each([true, false])('is an image with its label, shining %s', async (shine) => {
    await mount({ shine, label: 'New best effort' });
    const mark = screen.getByRole('image', { name: 'New best effort' });
    expect(mark).toBeTruthy();
  });

  it.each([true, false])('is hidden from the reader without a label, shining %s', async (shine) => {
    await mount({ shine });
    expect(screen.queryByRole('image')).toBeNull();
    expect(screen.getByTestId('mark', hidden).props.accessibilityElementsHidden).toBe(true);
  });

  it('takes the caller style on its box and keeps its own size', async () => {
    await mount({ shine: false, style: { marginLeft: 4 } });
    expect(screen.getByTestId('mark', hidden)).toHaveStyle({
      marginLeft: 4,
      width: iconSize.md,
      height: iconSize.md,
    });
  });
});
