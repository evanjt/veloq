/**
 * Scenario: a point is selected on the power curve.
 *
 * Expected behaviour: the readout prints that point's duration and power, each
 * as a stat with its label, the power with its unit apart from the figure.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import { PowerCurveChart } from '@/features/stats/components/PowerCurveChart';
import type { PowerCurve } from '@/types';

const curve: PowerCurve = {
  type: 'power',
  sport: 'Ride',
  secs: [5, 60, 300, 1200, 3600],
  watts: [800, 500, 350, 300, 260],
};

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());

jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

jest.mock('@/features/stats/hooks/usePowerCurve', () => ({
  usePowerCurve: () => ({ data: curve, isLoading: false, error: null }),
}));

// The plot stands in as one control per point, which selects that point as a
// scrub would.
jest.mock('@/shared/charts', () => {
  const actual = jest.requireActual('@/shared/charts');
  const { Pressable } = jest.requireActual('react-native');
  return {
    ...actual,
    CurveChart: ({
      data,
      onSelect,
    }: {
      data: { secs: number }[];
      onSelect: (point: unknown) => void;
    }) =>
      data.map((point) => (
        <Pressable
          key={point.secs}
          testID={`select-${point.secs}`}
          onPress={() => onSelect(point)}
        />
      )),
  };
});

describe('the power curve readout', () => {
  it('prints the selected point as labelled stats', async () => {
    await render(<PowerCurveChart />);

    await fireEvent.press(screen.getByTestId('select-60'));

    const readout = screen.getByTestId('power-curve-readout');
    expect(within(readout).getByTestId('power-curve-watts-value')).toHaveTextContent('500 W');
    expect(within(readout).getByTestId('power-curve-watts').props.accessibilityLabel).toMatch(
      /activity\.power.*500 W/
    );
    expect(within(readout).getByTestId('power-curve-duration-value')).toHaveTextContent('1 min');
    expect(within(readout).getByTestId('power-curve-duration').props.accessibilityLabel).toMatch(
      /stats\.time/
    );
  });

  it('prints the longest effort while nothing is selected', async () => {
    await render(<PowerCurveChart />);

    expect(screen.getByTestId('power-curve-watts-value')).toHaveTextContent('260 W');
  });
});
