import { stalePROpportunityToInsight } from '@/features/insights/generators/stalePr';
import type { StalePROpportunity } from '@/features/insights/generators/stalePr';
import type { StalePrOpportunity } from 'veloqrs';
import { initialiseI18n, i18n } from '@/i18n';
import type { TFunc } from '@/features/insights/types';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { navigateTo } from '@/shared/app/navigation';
import { StalePRContent } from '@/features/insights/components/content/StalePRContent';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import { passesRecency } from '@/features/insights/lib/rules';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { stalePrCandidate, stalePrCards } from '@/__tests__/__shared__/stalePrCandidate';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/native/useSectionDetail', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSectionDetail', [
    () => ({
      useSectionDetail: (id: string) => ({ section: mockSection && { ...mockSection, id } }),
    }),
    () => ({
      useSectionDetail: () => ({ section: null }),
    }),
  ])
);

jest.mock('@/features/routes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes', [
    () => {
      const { View } = jest.requireActual('react-native');
      return {
        SectionMapView: (props: Record<string, unknown>) => (
          <View testID="section-map-view" {...props} />
        ),
      };
    },
    () => jest.requireActual('@/features/routes'),
  ])
);

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const mockT = (key: string, params?: Record<string, string | number>): string => {
  if (!params) return key;
  const paramStr = Object.entries(params)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
  return `${key} {${paramStr}}`;
};

const t = i18n.t.bind(i18n) as unknown as TFunc;

function opportunity(over: Partial<Record<string, unknown>>): StalePrOpportunity {
  return {
    sectionId: 'a',
    sectionName: 'Section a',
    bestTimeSecs: 372,
    daysSinceLast: 40,
    traversalCount: 6,
    gainPercent: 5,
    sportType: 'Run',
    fitnessMetric: 'pace',
    currentValue: 3.57,
    previousValue: 3.4,
    unit: '/km',
    ...over,
  } as unknown as StalePrOpportunity;
}

let mockSection: { id: string } | null = null;

const DAY = 86_400;

const NOW_MS = Date.UTC(2026, 9, 1);

const MARCH = Date.UTC(2026, 2, 1, 12) / 1000;

const JUNE = Date.UTC(2026, 5, 1, 12) / 1000;

function efforts(start: number, times: number[], record: string) {
  return times.map((value, i) => ({
    value,
    date: start + i * 7 * DAY,
    activityId: i === 0 ? record : `${record}-${i}`,
  }));
}

function climb(
  id: string,
  prDate: number,
  previousValue: number,
  times: number[],
  over: Partial<StalePrOpportunity> = {}
): StalePrOpportunity {
  return {
    sectionId: id,
    sectionName: `Climb ${id}`,
    bestTimeSecs: times[0],
    traversalCount: times.length,
    daysSinceLast: 60,
    fitnessMetric: 'power',
    currentValue: 262,
    previousValue,
    gainPercent: Math.round(((262 - previousValue) / previousValue) * 1000) / 10,
    unit: 'W',
    sportType: 'Ride',
    recentEfforts: efforts(prDate, times, `${id}-pr`),
    bestActivityId: `${id}-pr`,
    prDate,
    prPower: 200,
    prSharePercent: Math.round((200 / previousValue) * 100),
    fitnessHistory: [
      { value: previousValue, date: prDate },
      { value: 262, date: NOW_MS / 1000 - DAY },
    ],
    ...over,
  };
}

const MARCH_CLIMB = climb('a', MARCH, 230, [300, 312, 318, 320]);

const JUNE_CLIMB = climb('b', JUNE, 245, [410, 421, 433, 447, 452], {
  prPower: 240,
  prSharePercent: 98,
});

const HOUR = 3600;

afterAll(settleVariants);

