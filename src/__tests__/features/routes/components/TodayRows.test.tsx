import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import * as format from '@/shared/format/format';
import { ABSENT } from '@/shared/format/absent';
import { TodayRows } from '@/features/routes/components/TodayRows';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const mockOpenSheet = jest.fn(async () => ({ kind: 'dismissed' }));
jest.mock('@/shared/app/sheetRequest', () => ({
  ...jest.requireActual('@/shared/app/sheetRequest'),
  useSheetOpener: () => mockOpenSheet,
}));

const mockNavigateTo = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({ useTheme: () => ({ isDark: mockDark }) }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => {
      const { resolvedLocale } = jest.requireActual(
        '@/__tests__/i18n/resolvedLocale'
      ) as typeof import('@/__tests__/i18n/resolvedLocale');
      const bundle = resolvedLocale('en-GB');
      return {
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          i18n: { language: 'en-GB' },
          t: (key: string, values?: Record<string, string | number>) => {
            const text = key
              .split('.')
              .reduce<unknown>(
                (acc, part) =>
                  acc && typeof acc === 'object'
                    ? (acc as Record<string, unknown>)[part]
                    : undefined,
                bundle
              );
            if (typeof text !== 'string') return key;
            return text.replace(/\{\{(\w+)\}\}/g, (_m, name) => String(values?.[name] ?? ''));
          },
        }),
      };
    },
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        i18n: { language: 'en-AU' },
        t: (key: string) => key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ i18n: { language: 'en-AU' }, t: (key: string) => key }),
    }),
    () => {
      const { resolvedLocale } = jest.requireActual(
        '@/__tests__/i18n/resolvedLocale'
      ) as typeof import('@/__tests__/i18n/resolvedLocale');
      const bundle = resolvedLocale('en-AU');
      return {
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          i18n: { language: mockLanguage },
          t: (key: string, values?: Record<string, string | number>) => {
            const text = key
              .split('.')
              .reduce<unknown>(
                (acc, part) =>
                  acc && typeof acc === 'object'
                    ? (acc as Record<string, unknown>)[part]
                    : undefined,
                bundle
              );
            if (typeof text !== 'string') return key;
            return text.replace(/\{\{(\w+)\}\}/g, (_m, name) => String(values?.[name] ?? ''));
          },
        }),
      };
    },
  ])
);

jest.mock('@/features/home/hooks/useTodayWorkout', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home/hooks/useTodayWorkout',
    [
      () => ({
        useTodayWorkout: () => mockWorkout,
      }),
      () => ({
        useTodayWorkout: () => ({
          todayWorkout: {
            id: 1,
            name: 'Lane session',
            day: '2026-01-02',
            sport: mockType,
            movingTime: 2700,
            lines: [],
            bar: [],
          },
          tomorrowWorkout: null,
          isLoading: false,
        }),
      }),
      () => ({
        useTodayWorkout: () => ({ todayWorkout: null, tomorrowWorkout: null, isLoading: false }),
      }),
      () => ({
        useTodayWorkout: () => ({
          todayWorkout: {
            id: 1,
            name: 'Tempo intervals',
            day: '2026-01-02',
            sport: 'Run',
            movingTime: 3600,
            lines: [],
            bar: [],
          },
          tomorrowWorkout: null,
          isLoading: false,
        }),
      }),
    ]
  )
);

jest.mock('@expo/vector-icons', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@expo/vector-icons',
    [
      () => {
        const { View } = require('react-native');
        const Icon = () => <View />;
        return new Proxy(
          { __esModule: true },
          { get: (target, key) => (key in target ? target[key as never] : Icon) }
        );
      },
      () => {
        const { Text } = require('react-native');
        return {
          MaterialCommunityIcons: ({ name }: { name: string }) => <Text>{`icon:${name}`}</Text>,
        };
      },
    ],
    1
  )
);

