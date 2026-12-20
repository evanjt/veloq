/**
 * Scenario: an athlete with intervals.icu and Garmin connected opens the
 * connector order on the Sources screen.
 *
 * Expected behaviour: moving a connector up writes the new order, choosing one
 * connector passes it as the exclusive choice, the write is awaited before the
 * wellness reads are refreshed, and a refused write shows an error and the
 * order the engine still holds.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FfiSourceKind, settings } from 'veloqrs';

import { WellnessConnectorOrder } from '@/features/settings/components/WellnessConnectorOrder';
import { queryKeys } from '@/shared/query/queryKeys';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

type Held = { order: FfiSourceKind[]; exclusive?: FfiSourceKind; intervalsPullsGarmin: boolean };
let held: Held;

function renderOrder() {
  const client = new QueryClient();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <WellnessConnectorOrder />
    </QueryClientProvider>
  );
  return { invalidate };
}

beforeEach(() => {
  jest.clearAllMocks();
  held = { order: [FfiSourceKind.Intervals, FfiSourceKind.Garmin], intervalsPullsGarmin: false };
  jest.mocked(settings.wellnessConnectors).mockImplementation(() => ({ ...held }));
  jest.mocked(settings.setWellnessConnectors).mockImplementation(async (order, exclusive) => {
    held = { ...held, order: [...order], ...(exclusive === undefined ? {} : { exclusive }) };
  });
});

it('writes the order with Garmin first when it is moved up', async () => {
  const { invalidate } = renderOrder();
  fireEvent.press(screen.getByTestId('wellness-order-up-garmin'));
  await waitFor(() =>
    expect(settings.setWellnessConnectors).toHaveBeenCalledWith(
      [FfiSourceKind.Garmin, FfiSourceKind.Intervals],
      undefined
    )
  );
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.wellness.all })
  );
  expect(screen.getAllByTestId(/^wellness-order-row-/)[0]).toHaveProp(
    'testID',
    'wellness-order-row-garmin'
  );
});

it('passes the chosen connector as the exclusive choice, and none when it is cleared', async () => {
  renderOrder();
  fireEvent.press(screen.getByTestId('wellness-only-garmin'));
  await waitFor(() =>
    expect(settings.setWellnessConnectors).toHaveBeenLastCalledWith(
      [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      FfiSourceKind.Garmin
    )
  );
  await waitFor(() => expect(settings.wellnessConnectors).toHaveBeenCalledTimes(2));
  fireEvent.press(screen.getByTestId('wellness-only-garmin'));
  await waitFor(() =>
    expect(settings.setWellnessConnectors).toHaveBeenLastCalledWith(
      [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      undefined
    )
  );
});

it('refuses a second write while one is running', async () => {
  let finish: () => void = () => undefined;
  jest
    .mocked(settings.setWellnessConnectors)
    .mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
  renderOrder();
  fireEvent.press(screen.getByTestId('wellness-order-up-garmin'));
  await screen.findByTestId('wellness-order-saving');
  fireEvent.press(screen.getByTestId('wellness-only-garmin'));
  expect(settings.setWellnessConnectors).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish();
  });
  expect(screen.queryByTestId('wellness-order-saving')).toBeNull();
});

it('shows the error and keeps the held order when the write is refused', async () => {
  jest.mocked(settings.setWellnessConnectors).mockRejectedValue(new Error('refused'));
  const { invalidate } = renderOrder();
  fireEvent.press(screen.getByTestId('wellness-order-up-garmin'));
  await screen.findByTestId('wellness-order-error');
  expect(screen.getAllByTestId(/^wellness-order-row-/)[0]).toHaveProp(
    'testID',
    'wellness-order-row-intervals'
  );
  expect(invalidate).not.toHaveBeenCalled();
});

it('lists nothing to order when fewer than two connectors serve wellness', () => {
  held = { order: [FfiSourceKind.Intervals], intervalsPullsGarmin: false };
  renderOrder();
  expect(screen.queryByTestId('wellness-order')).toBeNull();
});

vaultIt('says intervals.icu gets Garmin wellness too, when its profile says it pulls it', () => {
  held = { ...held, intervalsPullsGarmin: true };
  renderOrder();
  expect(screen.getByTestId('wellness-order-intervals-garmin')).toBeTruthy();
});

vaultIt('leaves that line out when intervals.icu does not pull Garmin wellness', () => {
  renderOrder();
  expect(screen.queryByTestId('wellness-order-intervals-garmin')).toBeNull();
});
