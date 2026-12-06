/**
 * Scenario: a card that floats over a map, marks the row being viewed, or
 * takes a verdict's fill had no form in `Card`, so each drew its own surface.
 *
 * Expected behaviour: `floating` is the raised ground with the caller's
 * elevation role, `highlighted` draws the mark border and wash while
 * reserving the border when off, `verdict` replaces the wash, and touch
 * handling is passed through to the container.
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { render } from '@testing-library/react-native';

import { Card } from '@/shared/ui/Card';
import {
  colors,
  colorWithOpacity,
  darkColors,
  opacity,
  raised,
  stroke,
  themePalette,
  verdictFill,
} from '@/theme';

let mockIsDark = false;
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: mockIsDark }),
}));

const flat = (node: { props: { style?: unknown } }): Record<string, unknown> =>
  (StyleSheet.flatten(node.props.style as never) as Record<string, unknown>) ?? {};

afterEach(() => {
  mockIsDark = false;
});

describe('Card floating form', () => {
  it('draws the raised ground with the modal elevation', async () => {
    const { getByTestId } = await render(
      <Card variant="floating" elevation="modal" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.backgroundColor).toBe(themePalette(false).surfaceRaised);
    expect(style).toMatchObject(raised('modal', false));
  });

  it('takes the map overlay elevation by default, in dark too', async () => {
    mockIsDark = true;
    const { getByTestId } = await render(
      <Card variant="floating" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.backgroundColor).toBe(darkColors.surfaceRaised);
    expect(style).toMatchObject(raised('mapOverlay', true));
  });

  it('passes pointer handling to the container', async () => {
    const { getByTestId } = await render(
      <Card variant="floating" pointerEvents="none" testID="c">
        <Text>x</Text>
      </Card>
    );
    expect(getByTestId('c').props.pointerEvents).toBe('none');
  });
});

describe('Card tones', () => {
  it('draws the mark border and wash when highlighted', async () => {
    const { getByTestId } = await render(
      <Card variant="flat" highlighted testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.borderWidth).toBe(stroke.two);
    expect(style.borderColor).toBe(colors.markCyan);
    expect(style.backgroundColor).toBe(colorWithOpacity(colors.markCyan, opacity.tint2));
  });

  it('reserves the border without drawing it when highlighting is off', async () => {
    const { getByTestId } = await render(
      <Card variant="flat" highlighted={false} testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.borderWidth).toBe(stroke.two);
    expect(style.borderColor).toBe('transparent');
    expect(style.backgroundColor).toBe(colors.surface);
  });

  it('replaces the wash with a verdict fill, and leaves neutral alone', async () => {
    const good = await render(
      <Card variant="tinted" verdict="positive" testID="g">
        <Text>x</Text>
      </Card>
    );
    expect(flat(good.getByTestId('g')).backgroundColor).toBe(verdictFill('positive', false));
    const neutral = await render(
      <Card variant="tinted" verdict="neutral" testID="n">
        <Text>x</Text>
      </Card>
    );
    expect(flat(neutral.getByTestId('n')).backgroundColor).toBe(opacity.overlay.subtle);
  });
});
