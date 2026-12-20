import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { render, renderHook, act, fireEvent } from '@testing-library/react-native';
import * as format from '@/shared/format/format';
import { ABSENT } from '@/shared/format/absent';
import { TodayRows } from '@/features/routes/components/TodayRows';
import { StyleSheet } from 'react-native';
import { initialiseI18n } from '@/i18n';
import { formZoneLabel } from '@/features/fitness/lib/fitness';
import { colors, darkColors } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { stubIdleScheduler, type IdleScheduler } from '@/__tests__/__shared__/idleScheduler';
import { useInsights } from '@/features/insights/hooks/useInsights';
import { fetchInsightsDataFromEngine } from '@/features/insights/lib/computeInsightsData';
import { getEngine } from '@/shared/native/engine';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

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
  isLoading: false,
};

const LOCALE_DIR = path.join(process.cwd(), 'src/i18n/locales');

function locales(): [string, Record<string, unknown>][] {
  return fs
    .readdirSync(LOCALE_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => [name, JSON.parse(fs.readFileSync(path.join(LOCALE_DIR, name), 'utf8'))]);
}

function strings(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (node && typeof node === 'object') return Object.values(node).flatMap(strings);
  return [];
}

let mockType = 'Swim';

let mockDark = false;

let mockLanguage = 'en-AU';

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const mockFetch = fetchInsightsDataFromEngine as jest.MockedFunction<
  typeof fetchInsightsDataFromEngine
>;

const PATTERN = {
  sportType: 'Run',
  primaryDay: 2,
  avgDurationSecs: 3600,
  avgTss: 55,
  activityCount: 12,
  confidence: 0.8,
};

const engineCall = jest.fn((..._args: unknown[]) => ({ today: PATTERN, all: [PATTERN] }));

const engine = new Proxy({ subscribe: () => () => {} } as Record<string, unknown>, {
  get: (target, property: string) =>
    property in target ? target[property] : (...args: unknown[]) => engineCall(...args),
});

let idle: IdleScheduler;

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

    vaultIt('has no TSS formatter left to reach for', () => {
      expect((format as Record<string, unknown>).formatTSS).toBeUndefined();
    });
  });

  describe('the locales', () => {
    vaultIt.each(locales())('%s carries no TSS label key', (_name, bundle) => {
      const stats = (bundle.stats ?? {}) as Record<string, unknown>;
      expect(stats.tss).toBeUndefined();
      expect(stats.loadTss).toBeUndefined();
    });

    vaultIt.each(locales())('%s never names the Training Stress Score or TSS', (_name, bundle) => {
      for (const text of strings(bundle)) {
        expect(text).not.toMatch(/Training Stress Score|\bTSS\b/);
      }
    });
  });

  describe('the Today banner', () => {
    beforeEach(() => {
      mockWorkout.todayWorkout = null;
      mockWorkout.tomorrowWorkout = null;
    });

    vaultIt('names Form beside the balance', async () => {
      const { getByText, queryByText } = await render(
        <TodayRows form={{ zone: 'optimal', text: '-12', asPercent: false }} />
      );

      expect(getByText(/Form \(TSB\) -12/)).toBeTruthy();
      expect(queryByText(/-12 TSB/)).toBeNull();
    });

    it('names Form without the TSB abbreviation when form is shown as a percentage', async () => {
      const { getByText, queryByText } = await render(
        <TodayRows form={{ zone: 'optimal', text: '-24%', asPercent: true }} />
      );

      expect(getByText(/Form -24%/)).toBeTruthy();
      expect(queryByText(/TSB/)).toBeNull();
    });

    vaultIt('prints a planned workout load as training load, not TSS', async () => {
      mockWorkout.todayWorkout = {
        id: 1,
        name: 'Lantern climb',
        day: '2026-01-02',
        sport: 'Ride',
        movingTime: 3600,
        trainingLoad: 72,
        lines: [],
        bar: [],
      };
      const { getByText, queryByText } = await render(<TodayRows form={null} />);

      expect(getByText(/Training load 72/)).toBeTruthy();
      expect(queryByText(/TSS/)).toBeNull();
    });
  });
});

