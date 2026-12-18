/**
 * Scenario: the route overlay picker is a formSheet route that answers its caller through the
 * sheet request channel. Two routes leave from the same start, one 4.2 km and one 12.6 km, each
 * ridden twice.
 *
 * Expected behaviour: each row shows its distance beside its attempt count, a tapped route
 * resolves the caller with its id, "No route" resolves null, and closing without a tap cancels.
 */

import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';

import RouteOverlaySheet from '@/app/sheets/route-overlay';
import { rootScreenLayout } from '@/shared/ui/rootScreenLayout';
import { openSheet } from '@/shared/app/sheetRequest';
import { sheetScrollHandsOff, sheetScrollPlacement } from '../__shared__/sheetScrollPlacement';
import { useGroupSummaries } from '@/features/routes/hooks/useEngine';
import { getEngine } from '@/shared/native/engine';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { request?: string } = {};

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: jest.fn(() => true),
}));
jest.mock('@/features/routes/hooks/useEngine', () => ({ useGroupSummaries: jest.fn() }));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => ({})),
}));

function summary(groupId: string, distanceMeters: number) {
  return {
    groupId,
    representativeId: `${groupId}-rep`,
    activityCount: 2,
    customName: undefined,
    bounds: undefined,
    sportTypes: ['Ride'],
    distanceMeters,
  };
}

async function renderPicker(selectedRouteId: string | null = null) {
  const result = openSheet('sheets/route-overlay', {
    activityType: 'Ride',
    selectedRouteId,
  });
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  return {
    screen: await render(
      rootScreenLayout({ route: { name: 'sheets/route-overlay' }, children: <RouteOverlaySheet /> })
    ),
    result,
  };
}

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  (useGroupSummaries as jest.Mock).mockReturnValue({
    totalCount: 3,
    summaries: [summary('short', 4200), summary('long', 12600), summary('unknown', 0)],
  });
});

it("shows each route's distance beside its attempt count", async () => {
  const { screen } = await renderPicker();

  expect(screen.getByText(/^4\.2 km · /)).toBeTruthy();
  expect(screen.getByText(/^12\.6 km · /)).toBeTruthy();
});

it('shows the count alone for a route whose distance is unknown', async () => {
  const { screen } = await renderPicker();

  const rows = screen.getAllByText(/recording\.routeOverlay\.activities/);
  expect(rows).toHaveLength(3);
  expect(rows.filter((row) => /km|mi|m ·/.test(String(row.props.children)))).toHaveLength(2);
});

it('shows the distance in miles for an imperial athlete', async () => {
  const { useMetricSystem } = jest.requireMock('@/shared/app');
  useMetricSystem.mockReturnValue(false);

  const { screen } = await renderPicker();

  expect(screen.getByText(/^2\.6 mi · /)).toBeTruthy();
});

it('shows live percentages and orders routes by overlap after the recorded track grows', async () => {
  const streams = useRecordingStore.getState().streams;
  await act(() => {
    useRecordingStore.setState({
      streams: {
        ...streams,
        latlng: [
          [47, 7],
          [47.001, 7],
        ],
        distance: [0, 350],
      },
    });
  });
  (getEngine as jest.Mock).mockReturnValue({
    liveRouteOverlaps: jest.fn().mockResolvedValue([
      { groupId: 'short', percentage: 10 },
      { groupId: 'long', percentage: 75 },
      { groupId: 'unknown', percentage: 0 },
    ]),
  });

  const { screen } = await renderPicker();
  await waitFor(() => expect(screen.getByText(/sections\.overlapPercent.*75/)).toBeTruthy());
  expect(
    screen.getByTestId('route-overlay-list').props.data.map((group: { id: string }) => group.id)
  ).toEqual(['long', 'short', 'unknown']);
  await act(() => useRecordingStore.setState({ streams }));
});

async function growTrack() {
  const streams = useRecordingStore.getState().streams;
  await act(() => {
    useRecordingStore.setState({
      streams: {
        ...streams,
        latlng: [
          [47, 7],
          [47.001, 7],
        ],
        distance: [0, 350],
      },
    });
  });
  return () => act(() => useRecordingStore.setState({ streams }));
}

