import { render, screen } from '@testing-library/react-native';
import { ClimbingBestRows } from '@/features/fitness/components/ClimbingBestRows';
import { climbBestsOf, climbStatusOf } from '@/features/stats/hooks/useSeasonBests';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import type { BestEffortsData } from 'veloqrs';
import { ABSENT } from '@/shared/format/absent';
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

    it('shines a new climbing best and leaves the others plain', async () => {
      const bests = climbBestsOf(read, 'Running', Date.now()).map((best) => ({
        ...best,
        isNew: best.windowS === 15,
      }));
      await render(<ClimbingBestRows bests={bests} />);

      expect(screen.getByTestId('season-bests-climbing-15-shine')).toBeTruthy();
      expect(screen.queryByTestId('season-bests-climbing-600-shine')).toBeNull();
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
});
