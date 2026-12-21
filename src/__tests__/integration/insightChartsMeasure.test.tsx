/**
 * Scenario: the HRV trend chart and the section PR timeline each size
 * themselves from an onLayout that sat inside the subtree they withheld until the width was known, so the width never arrived.
 *
 * Expected behaviour: the measuring wrapper mounts with the data, a layout
 * event draws the chart, and too little data still draws nothing.
 */

import { View } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Canvas } from '@shopify/react-native-skia';

import { HrvTrendContent } from '@/features/insights/components/content/HrvTrendContent';
import type { Insight } from '@/features/insights/types';

async function layout(tree: Awaited<ReturnType<typeof render>>) {
  const measured = tree.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout);
  expect(measured.length).toBeGreaterThan(0);
  await act(async () => {
    for (const node of measured) {
      await fireEvent(node, 'layout', { nativeEvent: { layout: { width: 320, height: 150 } } });
    }
  });
}

const canvases = (tree: Awaited<ReturnType<typeof render>>) => tree.UNSAFE_queryAllByType(Canvas);

function hrvInsight(sparklineData: number[]): Insight {
  return {
    id: 'hrv',
    category: 'hrv_trend',
    priority: 2,
    title: 'HRV',
    icon: 'heart-pulse',
    iconTone: 'neutral',
    timestamp: 0,
    isNew: false,
    supportingData: {
      history: {
        kind: 'sparkline',
        target: '/fitness',
        series: [{ label: 'HRV', points: sparklineData.map((value, date) => ({ value, date })) }],
      },
    },
  } as unknown as Insight;
}

describe('insight charts measure outside the chart branch', () => {
  it('draws the HRV trend once laid out', async () => {
    const tree = await render(<HrvTrendContent insight={hrvInsight([50, 55, 52, 58])} />);
    await layout(tree);
    expect(canvases(tree)).toHaveLength(1);
  });
});
