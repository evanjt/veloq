/**
 * Scenario: a chart's key is one row drawn by the shared chart key, so every
 * chart keys its series the same way and in the same type.
 * Expected behaviour: each entry is a mark, dot, line bar or triangle beside
 * its name, in one wrapping row. The attempt scatter's key is that row.
 */

import React from 'react';
import { render, within } from '@testing-library/react-native';

import { ChartKey } from '@/shared/charts';
import { ScatterLegend } from '@/features/routes/components/section/ScatterLegend';
import { colors } from '@/theme';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

vaultIt('draws each entry as its mark beside its name in one row', async () => {
  const view = await render(
    <ChartKey
      isDark={false}
      testID="chart-key"
      entries={[
        { kind: 'dot', color: colors.textPrimary, label: 'Fitness', testID: 'key-fitness' },
        { kind: 'swatch', color: colors.textPrimary, label: 'Activity', testID: 'key-activity' },
        { kind: 'triangle', color: colors.textPrimary, label: 'Change', testID: 'key-change' },
        {
          kind: 'mark',
          mark: 'hollow',
          color: colors.textPrimary,
          label: 'Outside',
          testID: 'key-outside',
        },
        { kind: 'mark', mark: 'record', label: 'Record', testID: 'key-record' },
      ]}
    />
  );

  const row = view.getByTestId('chart-key');
  expect(within(row).getByTestId('key-fitness')).toHaveTextContent('Fitness');
  expect(within(row).getByTestId('key-activity')).toHaveTextContent('Activity');
  expect(within(row).getByTestId('key-change')).toHaveTextContent('Change');
  expect(within(row).getByTestId('key-outside')).toHaveTextContent('Outside');
  expect(within(row).getByTestId('key-record')).toHaveTextContent('Record');
});

vaultIt('keys the attempt scatter through the chart key row', async () => {
  const view = await render(
    <ScatterLegend isDark={false} direction="forward" showRecord showThisActivity showOutsideBand />
  );

  const row = view.getByTestId('scatter-legend-key');
  expect(within(row).getByTestId('scatter-legend-record')).toBeTruthy();
  expect(within(row).getByTestId('scatter-legend-this-activity')).toBeTruthy();
  expect(within(row).getByTestId('scatter-legend-outside-band')).toBeTruthy();
});
