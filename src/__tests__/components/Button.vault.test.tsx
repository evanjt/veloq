import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import { Button, ToggleButton, ToggleButtonRow } from '@/shared/ui/Button';
import { IconButton } from '@/shared/ui/IconButton';
import { FeedFilterChips, FeedRangePresets } from '@/features/activity/components/FeedFilterChips';
import { controlHeight, colors, darkColors, spacing, stroke } from '@/theme';
import { layout } from '@/theme/layout';
import type { ReactTestInstance } from 'react-test-renderer';
import { focusRing } from '@/shared/ui/pressFeedback';
import { Row } from '@/shared/ui/Row';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { TextLink } from '@/shared/ui/TextLink';

jest.mock('@/shared/app/useTheme', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('react-native/Libraries/Utilities/Platform', () => {
  const actual = jest.requireActual('react-native/Libraries/Utilities/Platform');
  return {
    ...actual,
    __esModule: true,
    default: {
      ...actual.default,
      OS: 'android',
      select: (spec: Record<string, unknown>) =>
        'android' in spec ? spec.android : 'native' in spec ? spec.native : spec.default,
    },
  };
});

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));

type Slop = number | { top?: number; bottom?: number; left?: number; right?: number } | undefined;

type Node = { props: { style?: unknown; hitSlop?: Slop } };

function styleOf(node: Node): Record<string, number | string | undefined> {
  const resolved =
    typeof node.props.style === 'function'
      ? (node.props.style as (state: { pressed: boolean }) => unknown)({ pressed: false })
      : node.props.style;
  return StyleSheet.flatten(resolved as never) as Record<string, number | string | undefined>;
}

function slopOn(slop: Slop, side: 'top' | 'bottom' | 'left' | 'right'): number {
  if (typeof slop === 'number') return slop;
  return slop?.[side] ?? 0;
}

function drawnHeight(node: Node): number {
  const style = styleOf(node);
  return Math.max(Number(style.height ?? 0), Number(style.minHeight ?? 0));
}

function drawnWidth(node: Node): number {
  const style = styleOf(node);
  return Math.max(Number(style.width ?? 0), Number(style.minWidth ?? 0));
}

function reachHeight(node: Node): number {
  return (
    drawnHeight(node) + slopOn(node.props.hitSlop, 'top') + slopOn(node.props.hitSlop, 'bottom')
  );
}

function reachWidth(node: Node): number {
  return (
    drawnWidth(node) + slopOn(node.props.hitSlop, 'left') + slopOn(node.props.hitSlop, 'right')
  );
}

function chipShape(node: Node) {
  const style = styleOf(node);
  return {
    height: drawnHeight(node),
    borderRadius: style.borderRadius,
    borderWidth: style.borderWidth ?? 0,
    paddingHorizontal: style.paddingHorizontal,
  };
}

const ring = (outlineColor: string) => ({
  outlineWidth: stroke.two,
  outlineStyle: 'solid',
  outlineColor,
  outlineOffset: spacing.xxs,
});

const noop = () => {};

const controls: [string, () => React.ReactElement][] = [
  ['Button', () => <Button testID="target" label="Plant" onPress={noop} />],
  ['ToggleButton', () => <ToggleButton testID="target" label="Pears" onPress={noop} />],
  [
    'IconButton',
    () => (
      <IconButton testID="target" accessibilityLabel="Prune" onPress={noop}>
        <Text>x</Text>
      </IconButton>
    ),
  ],
  ['TextLink', () => <TextLink testID="target" label="Orchard map" onPress={noop} />],
  [
    'Row',
    () => (
      <Row testID="target" onPress={noop} accessibilityLabel="Hedgerow" behaviour="navigate">
        <Text>Hedgerow</Text>
      </Row>
    ),
  ],
  [
    'SwitchRow',
    () => <SwitchRow testID="target" title="Frost alerts" value={false} onValueChange={noop} />,
  ],
];

function outlineOf(target: ReactTestInstance) {
  return StyleSheet.flatten(target.props.style)?.outlineColor;
}

/**
 * Scenario: the shared controls were drawn at the full platform tap-target
 * height, so a filter row of chips and range buttons read tall and boxy, and
 * each selector drew its own shape.
 *
 * Expected behaviour: each control is drawn at its rung of `controlHeight`,
 * below the platform minimum, and reaches `layout.minTapTarget` through hit
 * slop. Every selector, the feed's sport chips and range presets and the
 * section page's chips alike, draws the one chip.
 */

/** What makes two selectors look like one control. */

