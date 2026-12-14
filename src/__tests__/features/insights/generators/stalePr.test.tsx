import {
  stalePROpportunityToInsight,
  generateStalePRInsights,
} from '@/features/insights/generators/stalePr';
import type { StalePROpportunity } from '@/features/insights/generators/stalePr';
import type { StalePrOpportunity } from 'veloqrs';
import { initialiseI18n, i18n, changeLanguage } from '@/i18n';
import type { TFunc } from '@/features/insights/types';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { navigateTo } from '@/shared/app/navigation';
import { StalePRContent } from '@/features/insights/components/content/StalePRContent';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import { InsightDetailSheet } from '@/features/insights/components/InsightDetailSheet';
import type { Insight } from '@/types';
import type { ReactTestRendererJSON } from 'react-test-renderer';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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

function staleRecord(): Insight {
  const [card] = generateStalePRInsights(
    [
      {
        sectionId: 'quarry',
        sectionName: 'Quarry Climb',
        bestTimeSecs: 372,
        daysSinceLast: 40,
        traversalCount: 6,
        fitnessMetric: 'power',
        currentValue: 252,
        previousValue: 238,
        gainPercent: 6,
        unit: 'W',
        sportType: 'Ride',
        bestActivityId: 'quarry-2',
        recentEfforts: [
          { value: 390, date: DAY, activityId: 'quarry-1' },
          { value: 372, date: DAY * 2, activityId: 'quarry-2' },
          { value: 380, date: DAY * 3, activityId: 'quarry-3' },
        ],
      } as StalePrOpportunity,
    ],
    t,
    0
  );
  return card;
}

function opportunityStalePrFormulaSheet(
  sectionId: string,
  over: Partial<Record<string, unknown>> = {}
): StalePrOpportunity {
  return {
    sectionId,
    sectionName: `Section ${sectionId}`,
    bestTimeSecs: 372,
    daysSinceLast: 40,
    traversalCount: 6,
    fitnessMetric: 'power',
    currentValue: 252,
    previousValue: 238,
    gainPercent: 6,
    unit: 'W',
    sportType: 'Ride',
    ...over,
  } as unknown as StalePrOpportunity;
}

const RUN = {
  fitnessMetric: 'pace',
  currentValue: 4.1,
  previousValue: 3.9,
  unit: '/km',
  sportType: 'Run',
};

function cardText(insight: Insight): string[] {
  const data = insight.supportingData;
  return [
    insight.title,
    insight.subtitle ?? '',
    insight.body ?? '',
    ...(data?.dataPoints ?? []).map((dp) => `${dp.label} ${dp.value}`),
    data?.formula ?? '',
  ];
}

function textOf(node: ReactTestRendererJSON | ReactTestRendererJSON[] | string | null): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  return (node.children ?? []).flatMap((child) => textOf(child as ReactTestRendererJSON | string));
}

async function sheetText(insight: Insight): Promise<string[]> {
  const { toJSON } = await render(<StalePRContent insight={insight} />);
  return textOf(toJSON() as ReactTestRendererJSON | null);
}

const BARE_FTP = /(^|[^e])FTP/;

afterAll(settleVariants);

