/**
 * Scenario: a chart's readout entries are its legend, so an entry can carry the
 * series key dot, act as a switch for its line and name a zone beside its value.
 *
 * Expected behaviour: `ChartReadout` draws the key dot and caption on the tile,
 * makes a pressable entry one switch named by its label, and keeps the value testID.
 */

import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import { ChartReadout } from '@/shared/ui/ChartReadout';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

describe('ChartReadout keyed entries', () => {
  it('draws a key dot and a caption on the entry', async () => {
    const view = await render(
      <ChartReadout
        items={[
          {
            key: 'form',
            label: 'Form',
            value: '-8',
            keyColor: '#123456',
            caption: 'Optimal',
            testID: 'r-form',
            keyTestID: 'r-form-key',
            captionTestID: 'r-form-zone',
          },
        ]}
      />
    );
    expect(view.getByTestId('r-form-key')).toBeTruthy();
    expect(view.getByTestId('r-form-value')).toHaveTextContent('-8', { exact: true });
    expect(view.getByTestId('r-form-zone')).toHaveTextContent('Optimal', { exact: true });
  });

  it('makes a pressable entry a switch that reports its state', async () => {
    const onPress = jest.fn();
    const view = await render(
      <ChartReadout
        items={[
          {
            key: 'ctl',
            label: 'Fitness',
            value: '41',
            keyColor: '#123456',
            testID: 'r-ctl',
            keyTestID: 'r-ctl-key',
            switchName: 'Fitness line',
            checked: false,
            onPress,
          },
        ]}
      />
    );
    const item = view.getByRole('switch', { name: 'Fitness line' });
    expect(item.props.accessibilityState).toMatchObject({ checked: false });
    expect(within(item).getByTestId('r-ctl-key')).toBeTruthy();
    await fireEvent.press(item);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
