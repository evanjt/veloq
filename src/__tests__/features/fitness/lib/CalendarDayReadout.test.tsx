import { render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { RangeCoverage } from 'veloqrs';
import { useCalendarDayPanel } from '@/features/fitness/hooks/useCalendarDayPanel';
import { initialiseI18n } from '@/i18n';
import {
  calendarDayCells,
  calendarPanelMetrics,
  latestStoredDay,
  calendarDayReadout,
} from '@/features/fitness/lib/calendarDayReadout';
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

/** The panel the calendar grid draws, read from the hook the heatmap calls. */
function DayPanel({ date }: { date: string | null }) {
  const panel = useCalendarDayPanel(date, '2026-05-01', '2026-06-10');
  return (
    <Text testID="calendar-day-panel">
      {panel ? [panel.date, ...panel.cells.map((c) => `${c.label} ${c.value}`)].join(' | ') : ''}
    </Text>
  );
}

async function show(date: string | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = (d: string | null) => (
    <QueryClientProvider client={client}>
      <DayPanel date={d} />
    </QueryClientProvider>
  );
  const view = await render(element(date));
  return { view, show: (d: string | null) => view.rerender(element(d)) };
}

const line = () => {
  const text = screen.getByTestId('calendar-day-panel').props.children;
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

  describe('useCalendarDayPanel', () => {
    it('prints steps and Garmin figures with their labels and units', async () => {
      mockGetWellnessDays.mockReturnValue({
        days: [
          {
            date: '2026-06-01',
            steps: 9000,
            vo2max: 52.4,
            garmin: { stress: 31, bodyBattery: 80, respiration: 14.5, pulseOx: 96 },
            sportLoad: [],
          },
        ],
        coverage: RangeCoverage.Loaded,
        form: [],
        formZone: [],
        formText: [],
        tsbText: [],
        fitnessText: [],
        fatigueText: [],
        formAsPercent: false,
        formZoneEdges: [-30, -10, 5, 25],
      });
      await show('2026-06-01');

      expect(await screen.findByText(/Steps 9000/)).toBeTruthy();
      expect(line()).toBe(
        '2026-06-01 | Steps 9000 | VO2max 52.4 | Body Battery 80 | Garmin stress 31 | Respiration 14.5 | Pulse ox 96'
      );
    });

    it('names the load figures and the logged values of the selected day, absent where unread', async () => {
      await show('2026-06-01');

      expect(await screen.findByText(/Fitness 50/)).toBeTruthy();
      expect(line()).toBe(
        '2026-06-01 | Fitness 50 | Fatigue 60 | Form -10 | HRV 62 | Resting HR 48'
      );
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
        formAsPercent: true,
        formZoneEdges: [-30, -10, 5, 25],
      });
      await show('2026-06-01');

      expect(await screen.findByText(/Fitness 50/)).toBeTruthy();
      expect(line()).toContain('Form +20%');
    });

    it('draws the same cells for a day with less logged, with absent marks', async () => {
      const { show: reselect } = await show('2026-06-01');
      await screen.findByText(/Fitness 50/);
      const cellsOf = () =>
        line()
          .split(' | ')
          .slice(1)
          .map((c: string) => c.split(' ')[0]);
      const full = cellsOf();
      await reselect('2026-06-02');

      expect(await screen.findByText(/Fitness 51/)).toBeTruthy();
      expect(cellsOf()).toEqual(full);
      expect(line()).toContain('HRV --');
      expect(line()).toContain('Resting HR --');
    });

    it('shows the latest stored day while nothing is selected', async () => {
      await show(null);

      expect(await screen.findByText(/Fitness 51/)).toBeTruthy();
      expect(line()).toMatch(/^2026-06-02 \|/);
    });

    it('reads the window once across several selected days', async () => {
      const { show: reselect } = await show('2026-06-01');
      await screen.findByText(/Fitness 50/);
      await reselect('2026-06-02');
      await reselect('2026-06-03');

      expect(await screen.findByText(/^2026-06-03/)).toBeTruthy();
      expect(mockGetWellnessDays).toHaveBeenCalledTimes(1);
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

    it("lists steps, VO2max, body fat and Garmin's own figures after the logged values", () => {
      const readout = calendarDayReadout(
        day({
          weight: 70,
          steps: 9000,
          vo2max: 52.4,
          bodyFat: 14.2,
          stress: 3,
          garmin: { stress: 31, bodyBattery: 80, respiration: 14.5, pulseOx: 96 },
        })
      );

      expect(readout?.logged).toEqual([
        { metric: 'weight', value: 70 },
        { metric: 'steps', value: 9000 },
        { metric: 'vo2max', value: 52.4 },
        { metric: 'bodyFat', value: 14.2 },
        { metric: 'bodyBattery', value: 80 },
        { metric: 'garminStress', value: 31 },
        { metric: 'respiration', value: 14.5 },
        { metric: 'pulseOx', value: 96 },
      ]);
    });

    vaultIt('answers null for a day with no stored row', () => {
      expect(calendarDayReadout(undefined)).toBeNull();
    });
  });
});

describe('calendarDayCells', () => {
  /**
   * Scenario: the panel under the calendar grid draws one cell per metric, and which
   * metrics exist is settled from the whole window, never from the selected day.
   *
   * Expected behaviour: every day gets the same keys in the same order, a value the
   * day lacks is null, and a metric absent from the whole window has no cell.
   */
  const full = day({
    fitnessText: '50',
    fatigueText: '60',
    formText: '-10',
    hrv: 62,
    restingHR: 48,
    sleepSecs: 7 * 3600,
    sleepScore: 80,
    weight: 70,
  });
  const sparse = day({ id: '2026-06-11', fitnessText: '51' });

  it('gives a full day and an empty day the same cells in the same order', () => {
    const metrics = calendarPanelMetrics([full, sparse]);
    const a = calendarDayCells(metrics, calendarDayReadout(full));
    const b = calendarDayCells(metrics, calendarDayReadout(sparse));
    const none = calendarDayCells(metrics, calendarDayReadout(undefined));

    expect(a.map((c) => c.metric)).toEqual([
      'fitness',
      'fatigue',
      'form',
      'hrv',
      'restingHR',
      'sleepSecs',
      'sleepScore',
      'weight',
    ]);
    expect(b.map((c) => c.metric)).toEqual(a.map((c) => c.metric));
    expect(none.map((c) => c.metric)).toEqual(a.map((c) => c.metric));
    expect(b.find((c) => c.metric === 'fatigue')?.value).toBeNull();
    expect(none.every((c) => c.value === null)).toBe(true);
    expect(a.find((c) => c.metric === 'hrv')?.value).toBe(62);
  });

  it('has no cell for a metric no day of the window reads', () => {
    const metrics = calendarPanelMetrics([sparse, day({ id: '2026-06-12', hrv: 55 })]);

    expect(metrics).toEqual(['fitness', 'hrv']);
    expect(calendarDayCells(metrics, calendarDayReadout(full)).map((c) => c.metric)).toEqual([
      'fitness',
      'hrv',
    ]);
  });

  it('has no cells for an empty window', () => {
    expect(calendarPanelMetrics([])).toEqual([]);
  });

  it('names the latest stored day of the window', () => {
    const days = new Map([
      ['2026-06-03', day({ id: '2026-06-03' })],
      ['2026-06-09', day({ id: '2026-06-09' })],
      ['2026-06-05', day({ id: '2026-06-05' })],
    ]);

    expect(latestStoredDay(days)).toBe('2026-06-09');
    expect(latestStoredDay(new Map())).toBeNull();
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
