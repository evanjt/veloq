/**
 * Scenario: the athlete opens the list of threshold changes from the
 * thresholds page.
 *
 * Expected behaviour: each sport with changes is a group, newest change first,
 * a row carrying the day, the figure, its value and the value before; a row
 * opens the activity that first carried it and a threshold pace reading opens
 * nothing; an empty history uses the standard empty state; and a library with
 * activities not downloaded says so in one line.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { ThresholdChanges } from '@/features/settings/components/ThresholdChanges';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));
const mockNavigateTo = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (...a: unknown[]) => mockNavigateTo(...a),
}));

const { ThresholdField: FfiThresholdField, RangeCoverage } = jest.requireActual(
  '@/__tests__/__shared__/veloqrsStub'
);

const mockSettings = jest.requireMock('veloqrs').settings as {
  getThresholdHistory: jest.Mock;
};

const DAY = 86_400;
const MAY_3 = Date.UTC(2026, 4, 3) / 1000;
const JAN_12 = Date.UTC(2026, 0, 12) / 1000;

const lane = (field: number, changes: unknown[]) => ({ field, inForce: undefined, changes });

function history(overrides: Record<string, unknown> = {}) {
  return {
    sports: [
      {
        sport: 'Ride',
        lanes: [
          lane(FfiThresholdField.Ftp, [
            { activityId: 'a-old', date: JAN_12 - 30 * DAY, before: undefined, after: 256 },
            { activityId: 'a-new', date: MAY_3, before: 256, after: 262 },
          ]),
          lane(FfiThresholdField.ThresholdHr, [
            { activityId: 'a-hr', date: JAN_12, before: 170, after: 168 },
          ]),
          lane(FfiThresholdField.MaxHr, []),
        ],
      },
      { sport: 'Run', lanes: [lane(FfiThresholdField.ThresholdHr, [])] },
    ],
    eftp: { history: [], historyDays: [], changes: [], coverage: RangeCoverage.Loaded },
    thresholdPaces: [],
    activityCoverage: RangeCoverage.Loaded,
    completeFrom: undefined,
    ...overrides,
  };
}

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ThresholdChanges />
    </QueryClientProvider>
  );
}

describe('ThresholdChanges', () => {
  beforeEach(() => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    mockNavigateTo.mockReset();
    mockSettings.getThresholdHistory = jest.fn(async () => history());
  });

  it('lists two changes newest first with both values, grouped by sport', async () => {
    const { findByTestId, getByTestId, getAllByTestId, queryByTestId } = renderList();
    const newest = await findByTestId(`threshold-change-${FfiThresholdField.Ftp}-a-new-${MAY_3}`);
    expect(newest).toHaveTextContent(/262 units\.watts/);
    expect(newest).toHaveTextContent(/thresholds\.changes\.was:\{"value":"256 units\.watts"\}/);
    expect(getByTestId('threshold-changes-group-Ride')).toBeTruthy();
    expect(queryByTestId('threshold-changes-group-Run')).toBeNull();
    const order = [
      ...new Set(getAllByTestId(/^threshold-change-\d/).map((node) => node.props.testID as string)),
    ];
    expect(order.indexOf(`threshold-change-${FfiThresholdField.Ftp}-a-new-${MAY_3}`)).toBeLessThan(
      order.indexOf(`threshold-change-${FfiThresholdField.ThresholdHr}-a-hr-${JAN_12}`)
    );
    expect(
      order.indexOf(`threshold-change-${FfiThresholdField.ThresholdHr}-a-hr-${JAN_12}`)
    ).toBeLessThan(
      order.indexOf(`threshold-change-${FfiThresholdField.Ftp}-a-old-${JAN_12 - 30 * DAY}`)
    );
  });

  it('opens the activity that first carried a change', async () => {
    const { findByTestId } = renderList();
    fireEvent.press(await findByTestId(`threshold-change-${FfiThresholdField.Ftp}-a-new-${MAY_3}`));
    expect(mockNavigateTo).toHaveBeenCalledWith({
      pathname: '/activity/[id]',
      params: { id: 'a-new' },
    });
  });

  it('draws a first reading with no value before it and a pace reading that opens nothing', async () => {
    mockSettings.getThresholdHistory = jest.fn(async () =>
      history({
        sports: [{ sport: 'Run', lanes: [] }],
        thresholdPaces: [
          {
            sport: 'Run',
            date: JAN_12,
            pace: { speed: 3.5, metricText: '4:46', imperialText: '7:41' },
          },
          {
            sport: 'Run',
            date: MAY_3,
            pace: { speed: 3.6, metricText: '4:38', imperialText: '7:27' },
          },
        ],
      })
    );
    const { findByTestId } = renderList();
    const latest = await findByTestId(`threshold-change-pace-${MAY_3}`);
    expect(latest).toHaveTextContent(/4:38/);
    expect(latest).toHaveTextContent(/thresholds\.changes\.was:\{"value":"4:46/);
    expect(await findByTestId(`threshold-change-pace-${JAN_12}`)).not.toHaveTextContent(
      /thresholds\.changes\.was/
    );
    fireEvent.press(latest);
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it('draws the standard empty state for a library with no changes', async () => {
    mockSettings.getThresholdHistory = jest.fn(async () =>
      history({ sports: [{ sport: 'Ride', lanes: [] }] })
    );
    const { findByTestId, queryByTestId } = renderList();
    expect(await findByTestId('threshold-changes-empty')).toBeTruthy();
    expect(queryByTestId('threshold-changes-incomplete')).toBeNull();
  });

  it('says so in one line when activities are not downloaded', async () => {
    mockSettings.getThresholdHistory = jest.fn(async () =>
      history({ activityCoverage: RangeCoverage.NotFetched })
    );
    const { findByTestId } = renderList();
    expect(await findByTestId('threshold-changes-incomplete')).toHaveTextContent(
      'thresholds.changes.incomplete'
    );
  });

  it('names the day the list is complete from when the read gives one', async () => {
    mockSettings.getThresholdHistory = jest.fn(async () =>
      history({ activityCoverage: RangeCoverage.NotFetched, completeFrom: '2026-03-11' })
    );
    const { findByTestId } = renderList();
    const line = await findByTestId('threshold-changes-incomplete');
    expect(line).toHaveTextContent('thresholds.changes.incompleteFrom:{"day":"11 Mar 2026"}');
  });

  it('says the changes could not be read when the read fails', async () => {
    mockSettings.getThresholdHistory = jest.fn(async () => {
      throw new Error('closed');
    });
    const { findByTestId } = renderList();
    expect(await findByTestId('threshold-changes-failed')).toBeTruthy();
  });
});