vaultDescribe('TodayRows', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 1);
    useVariant('@/features/home/hooks/useTodayWorkout', 1);
    useVariant('@expo/vector-icons', 1);
    useVariant('@/features/wellness', 1);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/insights/lib/computeInsightsData', 0);
  });

  describe('TodayRows.todayBannerWorkoutGlyph', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('react-i18next', 1);
      useVariant('@expo/vector-icons', 1);
      useVariant('@/features/home/hooks/useTodayWorkout', 1);
      useVariant('@/features/wellness', 1);
    });

    /**
     * Scenario: a planned workout that is not a run was drawn with a cyclist.
     *
     * Expected behaviour: the workout's glyph is the one `sportIcon` gives
     * its sport, and no cyclist emoji is printed.
     */

    describe('TodayRows workout glyph', () => {
      it.each([
        ['Swim', 'swim'],
        ['Walk', 'walk'],
        ['Run', 'run'],
        ['Ride', 'bike'],
      ])('draws the %s icon', async (type, icon) => {
        mockType = type;
        const { queryByText } = await render(<TodayRows form={null} />);
        expect(queryByText(/\u{1F6B4}|\u{1F3C3}/u)).toBeNull();
        expect(queryByText(`icon:${icon}`, { includeHiddenElements: true })).not.toBeNull();
      });
    });
  });

  describe('TodayRows.todayBannerZoneText', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('react-i18next', 2);
      useVariant('@expo/vector-icons', 0);
      useVariant('@/features/home/hooks/useTodayWorkout', 2);
      useVariant('@/features/wellness', 0);
    });

    /**
     * Scenario: the Today banner names the day's form zone beside a dot in the
     * zone colour, and set the words in a text tint of each zone: five more
     * colours for one line of copy, a second colour per zone beside the dot's.
     *
     * Expected behaviour: the dot carries the zone colour and the words are body
     * text, in light and in dark.
     */

    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    afterEach(() => {
      mockDark = false;
    });

    describe('the Today banner form zone', () => {
      it.each([
        [false, colors.textPrimary],
        [true, darkColors.textPrimary],
      ])('sets the zone words in body text (dark %s)', async (dark, body) => {
        mockDark = dark;
        const tree = await render(
          <TodayRows form={{ zone: 'optimal', text: '-20', asPercent: false }} />
        );

        const words = tree.getByText(new RegExp(`${formZoneLabel('optimal')}$`));
        expect(StyleSheet.flatten(words.props.style).color).toBe(body);
      });
    });
  });
});

