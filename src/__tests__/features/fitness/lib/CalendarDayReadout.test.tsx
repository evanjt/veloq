import { render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { RangeCoverage } from 'veloqrs';
import { useCalendarDayLine } from '@/features/fitness/hooks/useCalendarDayLine';
import { initialiseI18n } from '@/i18n';
import { useFormPreference } from '@/shared/app/FormPreferenceStore';
import { calendarDayReadout } from '@/features/fitness/lib/calendarDayReadout';
import { CardHeader } from '@/shared/ui/CardHeader';
import type { WellnessData } from '@/types';
import { colors, darkColors } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: (selector: (s: { isAuthenticated: boolean }) => unknown) =>
        selector({ isAuthenticated: true }),
    }),
    () => jest.requireActual('@/shared/app/AuthStore'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        ...jest.requireActual('@/shared/app'),
        useTheme: () => ({ isDark: mockIsDark }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/useEngineChannel', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useEngineChannel', [
    () => ({ useEngineChannel: () => undefined }),
    () => jest.requireActual('@/shared/native/useEngineChannel'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ getWellnessDays: mockGetWellnessDays }),
    }),
    () => jest.requireActual('@/shared/native/engine'),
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

const mockGetWellnessDays = jest.fn();

let mockIsDark = false;

/** The line the calendar grid's header carries, read from the hook the heatmap calls. */
function DayLine({ date }: { date: string | null }) {
  const line = useCalendarDayLine(date, '2026-05-01', '2026-06-10');
  return <Text testID="calendar-day-line">{line}</Text>;
}

async function show(date: string | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = (d: string | null) => (
    <QueryClientProvider client={client}>
      <DayLine date={d} />
    </QueryClientProvider>
  );
  const view = await render(element(date));
  return { view, show: (d: string | null) => view.rerender(element(d)) };
}

const line = () => {
  const text = screen.getByTestId('calendar-day-line').props.children;
  return Array.isArray(text) ? text.join('') : text;
};

const day = (over: Partial<WellnessData>): WellnessData =>
  ({ id: '2026-06-10', ...over }) as WellnessData;

const THEMES = [
  { name: 'light', isDark: false, secondary: colors.textSecondary },
  { name: 'dark', isDark: true, secondary: darkColors.textSecondary },
] as const;

afterAll(settleVariants);

