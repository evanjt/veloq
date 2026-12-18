import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { ClimbingBestRows } from '@/features/fitness/components/ClimbingBestRows';
import { ClimbingStatusNote } from '@/features/fitness/components/ClimbingStatusNote';
import { climbBestsOf, climbStatusOf } from '@/features/stats/hooks/useSeasonBests';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import type { BestEffortsData } from 'veloqrs';
import { ABSENT } from '@/shared/format/absent';
import { StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import ExerciseDetailScreen from '@/features/strength/components/ExerciseDetailScreen';
import type { ClimbBest } from '@/features/stats';
import { layout } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-router',
    [
      () => jest.requireActual('expo-router'),
      () => ({
        ...jest.requireActual('expo-router'),
        Stack: require('@/__tests__/__shared__/nativeHeaderStandIn').Stack,
        router: {
          push: (...a: unknown[]) => mockPush(...a),
          canGoBack: () => true,
          back: jest.fn(),
        },
        useLocalSearchParams: () => ({ category: '7' }),
      }),
    ],
    1
  )
);

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@tanstack/react-query',
    [
      () => jest.requireActual('@tanstack/react-query'),
      () => ({
        ...jest.requireActual('@tanstack/react-query'),
        useQuery: () => ({
          data: {
            exerciseName: 'Kettlebell swing',
            sessions: [
              {
                activityId: 'kettle-1',
                activityName: 'Garage circuit',
                date: 20500,
                bestSet: { reps: 12, weightKg: 24 },
                estimatedOneRepMaxKg: 33.6,
              },
            ],
          },
          isLoading: false,
          isError: false,
          error: null,
          refetch: jest.fn(),
        }),
      }),
    ],
    1
  )
);

const read = {
  sports: [],
  climbing: [
    {
      sport: 'Run',
      owed: 0,
      sourceExcluded: 0,
      bests: [
        {
          label: '15s',
          windowS: 15,
          vam: 1800,
          wattsPerKg: 4.905,
          activityId: 'hill-run',
          activity: { activityId: 'hill-run', name: 'Hill reps', date: 0 },
        },
        { label: '5m', windowS: 300, vam: undefined, wattsPerKg: undefined },
        {
          label: '10m',
          windowS: 600,
          vam: 900,
          wattsPerKg: 2.45,
          activityId: 'hill-run',
          activity: { activityId: 'hill-run', name: 'Hill reps', date: 0 },
        },
      ],
    },
  ],
} as unknown as BestEffortsData;

const mockPush = jest.fn();

const pushed = () => mockPush.mock.calls.map(([target]) => target);

function expectTapTargetRow(row: ReactTestInstance) {
  const style = StyleSheet.flatten(row.props.style);
  expect(style.minHeight).toBeGreaterThanOrEqual(layout.minTapTarget);
  expect(row.props.hitSlop).toBeUndefined();
}

function expectNoArrow() {
  expect(screen.queryAllByText(/→/, { includeHiddenElements: true })).toEqual([]);
  for (const button of screen.queryAllByRole('button')) {
    expect(button.props.accessibilityLabel ?? '').not.toMatch(/→/);
  }
}

afterAll(settleVariants);