describe('compact controls', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  it('draws Button at its rung and reaches the minimum through slop, at either size', async () => {
    for (const [size, rung] of [
      ['sm', controlHeight.buttonSm],
      ['md', controlHeight.button],
    ] as const) {
      await render(
        <Button label="Save" size={size} onPress={() => {}} testID={`button-${size}`} />
      );
      const node = screen.getByTestId(`button-${size}`);

      expect(drawnHeight(node)).toBe(rung);
      expect(drawnHeight(node)).toBeLessThan(layout.minTapTarget);
      expect(reachHeight(node)).toBeGreaterThanOrEqual(layout.minTapTarget);
    }
  });

  it('draws ToggleButton as a chip and reaches the minimum through slop', async () => {
    await render(<ToggleButton label="Distance" onPress={() => {}} testID="toggle" />);
    const node = screen.getByTestId('toggle');

    expect(drawnHeight(node)).toBe(controlHeight.chip);
    expect(reachHeight(node)).toBeGreaterThanOrEqual(layout.minTapTarget);
  });

  it('draws IconButton in the button square and reaches the minimum on both axes', async () => {
    await render(
      <IconButton accessibilityLabel="Refresh" onPress={() => {}} testID="icon">
        <Text>r</Text>
      </IconButton>
    );
    const node = screen.getByTestId('icon');

    expect(drawnHeight(node)).toBe(controlHeight.button);
    expect(drawnWidth(node)).toBe(controlHeight.button);
    expect(reachHeight(node)).toBeGreaterThanOrEqual(layout.minTapTarget);
    expect(reachWidth(node)).toBeGreaterThanOrEqual(layout.minTapTarget);
  });

  it('draws each option of a label-sized chip row as a chip that reaches the minimum', async () => {
    await render(
      <ToggleButtonRow
        layout="hug"
        options={[
          { value: 'a', label: 'Alpha', testID: 'option-a' },
          { value: 'b', label: 'Beta', testID: 'option-b' },
        ]}
        value="a"
        onValueChange={() => {}}
      />
    );

    for (const id of ['option-a', 'option-b']) {
      const node = screen.getByTestId(id);
      expect(drawnHeight(node)).toBe(controlHeight.chip);
      expect(reachHeight(node)).toBeGreaterThanOrEqual(layout.minTapTarget);
    }
  });

  it('draws the feed range preset as the same chip as the sport chips beside it', async () => {
    const sportRow = await render(<FeedFilterChips selected={new Set()} onSelect={jest.fn()} />);
    const rangeRow = await render(
      <FeedRangePresets selectedRange="last90Days" onSelectRange={jest.fn()} />
    );
    const sport = sportRow.getByTestId('home-filter-ride');
    const range = rangeRow.getByTestId('home-range-last90Days');

    expect(chipShape(range)).toEqual(chipShape(sport));
    expect(drawnHeight(range)).toBe(controlHeight.chip);
    for (const node of [sport, range]) {
      expect(reachHeight(node)).toBeGreaterThanOrEqual(layout.minTapTarget);
    }
  });

  it('draws the section page chip and the feed chip as one selector', async () => {
    const section = await render(
      <ToggleButtonRow
        layout="hug"
        options={[{ value: 'a', label: 'Alpha', testID: 'option-a' }]}
        value="a"
        onValueChange={() => {}}
      />
    );
    const feed = await render(<FeedFilterChips selected={new Set()} onSelect={jest.fn()} />);

    expect(chipShape(section.getByTestId('option-a'))).toEqual(
      chipShape(feed.getByTestId('home-filter-run'))
    );
  });
});

describe('focusRing', () => {
  /**
   * Scenario: on Android or iOS a keyboard or switch-access user moves focus
   * onto a shared control.
   *
   * Expected behaviour: the control draws the 2 pt `focusRing` outline outside
   * its box while it holds focus, takes it off on blur and draws it again on the
   * next focus. The ring is drawn on both platforms, since an outline of ours
   * meets 3:1 whatever the system adds.
   */

  describe('focusRing', () => {
    it('is the 2 pt focus-ring outline when focused on Android and iOS, in both themes', () => {
      expect(focusRing(true, false, 'android')).toEqual(ring(colors.focusRing));
      expect(focusRing(true, true, 'android')).toEqual(ring(darkColors.focusRing));
      expect(focusRing(true, false, 'ios')).toEqual(ring(colors.focusRing));
      expect(focusRing(true, true, 'ios')).toEqual(ring(darkColors.focusRing));
    });

    it('is nothing when not focused', () => {
      expect(focusRing(false, false, 'android')).toBeNull();
      expect(focusRing(false, true, 'android')).toBeNull();
      expect(focusRing(false, false, 'ios')).toBeNull();
      expect(focusRing(false, true, 'ios')).toBeNull();
    });
  });

  describe.each(controls)('%s on Android keyboard focus', (_name, draw) => {
    it('draws the ring on focus, takes it off on blur and draws it again', () => {
      render(draw());
      const target = screen.getByTestId('target');
      expect(outlineOf(target)).toBeUndefined();

      fireEvent(target, 'focus');
      expect(outlineOf(screen.getByTestId('target'))).toBe(colors.focusRing);

      fireEvent(screen.getByTestId('target'), 'blur');
      expect(outlineOf(screen.getByTestId('target'))).toBeUndefined();

      fireEvent(screen.getByTestId('target'), 'focus');
      expect(outlineOf(screen.getByTestId('target'))).toBe(colors.focusRing);
    });
  });
});