describe('stalePr', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useSectionDetail', 0);
    useVariant('@/features/routes', 0);
  });

  // Mock translation function - returns key with interpolated params

  // Engine wall-clock stamps (local time read as UTC), so the record day reads the same in every zone.

  describe('stalePrMethodologyNamesNoVeloqEftp', () => {
    it('names the one method text, with no Veloq variant of it', () => {
      const [insight] = stalePrCards([opportunity({})], mockT as unknown as TFunc, 0);
      expect(insight.methodology?.description).toContain('insights.stalePr.methodology');
      expect(insight.methodology?.description).not.toContain('Veloq');
    });
  });

  describe('stalePrDetection', () => {
    describe('stalePROpportunityToInsight', () => {
      const opportunity: StalePROpportunity = {
        sectionId: 's1',
        sectionName: 'Hill Climb',
        bestTimeSecs: 263,
        daysSinceLast: 60,
        traversalCount: 5,
        fitnessMetric: 'power',
        currentValue: 220,
        previousValue: 200,
        gainPercent: 10,
        unit: 'W',
      };

      it('includes fitness values in subtitle', () => {
        const insight = stalePROpportunityToInsight(
          opportunity,
          stalePrCandidate([opportunity]),
          mockT
        );
        expect(insight.subtitle).toContain('200');
        expect(insight.subtitle).toContain('220');
      });

      it('includes supporting data with FTP comparison', () => {
        const insight = stalePROpportunityToInsight(
          opportunity,
          stalePrCandidate([opportunity]),
          mockT
        );
        expect(insight.supportingData!.dataPoints).toHaveLength(4);
        expect(insight.supportingData!.formula).toContain('220');
        expect(insight.supportingData!.formula).toContain('200');
        expect(insight.supportingData!.formula).toContain('+10%');
      });

      it('keeps the record in the sheet summary, and leaves the current value out of it', () => {
        const insight = stalePROpportunityToInsight(
          opportunity,
          stalePrCandidate([opportunity]),
          mockT
        );
        const summary = insight.supportingData!.stalePrSections![0]!.summary;
        expect(summary).toContain('200 W');
        expect(summary).not.toContain('220');
        expect(insight.body).toBeUndefined();
      });

      it('passes a fresh crossing of a record 370 days old through the recency gate', () => {
        const now = Date.UTC(2026, 11, 22, 9, 0, 0);
        const lastDecember = {
          ...opportunity,
          prDate: localWallClockToEpochSeconds(new Date(now - 370 * 86_400_000)),
          daysSinceLast: 60,
        };
        const insight = stalePROpportunityToInsight(
          lastDecember,
          stalePrCandidate([lastDecember]),
          mockT,
          now
        );

        expect(passesRecency(insight, now).passed).toBe(true);
        expect(insight.meta!.repetitionCount).toBe(opportunity.traversalCount);
      });
    });

    describe('stalePrFormulaNamesUnits', () => {
      // Scenario: a runner's critical speed moved from 3.40 to 3.57 metres a second.
      // The card face prints 4:54/km and 4:40/km, and the formula beside it printed
      // '(3.57 - 3.40) / 3.40' with no unit.
      //
      // Expected behaviour: each speed in the formula carries its unit, m/s for a
      // pace and watts for a power.

      describe('the stale PR formula names its units', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        it('labels each pace speed in metres a second', () => {
          const [insight] = stalePrCards([opportunity({})], t, 0);
          expect(insight.supportingData?.formula).toContain('(3.57 m/s - 3.40 m/s) / 3.40 m/s');
        });

        it('labels each swim speed in metres a second', () => {
          const [insight] = stalePrCards([opportunity({ unit: '/100m', sportType: 'Swim' })], t, 0);
          expect(insight.supportingData?.formula).toContain('(3.57 m/s - 3.40 m/s) / 3.40 m/s');
        });

        it('labels each power in watts', () => {
          const [insight] = stalePrCards(
            [
              opportunity({
                fitnessMetric: 'power',
                unit: 'W',
                sportType: 'Ride',
                currentValue: 252,
                previousValue: 238,
              }),
            ],
            t,
            0
          );
          expect(insight.supportingData?.formula).toContain('(252 W - 238 W) / 238 W');
        });

        it('labels every section line of a group formula', () => {
          const [group] = stalePrCards(
            [opportunity({}), opportunity({ sectionId: 'b', sectionName: 'Section b' })],
            t,
            0
          );
          const lines = (group.supportingData?.formula ?? '').split('\n');
          expect(lines).toHaveLength(2);
          for (const line of lines) expect(line).toContain('(3.57 m/s - 3.40 m/s) / 3.40 m/s');
        });
      });
    });

    describe('stalePrGroupIsPerSection', () => {
      // Scenario: two climbs whose records were set in March at an eFTP of 230 W
      // and in June at 245 W, with the athlete at 262 W now. The group card's
      // subtitle printed the first climb's 230 W as if it held for both, and its
      // sheet drew the first climb's efforts alone, unlabelled, under a bare trace.
      //
      // Expected behaviour: the group names only the value now. The sheet offers a
      // chip per section, and the chip picked drives the map, the numbers and the
      // efforts below it, each the selected section's own.

      beforeAll(() => initialiseI18n('en-GB'));
      beforeEach(() => {
        mockSection = null;
      });

      describe('a stale-PR group of two power sections', () => {
        it("names the value now and never one section's value on its record day", () => {
          const [group] = stalePrCards([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);

          expect(group.subtitle).toBe('Cycling eFTP now 262 W');
          expect(group.subtitle).not.toContain('230');
          expect(group.subtitle).not.toContain('245');
        });

        it("carries each section's own record day, fitness then and record power to its sheet", () => {
          const [group] = stalePrCards([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);
          const [march, june] = group.supportingData?.stalePrSections ?? [];

          expect(march.summary).toContain('230 W');
          expect(march.summary).toContain('1 Mar 2026');
          expect(march.effort).toBe('PR power 200 W, 87% of eFTP that day');
          expect(june.summary).toContain('245 W');
          expect(june.summary).toContain('1 Jun 2026');
          expect(june.effort).toBe('PR power 240 W, 98% of eFTP that day');
        });

        it("shows the second section's numbers and efforts once its chip is picked", async () => {
          const [group] = stalePrCards([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);
          await render(<StalePRContent insight={group} />);

          expect(
            screen.getByText(/You set this PR on 1 Mar 2026 at Cycling eFTP 230 W/)
          ).toBeTruthy();
          expect(
            screen.getAllByTestId('insight-series-readout-value').map((n) => n.props.children)
          ).toContain('5:20');

          fireEvent.press(screen.getByTestId('stale-pr-chip-b'));

          expect(
            screen.getByText(/You set this PR on 1 Jun 2026 at Cycling eFTP 245 W/)
          ).toBeTruthy();
          expect(screen.queryByText(/230 W/)).toBeNull();
          expect(screen.getByText('PR power 240 W, 98% of eFTP that day')).toBeTruthy();
          const readouts = screen
            .getAllByTestId('insight-series-readout-value')
            .map((n) => n.props.children);
          expect(readouts).toContain('7:32');
          expect(readouts).not.toContain('5:20');
        });

        it('opens the selected section on its record, and the record activity', async () => {
          const [group] = stalePrCards([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);
          await render(<StalePRContent insight={group} />);
          fireEvent.press(screen.getByTestId('stale-pr-chip-b'));

          fireEvent.press(screen.getByTestId('stale-pr-open-section'));
          expect(navigateTo).toHaveBeenLastCalledWith('/section/b?activityId=b-pr&origin=insights');
          fireEvent.press(screen.getByTestId('stale-pr-open-activity'));
          expect(navigateTo).toHaveBeenLastCalledWith('/activity/b-pr');
        });
      });
    });
  });

  /**
   * Scenario: the stale-PR card was decided twice, once by the engine's own
   * filter and sort over SQLite-resident trends, and once by a TypeScript
   * detector kept as the branch for jest and the pre-sync window. The two
   * policies drifted apart while the thresholds stayed single-sourced. It was
   * then decided by the engine, but through a call of this generator's own, on
   * top of the heaviest read in the tree.
   *
   * Expected behaviour: the engine decides, and only the engine, and the rows
   * ride the insights bundle. A bundle that carries none produces no card,
   * rather than a second opinion.
   */

  describe('stalePrEngineOnly', () => {
    const t = (key: string, params?: Record<string, string | number>) =>
      params ? `${key} ${JSON.stringify(params)}` : key;

    const NOW = Math.floor(Date.now() / 1000);

    const ROW: StalePrOpportunity = {
      sectionId: 's1',
      sectionName: 'Hill Climb',
      bestTimeSecs: 263,
      daysSinceLast: 90,
      traversalCount: 5,
      fitnessMetric: 'power',
      currentValue: 240,
      previousValue: 200,
      gainPercent: 20,
      unit: 'W',
      sportType: 'Ride',
      recentEfforts: [],
      prDate: 1_700_000_000,
      fitnessHistory: [],
    };

    describe('stalePrCards', () => {
      /**
       * The engine fills each row's recent efforts so the card has a line to draw
       * at list render, and the generator copies the row before building the card.
       */
      it('draws the single card from the efforts the row carries', () => {
        const row: StalePrOpportunity = {
          ...ROW,
          recentEfforts: [
            { value: 281, date: 1_700_000_000 },
            { value: 274, date: 1_700_600_000 },
            { value: 263, date: 1_701_200_000 },
            { value: 270, date: 1_701_800_000 },
            { value: 266, date: 1_702_400_000 },
            { value: 268, date: 1_703_000_000 },
          ],
        };

        const [card] = stalePrCards([row], t, NOW);

        expect(card.supportingData?.history).toMatchObject({
          kind: 'timeline',
          series: [{ label: 'insights.data.recentEfforts', points: row.recentEfforts }],
        });
      });

      it('carries no line when the row has too few efforts to draw one', () => {
        const row: StalePrOpportunity = {
          ...ROW,
          recentEfforts: [
            { value: 281, date: 1_700_000_000 },
            { value: 274, date: 1_700_600_000 },
            { value: 263, date: 1_701_200_000 },
            { value: 270, date: 1_701_800_000 },
            { value: 266, date: 1_702_400_000 },
          ],
        };

        const [card] = stalePrCards([row], t, NOW);

        expect(card.supportingData?.history).toBeUndefined();
      });

      /** An engine that could not answer leaves the field off the record. */
      it('renders nothing when the bundle has no opportunities at all', () => {
        expect(stalePrCards(undefined, t, NOW)).toEqual([]);
      });

      /**
       * The group card names the sport each section was ranked under, and it comes
       * off the row rather than being looked up in a section list the generator
       * used to be handed.
       */
      it('names each section’s sport on the group card', () => {
        const second: StalePrOpportunity = {
          ...ROW,
          sectionId: 's2',
          sectionName: 'River Path',
          fitnessMetric: 'pace',
          unit: '/km',
          currentValue: 300,
          previousValue: 330,
          sportType: 'Run',
        };

        const [group] = stalePrCards([ROW, second], t, NOW);

        expect(group.supportingData?.sections?.map((s) => s.sportType)).toEqual(['Ride', 'Run']);
      });
    });
  });

  /**
   * Scenario: effort dates are the athlete's wall clock stamped as UTC. The sheet ended its range
   * and its gap band at the true epoch now, offset by the zone from the stamps beside it, so an
   * effort made an hour ago east of Greenwich read as in the future and drew no gap.
   *
   * Expected behaviour: the gap band runs from the last effort to the wall-clock now, and the
   * summary names the record's stamped day.
   */

  describe('stale PR sheet dates', () => {
    it('runs the gap band from the last effort to the wall-clock now', () => {
      const nowMs = Date.UTC(2026, 2, 5, 12);
      const wallNow = localWallClockToEpochSeconds(new Date(nowMs));
      const lastEffort = wallNow - HOUR;
      const opportunity: StalePROpportunity = {
        sectionId: 's1',
        sectionName: 'Ridge',
        bestTimeSecs: 300,
        fitnessMetric: 'power',
        currentValue: 260,
        previousValue: 240,
        gainPercent: 8,
        unit: 'W',
        daysSinceLast: 0,
        traversalCount: 4,
        prDate: lastEffort - 7 * 86400,
        recentEfforts: [
          { value: 300, date: lastEffort - 7 * 86400 },
          { value: 310, date: lastEffort },
        ],
        fitnessHistory: [{ value: 240, date: lastEffort - 7 * 86400 }],
      };

      const insight = stalePROpportunityToInsight(
        opportunity,
        stalePrCandidate([opportunity]),
        t,
        nowMs,
        true
      );
      const section = insight.supportingData?.stalePrSections?.[0];

      expect(section?.gap).toEqual({ from: lastEffort, to: wallNow });
      expect(section?.range.to).toBe(wallNow);
    });
  });
});