describe('stalePr', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useSectionDetail', 0);
    useVariant('@/features/routes', 0);
  });

  // Mock translation function - returns key with interpolated params

  // Engine wall-clock stamps (local time read as UTC), so the record day reads the same in every zone.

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

      vaultIt('produces a valid Insight object', () => {
        const insight = stalePROpportunityToInsight(opportunity, mockT, 1700000000000);

        expect(insight.id).toBe('stale_pr-s1');
        expect(insight.category).toBe('stale_pr');
        expect(insight.priority).toBe(2);
        expect(insight.icon).toBe('lightning-bolt');
        expect(insight.iconTone).toBe('opportunity');
        expect(insight.navigationTarget).toBe('/section/s1');
        expect(insight.isNew).toBe(false);
        expect(insight.timestamp).toBe(1700000000000);
      });

      vaultIt('includes section name in title', () => {
        const insight = stalePROpportunityToInsight(opportunity, mockT);
        expect(insight.title).toContain('Hill Climb');
      });

      it('includes fitness values in subtitle', () => {
        const insight = stalePROpportunityToInsight(opportunity, mockT);
        expect(insight.subtitle).toContain('200');
        expect(insight.subtitle).toContain('220');
      });

      it('includes supporting data with FTP comparison', () => {
        const insight = stalePROpportunityToInsight(opportunity, mockT);
        expect(insight.supportingData!.dataPoints).toHaveLength(4);
        expect(insight.supportingData!.formula).toContain('220');
        expect(insight.supportingData!.formula).toContain('200');
        expect(insight.supportingData!.formula).toContain('+10%');
      });

      vaultIt('includes methodology, and only the description the sheet draws', () => {
        const insight = stalePROpportunityToInsight(opportunity, mockT);
        expect(Object.keys(insight.methodology!)).toEqual(['description']);
        expect(insight.methodology!.description).toContain('insights.stalePr.methodology');
      });

      vaultIt(
        'names Veloq for the eFTP in its methodology when the library has no intervals.icu rows',
        () => {
          const insight = stalePROpportunityToInsight(opportunity, mockT, undefined, true, false);
          expect(insight.methodology!.description).toMatch(
            /^insights\.stalePr\.methodologyVeloq\b/
          );
        }
      );

      vaultIt(
        'keeps the intervals.icu methodology when the library holds intervals.icu rows',
        () => {
          const insight = stalePROpportunityToInsight(opportunity, mockT, undefined, true, true);
          expect(insight.methodology!.description).toMatch(
            /^insights\.stalePr\.methodology(?!Veloq)/
          );
        }
      );

      it('keeps the record in the sheet summary, and leaves the current value out of it', () => {
        const insight = stalePROpportunityToInsight(opportunity, mockT);
        const summary = insight.supportingData!.stalePrSections![0]!.summary;
        expect(summary).toContain('200 W');
        expect(summary).not.toContain('220');
        expect(insight.body).toBeUndefined();
      });

      vaultIt('uses Date.now() when no timestamp provided', () => {
        const before = Date.now();
        const insight = stalePROpportunityToInsight(opportunity, mockT);
        const after = Date.now();
        expect(insight.timestamp).toBeGreaterThanOrEqual(before);
        expect(insight.timestamp).toBeLessThanOrEqual(after);
      });

      it('dates the card by the traversal, not by when it was built', () => {
        const now = Date.UTC(2026, 7, 22, 9, 0, 0);
        const insight = stalePROpportunityToInsight(opportunity, mockT, now);

        // The recency gate reads sourceTimestamp. Stamping it with `now` would
        // report every card as zero days old and fail the minimum-age check.
        const ageDays = (now - insight.meta!.sourceTimestamp!) / 86_400_000;
        expect(ageDays).toBeCloseTo(opportunity.daysSinceLast, 6);
        expect(insight.meta!.repetitionCount).toBe(opportunity.traversalCount);
      });

      vaultIt('formats pace-based opportunity correctly', () => {
        const paceOpportunity: StalePROpportunity = {
          sectionId: 'r1',
          sectionName: 'Park Loop',
          bestTimeSecs: 420,
          daysSinceLast: 45,
          traversalCount: 4,
          fitnessMetric: 'pace',
          currentValue: 3.3,
          previousValue: 3.0,
          gainPercent: 10,
          unit: '/km',
        };
        const insight = stalePROpportunityToInsight(paceOpportunity, mockT);
        const summary = insight.supportingData!.stalePrSections![0]!.summary;
        expect(summary).toContain('insights.stalePr.metricRunningCriticalSpeed');
        expect(summary).not.toContain('metricCyclingEftp');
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
          const [insight] = generateStalePRInsights([opportunity({})], t, 0);
          expect(insight.supportingData?.formula).toContain('(3.57 m/s - 3.40 m/s) / 3.40 m/s');
        });

        it('labels each swim speed in metres a second', () => {
          const [insight] = generateStalePRInsights(
            [opportunity({ unit: '/100m', sportType: 'Swim' })],
            t,
            0
          );
          expect(insight.supportingData?.formula).toContain('(3.57 m/s - 3.40 m/s) / 3.40 m/s');
        });

        it('labels each power in watts', () => {
          const [insight] = generateStalePRInsights(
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
          const [group] = generateStalePRInsights(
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
          const [group] = generateStalePRInsights([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);

          expect(group.subtitle).toBe('Cycling eFTP now 262 W');
          expect(group.subtitle).not.toContain('230');
          expect(group.subtitle).not.toContain('245');
        });

        it("carries each section's own record day, fitness then and record power to its sheet", () => {
          const [group] = generateStalePRInsights([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);
          const [march, june] = group.supportingData?.stalePrSections ?? [];

          expect(march.summary).toContain('230 W');
          expect(march.summary).toContain('1 Mar 2026');
          expect(march.effort).toBe('PR power 200 W, 87% of eFTP that day');
          expect(june.summary).toContain('245 W');
          expect(june.summary).toContain('1 Jun 2026');
          expect(june.effort).toBe('PR power 240 W, 98% of eFTP that day');
        });

        it("shows the second section's numbers and efforts once its chip is picked", async () => {
          const [group] = generateStalePRInsights([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);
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
          const [group] = generateStalePRInsights([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);
          await render(<StalePRContent insight={group} />);
          fireEvent.press(screen.getByTestId('stale-pr-chip-b'));

          fireEvent.press(screen.getByTestId('stale-pr-open-section'));
          expect(navigateTo).toHaveBeenLastCalledWith('/section/b?activityId=b-pr&origin=insights');
          fireEvent.press(screen.getByTestId('stale-pr-open-activity'));
          expect(navigateTo).toHaveBeenLastCalledWith('/activity/b-pr');
        });

        vaultIt(
          'draws the selected section on a still basemap that opens it on its record',
          async () => {
            mockSection = { id: 'any' };
            const [group] = generateStalePRInsights([MARCH_CLIMB, JUNE_CLIMB], t, NOW_MS);
            await render(<StalePRContent insight={group} />);
            fireEvent.press(screen.getByTestId('stale-pr-chip-b'));

            const maps = screen.getAllByTestId('section-map-view');
            expect(maps).toHaveLength(1);
            expect(maps[0].props.section.id).toBe('b');
            expect(maps[0].props.interactive).toBe(false);
            maps[0].props.onPress();
            expect(navigateTo).toHaveBeenLastCalledWith(
              '/section/b?activityId=b-pr&origin=insights'
            );
          }
        );

        vaultIt(
          'leaves out the record effort when the engine has none, rather than a dash',
          async () => {
            const {
              prPower: _power,
              prSharePercent: _share,
              bestActivityId: _activity,
              ...bare
            } = climb('c', MARCH, 230, [300, 312]);
            const [single] = generateStalePRInsights([bare], t, NOW_MS);
            await render(<StalePRContent insight={single} />);

            expect(screen.queryByText(/PR power/)).toBeNull();
            expect(screen.queryByTestId('stale-pr-open-activity')).toBeNull();
            expect(screen.queryByTestId('stale-pr-chip-c')).toBeNull();
          }
        );
      });
    });

    vaultDescribe('stalePrSingleCardCarriesItsSection', () => {
      // Scenario: the engine returns one stale opportunity, a run section. The sheet
      // draws its map, its sport and its section row from `supportingData.sections`,
      // which only the group card filled, so one opportunity opened on no map, no
      // row and a sentence pointing at a section below that was not there.
      //
      // Expected behaviour: one opportunity carries the same section entry a group
      // carries for each of its members.

      const t = (key: string) => key;

      function opportunity(sectionId: string, sectionName: string): StalePrOpportunity {
        return {
          sectionId,
          sectionName,
          bestTimeSecs: 1260,
          daysSinceLast: 45,
          traversalCount: 8,
          fitnessMetric: 'pace',
          currentValue: 4.1,
          previousValue: 3.9,
          gainPercent: 5,
          unit: '/km',
          sportType: 'Run',
        } as unknown as StalePrOpportunity;
      }

      describe('the stale PR card section', () => {
        it('is carried by a card with one opportunity', () => {
          const [insight] = generateStalePRInsights([opportunity('river', 'River Loop')], t, 0);

          expect(insight.supportingData?.sections).toEqual([
            { sectionId: 'river', sectionName: 'River Loop', bestTime: 1260, sportType: 'Run' },
          ]);
        });

        it('is the same entry the group card carries for that section', () => {
          const [single] = generateStalePRInsights([opportunity('river', 'River Loop')], t, 0);
          const [group] = generateStalePRInsights(
            [opportunity('river', 'River Loop'), opportunity('hill', 'Hill')],
            t,
            0
          );

          expect(group.supportingData?.sections?.[0]).toEqual(single.supportingData?.sections?.[0]);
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

    describe('generateStalePRInsights', () => {
      vaultIt('renders what the bundle carries', () => {
        const insights = generateStalePRInsights([ROW], t, NOW);

        expect(insights).toHaveLength(1);
        expect(insights[0].id).toBe('stale_pr-s1:Ride');
      });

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

        const [card] = generateStalePRInsights([row], t, NOW);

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

        const [card] = generateStalePRInsights([row], t, NOW);

        expect(card.supportingData?.history).toBeUndefined();
      });

      vaultIt(
        'renders nothing when the bundle carries none, rather than deciding for itself',
        () => {
          expect(generateStalePRInsights([], t, NOW)).toEqual([]);
        }
      );

      /** An engine that could not answer leaves the field off the record. */
      it('renders nothing when the bundle has no opportunities at all', () => {
        expect(generateStalePRInsights(undefined, t, NOW)).toEqual([]);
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

        const [group] = generateStalePRInsights([ROW, second], t, NOW);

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

      const insight = stalePROpportunityToInsight(opportunity, t, nowMs, true);
      const section = insight.supportingData?.stalePrSections?.[0];

      expect(section?.gap).toEqual({ from: lastEffort, to: wallNow });
      expect(section?.range.to).toBe(wallNow);
    });
  });

  /**
   * Scenario: a stale record whose eFTP was 238 W on the PR's day and is 252 W
   * now. The sheet's hero leads with 252 W, and the header, the summary and the
   * body beneath it each restated that figure.
   *
   * Expected behaviour: the sheet prints the current value once, in its hero,
   * above the methodology fold. The header carries the title only, and the
   * summary states the record without the current value. The card keeps its own
   * subtitle.
   */

  vaultDescribe('the stale PR sheet', () => {
    beforeAll(() => initialiseI18n('en-GB'));

    it('prints the current value once, in the hero, above the methodology fold', async () => {
      const insight = staleRecord();
      await render(<InsightDetailSheet insight={insight} onClose={() => undefined} />);

      expect(screen.getByTestId('insight-hero')).toBeTruthy();
      expect(screen.getAllByText(/252/)).toHaveLength(1);
    });

    it('draws the header with the title only', async () => {
      const insight = staleRecord();
      await render(<InsightDetailSheet insight={insight} onClose={() => undefined} />);

      expect(screen.getByText(insight.title)).toBeTruthy();
      expect(screen.queryByText(insight.subtitle as string)).toBeNull();
    });

    it('keeps the record and its gain in the summary without the current value', async () => {
      const insight = staleRecord();
      const summary = insight.supportingData?.stalePrSections?.[0]?.summary ?? '';

      expect(summary).toContain('238 W');
      expect(summary).toContain('+6%');
      expect(summary).not.toContain('252');
    });
  });
});

vaultDescribe('stalePrFormulaSheet', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useSectionDetail', 1);
    useVariant('@/features/routes', 1);
  });

  /**
   * Scenario: an athlete's FTP setting has been 250 W all year, their eFTP was
   * 238 W on the record's day and is 252 W now. The stale PR card called both
   * "Cycling FTP", and the runner's card called a 42-day critical speed
   * "Running threshold pace". The group subtitle and the sheet's headings were
   * English literals, so German read 'FTP: 238W → 252W'.
   *
   * Expected behaviour: the card and its sheet name the number that moved, eFTP
   * or critical speed, in every string they draw, and in the athlete's language.
   */

  /** The app's own `t`, in whatever language the test switched to. */

  /** FTP that is not the e of eFTP: the setting, which none of these values is. */

  describe('the stale PR card names eFTP and critical speed', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    afterEach(async () => {
      await changeLanguage('en-AU');
    });

    it.each(['en-AU', 'de-DE', 'fr', 'ja'] as const)(
      'names eFTP and never the setting on a single power card in %s',
      async (locale) => {
        await changeLanguage(locale);
        const [insight] = generateStalePRInsights([opportunityStalePrFormulaSheet('a')], t, 0);
        const text = [...cardText(insight), ...(await sheetText(insight))];

        expect(text.join(' ')).toContain('eFTP');
        expect(text.filter((line) => BARE_FTP.test(line))).toEqual([]);
      }
    );

    it.each(['en-AU', 'de-DE', 'fr', 'ja'] as const)(
      'names eFTP and never the setting on a group power card in %s',
      async (locale) => {
        await changeLanguage(locale);
        const [group] = generateStalePRInsights(
          [opportunityStalePrFormulaSheet('a'), opportunityStalePrFormulaSheet('b')],
          t,
          0
        );
        const text = [...cardText(group), ...(await sheetText(group))];

        expect(group.subtitle).toContain('eFTP');
        expect(text.filter((line) => BARE_FTP.test(line))).toEqual([]);
      }
    );

    it('names critical speed, not a threshold, on a run card', async () => {
      const [insight] = generateStalePRInsights([opportunityStalePrFormulaSheet('r', RUN)], t, 0);
      const text = [...cardText(insight), ...(await sheetText(insight))].join(' ');

      expect(insight.supportingData?.formula).toContain('critical speed');
      expect(text).toContain('Running critical speed');
      expect(text.toLowerCase()).not.toContain('threshold');
    });

    it('names critical speed in a run group subtitle', async () => {
      const [group] = generateStalePRInsights(
        [opportunityStalePrFormulaSheet('r', RUN), opportunityStalePrFormulaSheet('s', RUN)],
        t,
        0
      );

      expect(group.subtitle).toContain('Running critical speed');
      // The sheet states the selected section's own record day in the metric's name.
      expect((await sheetText(group)).join(' ')).toContain('at Running critical speed');
    });

    it('draws the sheet in German, not in English', async () => {
      const [single] = generateStalePRInsights([opportunityStalePrFormulaSheet('a')], t, 0);
      const [group] = generateStalePRInsights(
        [opportunityStalePrFormulaSheet('a'), opportunityStalePrFormulaSheet('b', RUN)],
        t,
        0
      );
      const english = new Set([
        ...(await sheetText(single)),
        ...(await sheetText(group)),
        group.subtitle,
      ]);

      await changeLanguage('de-DE');
      const [deSingle] = generateStalePRInsights([opportunityStalePrFormulaSheet('a')], t, 0);
      const [deGroup] = generateStalePRInsights(
        [opportunityStalePrFormulaSheet('a'), opportunityStalePrFormulaSheet('b', RUN)],
        t,
        0
      );
      const german = [
        ...(await sheetText(deSingle)),
        ...(await sheetText(deGroup)),
        deGroup.subtitle ?? '',
      ];

      // The section names and the numbers are the same in both languages.
      const prose = german.filter((line) => /[a-z]{4,}/i.test(line) && !/^Section /.test(line));
      expect(prose.filter((line) => english.has(line))).toEqual([]);
    });
  });
});
