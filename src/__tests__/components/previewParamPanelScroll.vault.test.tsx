/**
 * Scenario: at 360x640 dp with a result on screen the card has about 47 dp of
 * content height for five rows, so every caption draws over the slider under
 * it. Nothing clips and nothing scrolls, so the panel overdraws itself.
 *
 * Expected behaviour: each row holds a tap target's worth of height and the
 * card scrolls once five of them no longer fit. A tall screen still shares the
 * leftover height out, and a run does not lock the rows below the fold away.
 */

import React from 'react';
import { ScrollView } from 'react-native';
import Slider from '@react-native-community/slider';
import { render } from '@testing-library/react-native';

import { PreviewParamPanel } from '@/features/routes/components/preview/PreviewParamPanel';
import { layout } from '@/theme';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

const params = {
  proximityThreshold: 200,
  minSectionLength: 150,
  maxSectionLength: 200000,
  minActivities: 2,
  divergenceThreshold: 0.15,
};

// The composite, not the host node getByTestId returns: the style props under
// test are the ones the card is given, before ScrollView splits them across
// RCTScrollView and its content view.
async function panel(disabled?: boolean) {
  const tree = await render(
    <PreviewParamPanel params={params} onChange={jest.fn()} disabled={disabled} />
  );
  const cards = tree.UNSAFE_getAllByType(ScrollView);
  expect(cards).toHaveLength(1);
  return { tree, node: cards[0] };
}

function flatten(style: unknown) {
  return Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
}

describe('the parameter panel on a short screen', () => {
  it('scrolls the card rather than overdrawing its own rows', async () => {
    const { node } = await panel();

    expect(node.props.testID).toBe('preview-param-panel');
    expect(node.props.horizontal).toBeFalsy();
  });

  it('still shares the leftover height out when there is room for all five', async () => {
    const { node } = await panel();

    // The card is the ScrollView's parent frame: it takes the leftover height and the scroller fills it.
    let card = node.parent;
    while (card && flatten(card.props.style)?.flex !== 1) card = card.parent;
    expect(card).toBeTruthy();
    expect(flatten(card?.props.style).height).toBeUndefined();
    expect(flatten(node.props.contentContainerStyle).flexGrow).toBe(1);
  });

  it('carries the padding and the gap on the content, where they still apply', async () => {
    const { node } = await panel();

    const content = flatten(node.props.contentContainerStyle);
    expect(content.paddingHorizontal).toBeGreaterThan(0);
    expect(content.paddingVertical).toBeGreaterThan(0);
    expect(content.gap).toBeGreaterThan(0);
  });

  it('floors every row at a tap target so a caption and its slider both fit', async () => {
    const { tree } = await panel();

    const rows = tree.UNSAFE_getAllByType(Slider).map((slider) => slider.parent);
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(flatten(row?.props.style).minHeight).toBe(layout.minTapTarget);
    }
  });

  it('leaves the card scrollable during a run, and disables the sliders instead', async () => {
    const { tree, node } = await panel(true);

    expect(node.props.pointerEvents).not.toBe('none');
    expect(node.props.pointerEvents).not.toBe('box-none');
    expect(node.props.scrollEnabled).not.toBe(false);
    for (const slider of tree.UNSAFE_getAllByType(Slider)) {
      expect(slider.props.disabled).toBe(true);
    }
  });

  it('leaves the card able to take a scroll touch when idle', async () => {
    const { node } = await panel();

    expect(node.props.pointerEvents).not.toBe('none');
    expect(node.props.pointerEvents).not.toBe('box-none');
  });

  it('leaves the sliders live when no run is going', async () => {
    const { tree } = await panel();

    for (const slider of tree.UNSAFE_getAllByType(Slider)) {
      expect(slider.props.disabled).toBeFalsy();
    }
  });

  it('gives each slider a stable selector for drag checks', async () => {
    const { tree } = await panel();

    expect(tree.UNSAFE_getAllByType(Slider).map((slider) => slider.props.testID)).toEqual([
      'param-slider-proximityThreshold',
      'param-slider-minSectionLength',
      'param-slider-maxSectionLength',
      'param-slider-minActivities',
      'param-slider-divergenceThreshold',
    ]);
  });
});
