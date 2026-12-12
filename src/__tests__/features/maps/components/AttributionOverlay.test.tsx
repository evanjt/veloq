/**
 * Scenario: a map carrying the satellite credit, which names every regional
 * source under the viewport and runs long, and a map carrying a short credit.
 * Expected behaviour: a credit whose line fits the map sits flush in the bottom-right
 * corner. A credit whose line does not fit is a bar across the map's visible bottom
 * edge, so it takes one line at phone width rather than wrapping inside a narrow
 * corner pill. It is a licence condition so it is never truncated: past one line
 * the bar grows, and the measured height is what callers clear. On a sheet's rounded
 * top edge it spans between its insets, so the corners stay rounded.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render } from '@testing-library/react-native';
import {
  AttributionOverlay,
  ATTRIBUTION_CLEARANCE,
  attributionBarSpan,
} from '@/features/maps/components/AttributionOverlay';
import { colors, darkColors } from '@/theme';

const mockTheme = { isDark: false };
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => mockTheme,
}));

const LONG = '© swisstopo © IGN © Sentinel-2 cloudless by EOX © OpenStreetMap © OpenMapTiles';

function flatStyle(node: { props: Record<string, unknown> }): Record<string, unknown> {
  const style = node.props.style;
  const parts = Array.isArray(style) ? style.flat(Infinity) : [style];
  return Object.assign({}, ...parts.filter(Boolean));
}

afterEach(() => {
  mockTheme.isDark = false;
});

const barOf = (screen: Awaited<ReturnType<typeof render>>) =>
  StyleSheet.flatten(screen.getByTestId('map-attribution-bar').props.style);
const textOf = (screen: Awaited<ReturnType<typeof render>>) =>
  StyleSheet.flatten(screen.getByTestId('map-attribution-text').props.style);

describe('the map attribution bar', () => {
  vaultIt('spans the map flush with its bottom edge', async () => {
    const tree = await render(<AttributionOverlay initialAttribution={LONG} />);
    const container = flatStyle(tree.getByTestId('map-attribution'));

    expect(container.position).toBe('absolute');
    expect(container.left).toBe(0);
    expect(container.right).toBe(0);
    expect(container.bottom).toBe(0);
    expect(container.maxWidth).toBeUndefined();
    expect(container.paddingBottom ?? 0).toBe(0);
    expect(container.paddingVertical ?? 0).toBe(0);
    expect(container.padding ?? 0).toBe(0);
  });

  vaultIt('draws a square bar with no corner radius', async () => {
    const tree = await render(<AttributionOverlay initialAttribution={LONG} />);

    expect(flatStyle(tree.getByTestId('map-attribution-bar')).borderRadius).toBeUndefined();
  });

  vaultIt('sits on the edge of what covers the map foot', async () => {
    const tree = await render(<AttributionOverlay initialAttribution={LONG} bottomInset={72} />);

    expect(flatStyle(tree.getByTestId('map-attribution')).bottom).toBe(72);
  });

  vaultIt(
    'on a rounded edge stands clear of its corners, so the edge keeps its rounding',
    async () => {
      const tree = await render(
        <AttributionOverlay initialAttribution={LONG} bottomInset={72} edgeRadius={28} />
      );
      const container = flatStyle(tree.getByTestId('map-attribution'));
      const bar = flatStyle(tree.getByTestId('map-attribution-bar'));

      expect(container.left).toBe(28);
      expect(container.right).toBe(28);
      expect(container.bottom).toBe(72);
      expect(bar.borderTopLeftRadius).toBeGreaterThan(0);
      expect(bar.borderTopRightRadius).toBeGreaterThan(0);
      expect(bar.borderBottomLeftRadius ?? 0).toBe(0);
      expect(bar.borderBottomRightRadius ?? 0).toBe(0);
      expect(tree.getByTestId('map-attribution-text').props.numberOfLines).toBeUndefined();
    }
  );

  it('still shows the whole credit, however long it is', async () => {
    const tree = await render(<AttributionOverlay initialAttribution={LONG} />);
    const text = tree.getByTestId('map-attribution-text');

    expect(text.props.children).toBe(LONG);
    expect(text.props.numberOfLines).toBeUndefined();
  });

  vaultIt('reports the measured bar height as the clearance, with nothing added', async () => {
    const onClearanceChange = jest.fn();
    const tree = await render(
      <AttributionOverlay initialAttribution={LONG} onClearanceChange={onClearanceChange} />
    );

    tree.getByTestId('map-attribution-bar').props.onLayout({
      nativeEvent: { layout: { height: 16, width: 360, x: 0, y: 0 } },
    });

    expect(onClearanceChange).toHaveBeenCalledWith(16);
    expect(ATTRIBUTION_CLEARANCE).toBeGreaterThan(0);
  });
});

const SHORT = '© Credit';

const laidOut = (screen: Awaited<ReturnType<typeof render>>, textWidth: number[], mapWidth = 393) =>
  act(() => {
    screen.getByTestId('map-attribution-width').props.onLayout({
      nativeEvent: { layout: { width: mapWidth, height: 0, x: 0, y: 0 } },
    });
    screen.getByTestId('map-attribution-text').props.onTextLayout({
      nativeEvent: { lines: textWidth.map((width) => ({ width, text: SHORT })) },
    });
  });

describe('the bar hugs a credit that fits one line and spans one that does not', () => {
  vaultIt('hugs a line that fits the map less its padding, up to the exact edge', () => {
    expect(attributionBarSpan(180, 393, 16)).toBe('hug');
    expect(attributionBarSpan(361, 393, 16)).toBe('hug');
  });

  vaultIt('spans a line wider than the map less its padding, and a credit that wraps', () => {
    expect(attributionBarSpan(362, 393, 16)).toBe('span');
    expect(attributionBarSpan(390, 393, 16)).toBe('span');
    expect(attributionBarSpan(Infinity, 393, 16)).toBe('span');
  });

  vaultIt('draws a short credit flush with the bottom-right corner once laid out', async () => {
    const tree = await render(<AttributionOverlay initialAttribution={SHORT} />);
    laidOut(tree, [180]);
    const container = flatStyle(tree.getByTestId('map-attribution'));

    expect(container.left).toBeUndefined();
    expect(container.right).toBe(0);
    expect(container.bottom).toBe(0);
    expect(tree.getByTestId('map-attribution-text').props.numberOfLines).toBeUndefined();
  });

  vaultIt('spans the map for the long satellite credit once laid out', async () => {
    const tree = await render(<AttributionOverlay initialAttribution={LONG} />);
    laidOut(tree, [700]);
    const container = flatStyle(tree.getByTestId('map-attribution'));

    expect(container.left).toBe(0);
    expect(container.right).toBe(0);
  });

  vaultIt('spans a credit that wraps, so it still reads as one band', async () => {
    const tree = await render(<AttributionOverlay initialAttribution={SHORT} />);
    laidOut(tree, [200, 120]);
    const container = flatStyle(tree.getByTestId('map-attribution'));

    expect(container.left).toBe(0);
    expect(container.right).toBe(0);
  });

  vaultIt('keeps the sheet-edge credit spanning between its insets whatever the line', async () => {
    const tree = await render(
      <AttributionOverlay initialAttribution={SHORT} bottomInset={72} edgeRadius={28} />
    );
    laidOut(tree, [180]);
    const container = flatStyle(tree.getByTestId('map-attribution'));

    expect(container.left).toBe(28);
    expect(container.right).toBe(28);
  });
});

describe('AttributionOverlay follows the app theme', () => {
  vaultIt('draws no white bar and uses the dark text colour in a dark theme', async () => {
    mockTheme.isDark = true;
    const screen = await render(<AttributionOverlay initialAttribution="© Credit" />);
    expect(barOf(screen).backgroundColor).not.toMatch(/255,\s*255,\s*255|#fff/i);
    expect(textOf(screen).color).toBe(darkColors.textSecondary);
  });

  vaultIt('keeps the light bar in a light theme', async () => {
    const screen = await render(<AttributionOverlay initialAttribution="© Credit" />);
    expect(barOf(screen).backgroundColor).toMatch(/255,\s*255,\s*255/);
    expect(textOf(screen).color).toBe(colors.textSecondary);
  });
});
