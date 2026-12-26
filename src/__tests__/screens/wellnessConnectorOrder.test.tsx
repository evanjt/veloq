/**
 * Scenario: an athlete with intervals.icu and Garmin connected opens the
 * connector order on the Sources screen.
 *
 * Expected behaviour: moving a connector up writes the new order, choosing one
 * connector passes it as the exclusive choice, the write is awaited before the
 * wellness reads are refreshed, and a refused write shows an error and the
 * order the engine still holds.
 */

import { Platform, StyleSheet } from 'react-native';
import { Provider as PaperProvider } from 'react-native-paper';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FfiSourceKind, settings } from 'veloqrs';

import {
  WellnessConnectorOrder,
  WellnessOrderFixture,
} from '@/features/settings/components/WellnessConnectorOrder';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { queryKeys } from '@/shared/query/queryKeys';
import { layout } from '@/theme';

// The popup's real open waits on a timer and a measured layout, which a loaded worker misses.
jest.mock('@/shared/ui/ContextMenu', () =>
  require('../__shared__/inlineMenu').contextMenuOpenAtOnce()
);
jest.mock('react-native-paper', () => require('../__shared__/inlineMenu').paperWithInlineMenu());
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

type Held = { order: FfiSourceKind[]; exclusive?: FfiSourceKind; intervalsPullsGarmin: boolean };
let held: Held;

function renderOrder() {
  const client = new QueryClient();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <PaperProvider>
        <WellnessConnectorOrder />
      </PaperProvider>
    </QueryClientProvider>
  );
  return { invalidate };
}

/** Opens the "use wellness from" list and presses the option with this label. */
async function chooseSource(label: string) {
  await act(async () => {
    await fireEvent.press(screen.getByTestId('wellness-only'));
  });
  const items = await screen.findAllByRole('menuitem');
  const item = items.find((i) => i.props.accessibilityLabel === label);
  await act(async () => {
    await fireEvent.press(item!);
  });
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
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

it('passes the chosen connector as the exclusive choice, and none when all are chosen', async () => {
  renderOrder();
  await chooseSource(SOURCE_NAME_KEY[FfiSourceKind.Garmin]);
  await waitFor(() =>
    expect(settings.setWellnessConnectors).toHaveBeenLastCalledWith(
      [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      FfiSourceKind.Garmin
    )
  );
  await waitFor(() => expect(settings.wellnessConnectors).toHaveBeenCalledTimes(2));
  await chooseSource('sources.wellnessOrder.all');
  await waitFor(() =>
    expect(settings.setWellnessConnectors).toHaveBeenLastCalledWith(
      [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      undefined
    )
  );
});

it('titles the group with a header and draws one row per source with its position and moves', () => {
  renderOrder();
  expect(screen.getByRole('header', { name: 'sources.wellnessOrder.title' })).toBeTruthy();
  const rows = screen.getAllByTestId(/^wellness-order-row-/);
  expect(rows).toHaveLength(2);
  expect(screen.getAllByLabelText(/sources.wellnessOrder.moveUpNamed/)).toHaveLength(2);
  expect(screen.getAllByLabelText(/sources.wellnessOrder.moveDownNamed/)).toHaveLength(2);
  expect(screen.getByTestId('wellness-order-position-garmin')).toHaveTextContent('2');
});

it('adds nothing above the rows while a write is pending', async () => {
  jest
    .mocked(settings.setWellnessConnectors)
    .mockImplementation(() => new Promise<void>(() => undefined));
  renderOrder();
  const before = screen.getByTestId('wellness-order').children.length;
  fireEvent.press(screen.getByTestId('wellness-order-up-garmin'));
  await screen.findByTestId('wellness-order-saving');
  const root = screen.getByTestId('wellness-order');
  expect(root.children).toHaveLength(before);
  const ids = root.findAll((n) => typeof n.props.testID === 'string').map((n) => n.props.testID);
  expect(ids.indexOf('wellness-order-saving')).toBeGreaterThan(
    ids.indexOf('wellness-order-row-garmin')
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
  expect(screen.getByTestId('wellness-only')).toBeDisabled();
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
  expect(
    StyleSheet.flatten(screen.getByTestId('wellness-order-error-frame').props.style)
      .marginHorizontal
  ).toBe(layout.screenPadding);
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

it('refreshes the thresholds and profile reads after the order is written', async () => {
  const { invalidate } = renderOrder();
  fireEvent.press(screen.getByTestId('wellness-order-up-garmin'));
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.thresholdsScreen })
  );
  expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.profile.fields });
});

it('draws the order a gallery fixture gives, whatever the engine holds', () => {
  jest.mocked(settings.wellnessConnectors).mockImplementation(() => ({
    order: [FfiSourceKind.Intervals],
    intervalsPullsGarmin: false,
  }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PaperProvider>
        <WellnessOrderFixture.Provider
          value={{
            order: [FfiSourceKind.Garmin, FfiSourceKind.Intervals],
            intervalsPullsGarmin: false,
          }}
        >
          <WellnessConnectorOrder />
        </WellnessOrderFixture.Provider>
      </PaperProvider>
    </QueryClientProvider>
  );

  expect(screen.getAllByTestId(/^wellness-order-row-/)[0]).toHaveProp(
    'testID',
    'wellness-order-row-garmin'
  );
});