it('prints a measured overlap in its row and nothing for a route the measurement did not answer', async () => {
  const restore = await growTrack();
  (getEngine as jest.Mock).mockReturnValue({
    liveRouteOverlaps: jest.fn().mockResolvedValue([{ groupId: 'long', percentage: 75 }]),
  });

  const { screen } = await renderPicker();
  await waitFor(() =>
    expect(screen.getByTestId('route-overlay-overlap-long')).toHaveTextContent(
      /sections\.overlapPercent.*75/
    )
  );
  expect(screen.queryByTestId('route-overlay-overlap-short')).toBeNull();
  expect(screen.queryByTestId('route-overlay-overlap-unknown')).toBeNull();
  expect(screen.queryByText(/"percent":"0/)).toBeNull();
  expect(screen.queryAllByLabelText(/common\.noData/)).toHaveLength(0);
  restore();
});

it('prints no percentage before the first measurement or after a failed one', async () => {
  const restore = await growTrack();
  const measure = jest.fn().mockRejectedValue(new Error('engine down'));
  (getEngine as jest.Mock).mockReturnValue({ liveRouteOverlaps: measure });

  const { screen } = await renderPicker();
  await waitFor(() => expect(measure).toHaveBeenCalled());
  await act(async () => {});

  expect(screen.queryByText(/sections\.overlapPercent/)).toBeNull();
  for (const id of ['long', 'short', 'unknown']) {
    expect(screen.queryByTestId(`route-overlay-overlap-${id}`)).toBeNull();
  }
  expect(screen.queryAllByLabelText(/common\.noData/)).toHaveLength(0);
  restore();
});

it('resolves the caller with the tapped route and dismisses', async () => {
  const { screen, result } = await renderPicker();

  await fireEvent.press(screen.getByTestId('route-overlay-option-long'));

  await expect(result).resolves.toEqual({ kind: 'selected', value: 'long' });
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('resolves null for "No route", which clears the overlay', async () => {
  const { screen, result } = await renderPicker('short');

  await fireEvent.press(screen.getByTestId('route-overlay-none'));

  await expect(result).resolves.toEqual({ kind: 'selected', value: null });
});

it('marks the current route as selected', async () => {
  const { screen } = await renderPicker('short');

  expect(screen.getByTestId('route-overlay-option-short').props.accessibilityState).toMatchObject({
    selected: true,
  });
  expect(screen.getByTestId('route-overlay-option-long').props.accessibilityState).toMatchObject({
    selected: false,
  });
  expect(screen.getByTestId('route-overlay-none').props.accessibilityState).toMatchObject({
    selected: false,
  });
});

it('keeps its scroll view where the iOS sheet sizes it', async () => {
  const { screen } = await renderPicker();
  expect(sheetScrollPlacement(screen.toJSON())).not.toBe('nested');
});

it('hands a drag to its list on Android, before the sheet takes it', async () => {
  const { screen } = await renderPicker();
  expect(sheetScrollHandsOff(screen.toJSON())).toBe(true);
});

it('resolves cancelled when it unmounts without a tap', async () => {
  const { screen, result } = await renderPicker();
  await screen.unmount();
  await expect(result).resolves.toEqual({ kind: 'cancelled' });
});

it('marks only the chosen route with the shared row check', async () => {
  const { screen } = await renderPicker('long');
  const check = (id: string) =>
    within(screen.getByTestId(id)).queryByTestId('row-selected', { includeHiddenElements: true });

  expect(check('route-overlay-option-long')).not.toBeNull();
  expect(check('route-overlay-option-short')).toBeNull();
  expect(check('route-overlay-none')).toBeNull();
});

it('leads the "No route" row with the radio alone, no glyph of its own', async () => {
  const { screen } = await renderPicker();
  const glyphs = (id: string) =>
    within(screen.getByTestId(id)).UNSAFE_queryAllByType(MaterialCommunityIcons);

  expect(glyphs('route-overlay-none').map((g) => g.props.name)).not.toContain(
    'close-circle-outline'
  );
});