jest.mock('@/features/wellness', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/wellness',
    [
      () => jest.requireActual('@/features/wellness'),
      () => ({
        useWellness: () => ({ data: [] }),
      }),
      () => ({
        useHasWellnessSource: () => true,
        useWellness: () => ({ data: [{ id: '2026-09-01', ctl: 50, atl: 40 }] }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        isEngineReady: () => true,
        getEngine: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/features/insights/lib/computeInsightsData', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/lib/computeInsightsData',
    [
      () => jest.requireActual('@/features/insights/lib/computeInsightsData'),
      () => ({
        fetchInsightsDataFromEngine: jest.fn(),
        computeInsightsFromData: jest.fn(() => ({ insights: [], failed: false })),
      }),
    ],
    1
  )
);

const mockWorkout = {
  todayWorkout: null as unknown,
  tomorrowWorkout: null as unknown,
  todayLines: [] as unknown[],
  isLoading: false,
};

let mockType = 'Swim';

let mockDark = false;

let mockLanguage = 'en-AU';

afterAll(settleVariants);

describe('TodayRows', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
    useVariant('@expo/vector-icons', 0);
    useVariant('@/features/wellness', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/insights/lib/computeInsightsData', 0);
  });

  /**
   * Scenario: intervals.icu's training load comes from power, heart rate or
   * pace depending on the activity, and the app labelled it TSS, a power-only
   * method, under five different names. The Today banner printed form as a bare
   * "(-12 TSB)", so it never read as the Form the Fitness tab explains.
   *
   * Expected behaviour: a load prints with no method suffix, no locale carries a
   * TSS key or names the Training Stress Score, and the banner names Form beside
   * its abbreviation.
   */

  describe('a training load figure', () => {
    it('prints the number with no method suffix', () => {
      const formatLoad = (format as Record<string, unknown>).formatLoad as (v: number) => string;
      expect(typeof formatLoad).toBe('function');
      expect(formatLoad(85)).toBe('85');
      expect(formatLoad(84.6)).toBe('85');
      expect(formatLoad(0)).toBe('0');
      expect(formatLoad(Number.NaN)).toBe(ABSENT);
      expect(formatLoad(-3)).toBe(ABSENT);
    });
  });

  describe('the Today banner', () => {
    beforeEach(() => {
      mockWorkout.todayWorkout = null;
      mockWorkout.tomorrowWorkout = null;
      mockWorkout.todayLines = [];
    });

    it("draws the athlete's own lines for today beside the source workout, each naming its owner", async () => {
      mockWorkout.todayWorkout = {
        id: 1,
        key: '77',
        name: 'Threshold 4 x 8',
        day: '2026-01-02',
        sport: 'Ride',
        movingTime: 3600,
        lines: [],
        bar: [],
      };
      mockWorkout.todayLines = [
        { id: 'l1', text: 'Upper B', sport: 'WeightTraining', day: '2026-01-02' },
      ];

      const { getByText, getByTestId } = await render(<TodayRows />);

      expect(getByText('Threshold 4 x 8')).toBeTruthy();
      expect(getByTestId('insights-plan-line-l1')).toBeTruthy();
      expect(getByText('Upper B')).toBeTruthy();
      expect(getByText('Your plan')).toBeTruthy();
      expect(getByText('intervals.icu')).toBeTruthy();
    });

    it('opens the day sheet on the day of a plan line when its row is pressed', async () => {
      mockWorkout.todayLines = [
        { id: 'l1', text: 'Upper B', sport: 'WeightTraining', day: '2026-01-02' },
      ];
      const { getByTestId } = await render(<TodayRows />);
      fireEvent.press(getByTestId('insights-plan-line-l1'));
      expect(mockOpenSheet).toHaveBeenCalledWith(
        'sheets/plan-day',
        expect.objectContaining({ day: '2026-01-02' })
      );
    });

    it('draws a day with only an own line, and a line with no text by its saved workout', async () => {
      mockWorkout.todayLines = [
        { id: 'l2', text: '', savedWorkoutName: 'Pull day', sport: 'WeightTraining' },
      ];
      const { getByText } = await render(<TodayRows />);
      expect(getByText('Pull day')).toBeTruthy();
    });

    it('draws nothing for a day with no workout or plan line, even when a caller still passes form', async () => {
      // Form is the Fitness page's to show, and the head of the list never
      // repeats it. A caller that still passes the retired prop gets no row for it.
      const retiredProp = {
        form: { zone: 'greyZone', text: '-5', asPercent: false },
      } as unknown as React.ComponentProps<typeof TodayRows>;
      const tree = await render(<TodayRows {...retiredProp} />);

      expect(tree.toJSON()).toBeNull();
      expect(tree.queryByText(/-5/)).toBeNull();
    });

    it('labels a workout planned for tomorrow Tomorrow, where the workout is drawn', async () => {
      mockWorkout.tomorrowWorkout = {
        id: 2,
        key: '78',
        name: 'Easy spin',
        day: '2026-01-03',
        sport: 'Ride',
        movingTime: 1800,
        lines: [],
        bar: [],
      };

      const { getByText, getByTestId } = await render(<TodayRows />);

      expect(getByText('Easy spin')).toBeTruthy();
      expect(getByTestId('insights-workout-row')).toBeTruthy();
      expect(getByText('Tomorrow')).toBeTruthy();
    });

    it("draws tomorrow's workout at full strength, so its name and load are readable", async () => {
      mockWorkout.tomorrowWorkout = {
        id: 2,
        key: '78',
        name: 'Easy spin',
        day: '2026-01-03',
        sport: 'Ride',
        movingTime: 1800,
        lines: [],
        bar: [],
      };

      const { getByText } = await render(<TodayRows />);

      // The Tomorrow caption already tells this workout from today's, so the
      // card itself must not be faded: no ancestor of its name may carry an
      // opacity below 1.
      let faded: number | undefined;
      for (let at: ReactTestInstance | null = getByText('Easy spin'); at; at = at.parent) {
        const opacity = StyleSheet.flatten(at.props.style)?.opacity;
        if (typeof opacity === 'number' && opacity < 1) {
          faded = opacity;
          break;
        }
      }
      expect(faded).toBeUndefined();
    });
  });
});
