/**
 * Scenario: a section or route ridden both ways, with the sport, the view and
 * the range to choose from above the plot.
 * Expected behaviour: sport, view and range share the one controls row, the
 * direction is a chip in the plot's corner that swaps it, and nothing else
 * draws a row of controls above the plot.
 */

import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';

import { SectionPerformanceSection } from '@/features/routes/components/section/SectionPerformanceSection';
import type { PerformanceDataPoint } from '@/types';
import { chooseView, viewOffered } from '../../__shared__/performanceViewMenu';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());

const ATTEMPTS = Array.from({ length: 6 }, (_, i) => ({
  id: `lap-${i}`,
  activityId: `ride-${i}`,
  date: new Date(2026, 5, i + 1),
  speed: 5 + i * 0.1,
  sectionTime: 305 + i * 10,
  sectionDistance: 3000,
  direction: i % 2 === 0 ? 'same' : 'reverse',
  x: i / 5,
})) as unknown as (PerformanceDataPoint & { x: number })[];

const HISTOGRAM = {
  startSecs: 290,
  binWidthSecs: 10,
  counts: [2, 1],
  binned: 3,
  unbinnedOutsideBand: 0,
};

function section(extra: Partial<React.ComponentProps<typeof SectionPerformanceSection>> = {}) {
  return (
    <SectionPerformanceSection
      isDark={false}
      sportType="Ride"
      chartData={ATTEMPTS}
      trendCurves={{}}
      histograms={{ forward: HISTOGRAM, reverse: HISTOGRAM }}
      forwardStats={{ avgTime: 300, lastActivity: null, count: 3 }}
      reverseStats={{ avgTime: 300, lastActivity: null, count: 3 }}
      bestForwardRecord={null}
      bestReverseRecord={null}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      onActivitySelect={jest.fn()}
      sectionTimeRange="all"
      onTimeRangeChange={jest.fn()}
      sportOptions={[
        { type: 'Ride', count: 4 },
        { type: 'Run', count: 2 },
      ]}
      onSelectSport={jest.fn()}
      {...extra}
    />
  );
}

describe('the performance controls row', () => {
  it('holds the sport, view and range menus and no second row above the plot', async () => {
    const tree = await render(section());

    const controls = within(tree.getByTestId('performance-controls'));
    expect(controls.getByTestId('chart-view')).toBeTruthy();
    expect(controls.getByTestId('section-time-range')).toBeTruthy();
    expect(tree.queryByTestId('chart-plot-row')).toBeNull();
    expect(tree.queryByTestId('performance-direction-row')).toBeNull();
    expect(tree.queryByTestId('section-chart-direction-forward')).toBeNull();
  });

  it('swaps the direction from a chip, and shows the reverse attempts', async () => {
    const onShownDirectionChange = jest.fn();
    const tree = await render(section({ onShownDirectionChange }));
    expect(onShownDirectionChange).toHaveBeenLastCalledWith('forward');

    await fireEvent.press(tree.getByTestId('section-chart-direction'));

    expect(onShownDirectionChange).toHaveBeenLastCalledWith('reverse');
    expect(tree.getByTestId('section-chart-direction')).toHaveTextContent('sections.reverse');
  });

  it('keeps the chip while the view changes', async () => {
    const tree = await render(section());
    expect(viewOffered(tree, 'histogram')).toBe(true);

    await chooseView(tree, 'histogram');

    expect(tree.getByTestId('attempt-histogram')).toBeTruthy();
    expect(tree.getByTestId('section-chart-direction')).toBeTruthy();
  });

  it('draws no chip for a section ridden one way', async () => {
    const forwardOnly = ATTEMPTS.filter((p) => p.direction !== 'reverse');
    const tree = await render(section({ chartData: forwardOnly }));

    expect(tree.queryByTestId('section-chart-direction')).toBeNull();
  });
});