describe('climbingBests', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('expo-router', 0);
    useVariant('@tanstack/react-query', 0);
  });

  /**
   * Scenario: the engine read carries a climbing best per window for Ride and
   * Run, and Season Bests and Best Efforts drew only power and pace.
   *
   * Expected behaviour: Season Bests lists the climbing rows after the sport's
   * own bests, short windows in W/kg and long ones in m/h, an unmeasured window
   * as a dash, and the climbing rows alone keep the card from reading empty.
   */

  describe('climbBestsOf', () => {
    it('picks the family of the sport and none for swimming', () => {
      expect(climbBestsOf(read, 'Running', Date.now()).map((b) => b.label)).toEqual([
        '15 s',
        '5 min',
        '10 min',
      ]);
      expect(climbBestsOf(read, 'Cycling', Date.now())).toEqual([]);
      expect(climbBestsOf(read, 'Swimming', Date.now())).toEqual([]);
      expect(climbBestsOf(null, 'Running', Date.now())).toEqual([]);
    });

    it('carries a new best, and the day of one that is not new', () => {
      const now = Date.UTC(2026, 8, 20, 12);
      const fresh = {
        climbing: [
          {
            sport: 'Run',
            owed: 0,
            sourceExcluded: 0,
            bests: [
              {
                label: '15 s',
                windowS: 15,
                vam: 3000,
                wattsPerKg: 4.9,
                activityId: 'hill-run',
                activity: { activityId: 'hill-run', name: 'Hill reps', date: now / 1000 - 3600 },
                isNew: true,
              },
            ],
          },
        ],
      } as unknown as BestEffortsData;
      const old = {
        climbing: [
          {
            ...fresh.climbing[0],
            bests: [{ ...fresh.climbing[0].bests[0], isNew: false }],
          },
        ],
      } as unknown as BestEffortsData;
      const [best] = climbBestsOf(fresh, 'Running', now);
      expect(best.isNew).toBe(true);
      expect(climbBestsOf(old, 'Running', now)[0]).toMatchObject({
        isNew: false,
        activity: { date: '2026-09-20' },
      });
    });

    it('carries a missing value as null', () => {
      const [, unmeasured] = climbBestsOf(read, 'Running', Date.now());
      expect(unmeasured.vam).toBeNull();
      expect(unmeasured.wattsPerKg).toBeNull();
    });
  });

  describe('the climbing rows', () => {
    beforeEach(() => useUnitPreference.setState({ unitPreference: 'metric' }));

    it('draws W/kg for a short window, m/h for a long one and the absent mark for a gap', async () => {
      await render(<ClimbingBestRows bests={climbBestsOf(read, 'Running', Date.now())} />);

      expect(screen.getByText('4.91 units.wattsPerKg')).toBeTruthy();
      expect(screen.getByText('900 units.metresPerHour')).toBeTruthy();
      expect(screen.getByTestId('season-bests-climbing-300-value')).toHaveTextContent(ABSENT, {
        exact: true,
      });
      expect(screen.getAllByText('5 min').length).toBeGreaterThan(0);
      expect(screen.queryByText(/NaN/)).toBeNull();
    });
  });

  describe('climbStatusOf', () => {
    it('carries both counts of the sport row and zeros when there is none', () => {
      const counted = {
        sports: [],
        climbing: [{ sport: 'Ride', owed: 3, sourceExcluded: 2, bests: [] }],
      } as unknown as BestEffortsData;
      expect(climbStatusOf(counted, 'Cycling')).toEqual({ owed: 3, sourceExcluded: 2 });
      expect(climbStatusOf(counted, 'Running')).toEqual({ owed: 0, sourceExcluded: 0 });
      expect(climbStatusOf(null, 'Cycling')).toEqual({ owed: 0, sourceExcluded: 0 });
    });
  });

  describe('the climbing status note', () => {
    vaultIt('draws the excluded line only when the count is above zero', async () => {
      const { rerender } = await render(
        <ClimbingStatusNote status={{ owed: 0, sourceExcluded: 2 }} />
      );
      expect(screen.getByTestId('climbing-source-excluded')).toBeTruthy();

      await rerender(<ClimbingStatusNote status={{ owed: 0, sourceExcluded: 0 }} />);
      expect(screen.queryByTestId('climbing-source-excluded')).toBeNull();
      expect(screen.queryByTestId('climbing-owed')).toBeNull();
    });

    vaultIt('draws the still-computing line when rows are owed', async () => {
      await render(<ClimbingStatusNote status={{ owed: 3, sourceExcluded: 0 }} />);
      expect(screen.getByTestId('climbing-owed')).toBeTruthy();
    });
  });
});

vaultDescribe('activityOpeningRows', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('expo-router', 1);
    useVariant('@tanstack/react-query', 1);
  });

  /**
   * Scenario: a row that opens an activity was drawn five ways. Season Bests
   * opened the activity from its name alone, a text link ending in an arrow
   * with a slop that left it short of a tap target, and dropped the date Best
   * Efforts shows for the same effort. The climbing rows used a ghost button
   * whose label carried the arrow, the strip above the days-trained chart a
   * pill ending in one, and the exercise history opened a session only from a
   * button standing in for its title.
   *
   * Expected behaviour: each opens the activity from a full-width row at least
   * a tap target tall, whose spoken label names the activity and carries no
   * arrow, and a best states the date it was set.
   */

  beforeEach(() => mockPush.mockClear());

  describe('climbing bests', () => {
    it('states the date and opens the activity from the whole row', async () => {
      const bests = [
        {
          label: '10m',
          windowS: 600,
          vam: 1100,
          wattsPerKg: 3.2,
          activityId: 'kite-day',
          activity: { name: 'Kite session', date: '14 Feb 2026' },
        },
      ] as ClimbBest[];
      await render(<ClimbingBestRows bests={bests} />);

      expect(screen.getByText('14 Feb 2026')).toBeTruthy();
      const row = screen.getByTestId('season-bests-climbing-600');
      expect(row.props.accessibilityRole).toBe('button');
      expect(row.props.accessibilityLabel).toMatch(/Kite session/);
      expectTapTargetRow(row);
      expectNoArrow();

      await fireEvent.press(row);
      expect(pushed()).toEqual(['/activity/kite-day']);
    });
  });

  describe('exercise history', () => {
    it('opens a session from a row that holds its numbers', async () => {
      await render(<ExerciseDetailScreen />);

      const row = screen.getByRole('button', { name: /Garage circuit/ });
      expectTapTargetRow(row);
      expect(row.props.accessibilityLabel).toMatch(/strength\.bestSet/);
      expect(row).toContainElement(screen.getByTestId('exercise-session-kettle-1-best-set'));

      await fireEvent.press(row);
      expect(pushed()).toEqual(['/activity/kettle-1']);
    });
  });
});
