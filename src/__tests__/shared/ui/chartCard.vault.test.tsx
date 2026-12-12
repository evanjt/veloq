/**
 * Scenario: chart cards each assembled a card, a title row and a headline figure by hand.
 *
 * Expected behaviour: one `ChartCard` draws the card, the heading with its value and trend,
 * an optional headline tile and the body, and every part's test id derives from the block id.
 */

import React from 'react';
import { Text } from 'react-native';
import { render } from '@testing-library/react-native';

import { ChartCard } from '@/shared/ui/ChartCard';
import { initialiseI18n } from '@/i18n';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

beforeAll(async () => {
  await initialiseI18n('en-AU');
});

describe('ChartCard', () => {
  it('names the card, its heading and its headline from the block id', async () => {
    const { getByTestId } = await render(
      <ChartCard
        blockId="demo-chart"
        title="Demo"
        headline={{ label: 'Latest', value: '12.5', unit: '%' }}
      >
        <Text testID="body">plot</Text>
      </ChartCard>
    );
    expect(getByTestId('demo-chart')).toBeTruthy();
    expect(getByTestId('demo-chart-header-title').props.children).toBe('Demo');
    expect(getByTestId('demo-chart-headline')).toBeTruthy();
    expect(getByTestId('body')).toBeTruthy();
  });

  it('draws no headline tile without one', async () => {
    const { queryByTestId } = await render(
      <ChartCard blockId="demo-chart" title="Demo">
        <Text>plot</Text>
      </ChartCard>
    );
    expect(queryByTestId('demo-chart-headline')).toBeNull();
  });

  it('draws the heading and body without a card ground when embedded', async () => {
    const { getByTestId, queryByTestId } = await render(
      <ChartCard blockId="demo-chart" title="Demo" embedded>
        <Text testID="body">plot</Text>
      </ChartCard>
    );
    expect(getByTestId('demo-chart-header-title')).toBeTruthy();
    expect(getByTestId('body')).toBeTruthy();
    expect(queryByTestId('demo-chart-body')).toBeNull();
  });
});
