import React from 'react';
import { render, within } from '@testing-library/react-native';

import { ScatterLegend } from '@/features/routes/components/section/ScatterLegend';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

it('names the drawn trend as plain text, not a button', async () => {
  const tree = await render(
    <ScatterLegend
      isDark={false}
      direction="forward"
      showRecord={false}
      showThisActivity={false}
      showTrend
    />
  );

  expect(tree.getByText('sections.legendTrend')).toBeTruthy();
  expect(tree.queryByRole('button')).toBeNull();
  expect(tree.queryByText('sections.legendTrendMethod')).toBeNull();
});

it('counts the attempts off the scale inside the legend row', async () => {
  const tree = await render(
    <ScatterLegend
      isDark={false}
      direction="forward"
      showRecord={false}
      showThisActivity={false}
      fastCount={20}
      slowCount={3}
    />
  );

  const legend = within(tree.getByTestId('scatter-legend'));
  expect(legend.getByText(/^sections.scatterOffScale:.*"count":20/)).toBeTruthy();
  expect(legend.getAllByText(/^sections.scatterOffScale/)).toHaveLength(2);
});

it('omits the trend explanation when no curve is drawn', async () => {
  const tree = await render(
    <ScatterLegend isDark={false} direction="forward" showRecord={false} showThisActivity={false} />
  );

  expect(tree.queryByText('sections.legendTrend')).toBeNull();
});

it('names the hollow mark as an estimated time only when the plot draws one', async () => {
  const drawn = await render(
    <ScatterLegend
      isDark={false}
      direction="forward"
      showRecord={false}
      showThisActivity={false}
      showEstimated
    />
  );
  expect(drawn.getByTestId('scatter-legend-estimated')).toBeTruthy();
  expect(drawn.getByText('sections.legendEstimated')).toBeTruthy();

  const absent = await render(
    <ScatterLegend isDark={false} direction="forward" showRecord={false} showThisActivity={false} />
  );
  expect(absent.queryByTestId('scatter-legend-estimated')).toBeNull();
});