vaultDescribe('TodayRows.todayBannerNoWellness', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 2);
    useVariant('@/features/home/hooks/useTodayWorkout', 3);
    useVariant('@expo/vector-icons', 0);
    useVariant('@/features/wellness', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/insights/lib/computeInsightsData', 1);
  });

  describe('TodayRows.todayBannerNoWellness', () => {
    beforeAll(() => {
      useVariant('react-i18next', 2);
      useVariant('@/features/home/hooks/useTodayWorkout', 3);
      useVariant('@/features/wellness', 1);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/insights/lib/computeInsightsData', 0);
    });

    /**
     * Scenario: a workout is planned for today and the window holds no wellness row.
     *
     * Expected behaviour: the workout renders and the readiness row does not, so
     * no form figure is built from absent loads.
     */

    describe('TodayRows without a form reading', () => {
      it('draws the planned workout and no readiness row', async () => {
        const { queryByText, getByText } = await render(<TodayRows form={null} />);

        expect(getByText(/Tempo intervals/)).toBeTruthy();
        expect(queryByText(/TSB/)).toBeNull();
        expect(queryByText(/Grey zone/)).toBeNull();
        expect(queryByText(/^(today|routeIntelligence\.today)$/i)).toBeNull();
      });
    });

    /**
     * Scenario: seven Run sections hold a record set this week and the planned workout is a run.
     *
     * Expected behaviour: the card draws one count row from the engine's count, with no row
     * per section, and no row when the sport holds no record.
     */
    describe('TodayRows section records', () => {
      it('draws one count row for the planned sport and no row per section', async () => {
        const { queryAllByTestId } = await render(
          <TodayRows form={null} recentPrCounts={{ Run: 7, Ride: 2 }} />
        );

        expect(queryAllByTestId('insights-section-pr-row')).toHaveLength(1);
        expect(queryAllByTestId(/^section-row-/)).toHaveLength(0);
      });

      it('opens the Sections list narrowed to the sport and its recent records', async () => {
        mockNavigateTo.mockClear();
        const { getByTestId } = await render(<TodayRows form={null} recentPrCounts={{ Run: 7 }} />);

        await fireEvent.press(getByTestId('insights-section-pr-row'));

        expect(mockNavigateTo).toHaveBeenCalledTimes(1);
        const target = String(mockNavigateTo.mock.calls[0]![0]);
        const [path, query] = target.split('?');
        expect(path).toBe('/insights');
        expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
          tab: 'sections',
          sectionSport: 'Run',
          recentRecords: '1',
        });
      });

      it('draws no count row when the planned sport holds no record', async () => {
        const { queryAllByTestId } = await render(
          <TodayRows form={null} recentPrCounts={{ Ride: 2 }} />
        );

        expect(queryAllByTestId('insights-section-pr-row')).toHaveLength(0);
      });
    });
  });

  describe('TodayRows.todayBannerPatternHandover', () => {
    beforeAll(() => {
      useVariant('react-i18next', 3);
      useVariant('@/features/home/hooks/useTodayWorkout', 2);
      useVariant('@/features/wellness', 2);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/insights/lib/computeInsightsData', 1);
    });

    /**
     * Scenario: with nothing planned, the banner printed a sentence about the
     * weekday the athlete usually trains, and the insights hook handed it down.
     *
     * Expected behaviour: the banner draws no habit sentence, the hook returns
     * no pattern, and the banner makes no engine call.
     */

    // The banner's sentence is a key with three interpolations. Resolving it
    // against the real en-AU bundle keeps the assertion on what the athlete reads
    // rather than on the key name. The language is the athlete's, which names the
    // day.

    /** Answers to any method name, so the assertions cannot go stale on a rename. */

    beforeEach(() => {
      jest.clearAllMocks();
      mockLanguage = 'en-AU';
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
      idle = stubIdleScheduler('queued');
    });

    afterEach(() => {
      idle.restore();
      jest.restoreAllMocks();
    });

    describe('TodayRows', () => {
      it('renders no habit sentence when nothing is planned', async () => {
        const { queryByText } = await render(
          <TodayRows form={{ zone: 'fresh', text: '+10', asPercent: false }} />
        );

        expect(queryByText(/you usually/)).toBeNull();
        expect(engineCall).not.toHaveBeenCalled();
      });

      it('draws no readiness row and no TSB when there is no form reading', async () => {
        const { queryByText } = await render(<TodayRows form={null} />);

        expect(queryByText(/TSB/)).toBeNull();
        expect(queryByText(/^(today|routeIntelligence\.today)$/i)).toBeNull();
      });
    });

    describe('useInsights', () => {
      it('returns no pattern from the insights bundle', async () => {
        mockFetch.mockReturnValue({
          insightsData: { sportTypes: [] },
        } as unknown as ReturnType<typeof fetchInsightsDataFromEngine>);

        const { result } = await renderHook(() => useInsights());

        await act(() => {
          idle.flush();
        });

        expect(result.current).not.toHaveProperty('todayPattern');
        expect(engineCall).not.toHaveBeenCalled();
      });
    });
  });
});