describe('CalendarDayLine', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@/shared/native/useEngineChannel', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the calendar page reads the wellness of the day selected on the grid.
   *
   * Expected behaviour: the line names the date, fitness, fatigue, form and each
   * value logged, says so when none was, and selecting several days of one window
   * reads the engine once.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  beforeEach(() => {
    useFormPreference.getState().reset();
    mockGetWellnessDays.mockReset().mockReturnValue({
      days: [
        { date: '2026-06-01', ctl: 50.4, atl: 60.2, hrv: 62, restingHr: 48, sportLoad: [] },
        { date: '2026-06-02', ctl: 51, atl: 55, sportLoad: [] },
      ],
      coverage: RangeCoverage.Loaded,
      // The engine states each day's form once, from the rounded loads.
      form: [-10, -4],
      formZone: ['greyZone', 'greyZone'],
      formText: ['-10', '-4'],
      tsbText: ['-10', '-4'],
      fitnessText: ['50', '51'],
      fatigueText: ['60', '55'],
      formAsPercent: false,
      formZoneEdges: [-30, -10, 5, 25],
    });
  });

  describe('CalendarDayLine', () => {
    it('names the load figures and the logged values of the selected day', async () => {
      await show('2026-06-01');

      expect(await screen.findByText(/Fitness 50/)).toBeTruthy();
      expect(line()).toMatch(/Fatigue 60 · Form -10 · HRV 62 · Resting HR 48$/);
    });

    it('prints the form text the engine stated under the percentage setting', async () => {
      mockGetWellnessDays.mockReturnValue({
        days: [{ date: '2026-06-01', ctl: 50.4, atl: 39.6, sportLoad: [] }],
        coverage: RangeCoverage.Loaded,
        form: [10],
        formZone: ['greyZone'],
        formText: ['+20%'],
        tsbText: ['+20%'],
        fitnessText: ['50'],
        fatigueText: ['40'],
        formAsPercent: false,
        formZoneEdges: [-30, -10, 5, 25],
      });
      useFormPreference.getState().setFormAsPercent(true);
      await show('2026-06-01');

      expect(await screen.findByText(/Fitness 50/)).toBeTruthy();
      expect(line()).toMatch(/Form \+20% · /);
    });

    it('prints the signed form text the engine stated otherwise', async () => {
      mockGetWellnessDays.mockReturnValue({
        days: [{ date: '2026-06-01', ctl: 50.4, atl: 39.6, sportLoad: [] }],
        coverage: RangeCoverage.Loaded,
        form: [10],
        formZone: ['greyZone'],
        formText: ['+10'],
        tsbText: ['+10'],
        fitnessText: ['50'],
        fatigueText: ['40'],
        formAsPercent: false,
        formZoneEdges: [-30, -10, 5, 25],
      });
      await show('2026-06-01');

      expect(await screen.findByText(/Fitness 50/)).toBeTruthy();
      expect(line()).toMatch(/Form \+10 · /);
    });

    it('says when a day has no wellness logged', async () => {
      await show('2026-06-02');

      expect(screen.queryByText(/No wellness logged/)).toBeNull();
      expect(await screen.findByText(/No wellness logged/)).toBeTruthy();
      expect(line()).toContain('Fitness 51');
    });

    it('reads the window once across several selected days', async () => {
      const { show: reselect } = await show('2026-06-01');
      await screen.findByText(/Fitness 50/);
      await reselect('2026-06-02');
      await reselect('2026-06-03');

      expect(await screen.findByText(/No wellness logged/)).toBeTruthy();
      expect(mockGetWellnessDays).toHaveBeenCalledTimes(1);
    });

    vaultIt('states nothing while no day is selected', async () => {
      await show(null);

      expect(mockGetWellnessDays).not.toHaveBeenCalledTimes(0);
      expect(screen.queryByText(/Fitness/)).toBeNull();
    });
  });

  /**
   * Scenario: a day selected on the calendar grid states the load figures and
   * each wellness value the athlete logged that day.
   *
   * Expected behaviour: fitness, fatigue and form are the text the engine stated
   * for the day, never a number rounded here, only
   * logged values are listed, in a fixed order, and a day with no stored row
   * states none.
   */

  describe('calendarDayReadout', () => {
    it('states the engine form and lists the logged values in order', () => {
      const readout = calendarDayReadout(
        day({
          ctl: 50.4,
          atl: 60.5,
          fitnessText: '50',
          fatigueText: '61',
          formText: '-11',
          weight: 70,
          hrv: 62,
          restingHR: 48,
          sleepSecs: 7.5 * 3600,
        })
      );

      expect(readout).toEqual({
        fitness: '50',
        fatigue: '61',
        form: '-11',
        logged: [
          { metric: 'hrv', value: 62 },
          { metric: 'restingHR', value: 48 },
          { metric: 'sleepSecs', value: 7.5 * 3600 },
          { metric: 'weight', value: 70 },
        ],
      });
    });

    it('states no form when the engine stated none, and no values for an unlogged day', () => {
      expect(calendarDayReadout(day({ ctl: 40, fitnessText: '40' }))).toEqual({
        fitness: '40',
        fatigue: null,
        form: null,
        logged: [],
      });
    });

    vaultIt('answers null for a day with no stored row', () => {
      expect(calendarDayReadout(undefined)).toBeNull();
    });
  });
});

describe('CalendarDayReadoutDark', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('@/shared/native/useEngineChannel', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 1);
  });

  afterEach(() => {
    mockIsDark = false;
  });

  /**
   * Scenario: the selected day's line sits in the calendar header's subtitle, which
   * drew its text in a static light colour, so in the dark theme it was a grey near
   * 2.3:1 on the dark card.
   *
   * Expected behaviour: the subtitle draws the secondary text colour of the active
   * theme.
   */
  vaultDescribe('the calendar header subtitle', () => {
    vaultIt.each(THEMES)(
      'draws the secondary text colour of the $name theme',
      ({ isDark, secondary }) => {
        mockIsDark = isDark;
        render(
          <CardHeader title="Activity calendar" subtitle="Jun 1, 2026" testID="calendar-header" />
        );

        expect(
          StyleSheet.flatten(screen.getByTestId('calendar-header-subtitle').props.style).color
        ).toBe(secondary);
      }
    );
  });
});
