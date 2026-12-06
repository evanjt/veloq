import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StyleSheet, View } from 'react-native';

import { SeasonComparison } from '@/features/stats/components/SeasonComparison';
import { getEngine } from '@/shared/native/engine';
import { themePalette } from '@/theme';
import { markedRowStyle } from '@/shared/ui/Card';
import { capturePans, scrub, scrubPan } from '../__shared__/chartScrub';
import { fitnessScreenRead } from '../__shared__/fitnessScreenRead';
import { WithScreenRead } from '../__shared__/withScreenRead';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: true }) }));

afterEach(() => jest.restoreAllMocks());

/** The ground the summary strip sits on: the nearest ancestor of its row that paints one. */
function summaryGround() {
  let node = screen
    .UNSAFE_getAllByType(View)
    .find((view) => StyleSheet.flatten(view.props.style)?.minHeight === 44)?.parent;
  while (node && StyleSheet.flatten(node.props.style)?.backgroundColor === undefined) {
    node = node.parent;
  }
  return StyleSheet.flatten(node?.props.style)?.backgroundColor;
}

it('draws the season summary with a visible dark region tint', async () => {
  (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
    getFitnessScreenData: fitnessScreenRead({
      months: () => [
        {
          year: 2026,
          month: 1,
          stats: { count: 1, totalDuration: 3600, totalDistance: 40000, totalTss: 50 },
        },
      ],
    }),
    subscribe: () => () => {},
  } as unknown as ReturnType<typeof getEngine>);
  const built = capturePans();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <WithScreenRead>{(training) => <SeasonComparison training={training} />}</WithScreenRead>
    </QueryClientProvider>
  );

  await waitFor(() => {
    expect(summaryGround()).toBe(themePalette(true).surfaceTinted);
  });

  const chart = view.UNSAFE_getAllByType(View).find((node) => node.props.onLayout);
  await act(async () => {
    await fireEvent(chart!, 'layout', { nativeEvent: { layout: { width: 360, height: 200 } } });
  });
  await scrub(scrubPan(built), 10);
  expect(summaryGround()).toBe(markedRowStyle.backgroundColor);
  await view.unmount();
  client.clear();
});
