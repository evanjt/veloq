/**
 * Scenario: at accessibility text sizes a settings row kept its title and its
 * value side by side on one line each, so both cut off and the reader could
 * not tell which row opened what.
 *
 * Expected behaviour: past the dense cap the title wraps with no line limit and
 * the value moves under it, up to two lines and with no width cap. At the
 * default size the row is unchanged: one line each, side by side.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';

import { NavRow } from '@/shared/ui/NavRow';
import { navRowLayout } from '@/shared/ui/navRowLayout';

const mockDimensions = jest.fn();
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
  __esModule: true,
  default: () => mockDimensions(),
}));

const TITLE = 'Lighthouse lamp rotation and beam colour';
const SUBTITLE = 'Amber sweep';

function hostParent(node: ReactTestInstance): ReactTestInstance | null {
  let parent = node.parent;
  while (parent && typeof parent.type !== 'string') parent = parent.parent;
  return parent;
}

function direction(node: ReactTestInstance | null): string {
  return StyleSheet.flatten(node?.props.style)?.flexDirection ?? 'column';
}

function renderAt(fontScale: number) {
  mockDimensions.mockReturnValue({ width: 360, height: 800, scale: 3, fontScale });
  return render(
    <NavRow icon="cog" title={TITLE} subtitle={SUBTITLE} onPress={jest.fn()} testID="nav" />
  );
}

describe('NavRow at large text', () => {
  it('wraps the title and puts the value under it', () => {
    const { getByText } = renderAt(2);
    const title = getByText(TITLE);
    const subtitle = getByText(SUBTITLE);

    expect(title.props.numberOfLines).toBeUndefined();
    expect(subtitle.props.numberOfLines).toBe(2);
    expect(StyleSheet.flatten(subtitle.props.style).maxWidth).toBeUndefined();

    const column = hostParent(title);
    expect(hostParent(subtitle) === column).toBe(true);
    expect(column?.props.testID).not.toBe('nav');
    expect(direction(column)).toBe('column');
  });

  it('keeps one line each, side by side, at the default size', () => {
    const { getByText } = renderAt(1);
    const title = getByText(TITLE);
    const subtitle = getByText(SUBTITLE);

    expect(title.props.numberOfLines).toBe(1);
    expect(subtitle.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(subtitle.props.style).maxWidth).toBeUndefined();
    const row = hostParent(title);
    expect(hostParent(subtitle) === row).toBe(true);
    expect(row?.props.testID).toBe('nav');
    expect(direction(row)).toBe('row');
  });

  it('wraps a title with no value at large text', () => {
    mockDimensions.mockReturnValue({ width: 360, height: 800, scale: 3, fontScale: 2 });
    const { getByText } = render(
      <NavRow icon="cog" title={TITLE} onPress={jest.fn()} testID="nav" />
    );
    expect(getByText(TITLE).props.numberOfLines).toBeUndefined();
  });
});

describe('navRowLayout', () => {
  const base = { rowWidth: 361, chromeWidth: 72, largeText: false };

  it('stacks when the title and value do not fit side by side', () => {
    expect(navRowLayout({ ...base, titleWidth: 130, valueWidth: 210 })).toBe('stacked');
  });

  it('sits beside when both fit', () => {
    expect(navRowLayout({ ...base, titleWidth: 90, valueWidth: 80 })).toBe('beside');
  });

  it('sits beside at the exact fit and stacks one unit past it', () => {
    expect(navRowLayout({ ...base, titleWidth: 150, valueWidth: 139 })).toBe('beside');
    expect(navRowLayout({ ...base, titleWidth: 150, valueWidth: 140 })).toBe('stacked');
  });

  it('always stacks at large text', () => {
    expect(navRowLayout({ ...base, titleWidth: 10, valueWidth: 10, largeText: true })).toBe(
      'stacked'
    );
  });

  it('sits beside while anything is unmeasured, and when there is no value', () => {
    expect(navRowLayout({ ...base, rowWidth: 0, titleWidth: 130, valueWidth: 210 })).toBe('beside');
    expect(navRowLayout({ ...base, titleWidth: 0, valueWidth: 210 })).toBe('beside');
    expect(navRowLayout({ ...base, titleWidth: 400, valueWidth: 0 })).toBe('beside');
  });
});

describe('NavRow at the default size', () => {
  /**
   * Scenario: a settings hub value longer than the room beside its title ran past the card's
   * edge, so the chevron was pushed off the row and the value was cut at the screen edge.
   *
   * Expected behaviour: side by side, the value may shrink inside the row, so it truncates within
   * the row and the chevron stays on it.
   */
  it('holds the title to no minimum once the title and value are measured to fit', () => {
    mockDimensions.mockReturnValue({ width: 360, height: 800, scale: 3, fontScale: 1 });
    render(
      <NavRow
        icon="cog"
        title="Display"
        subtitle="Light, Metric"
        onPress={jest.fn()}
        testID="nav"
      />
    );
    const laid = (node: ReactTestInstance, width: number) =>
      fireEvent(node, 'layout', { nativeEvent: { layout: { width } } });
    const probeText = (text: string) =>
      screen.getAllByText(text, { includeHiddenElements: true }).at(-1) as ReactTestInstance;

    laid(hostParent(probeText('Display')) as ReactTestInstance, 360);
    laid(probeText('Display'), 90);
    laid(probeText('Light, Metric'), 170);

    const title = screen.getAllByText('Display', { includeHiddenElements: true })[0];
    expect(StyleSheet.flatten(title?.props.style).minWidth).toBeUndefined();
  });

  vaultIt('lets a value that does not fit shrink inside the row', () => {
    mockDimensions.mockReturnValue({ width: 360, height: 800, scale: 3, fontScale: 1 });
    const value = 'Light, Metric, English (Australia)';
    const { getByText } = render(
      <NavRow icon="cog" title="Display" subtitle={value} onPress={jest.fn()} testID="nav" />
    );

    expect(StyleSheet.flatten(getByText(value).props.style).flexShrink).toBe(1);
  });
});
