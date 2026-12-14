import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import {
  SectionStatsCards,
  type CalendarSummary,
} from '@/features/routes/components/section/SectionStatsCards';
import { ScatterLegend } from '@/features/routes/components/section/ScatterLegend';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Circle } from '@shopify/react-native-skia';
import { SectionScatterChart } from '@/features/routes/components/section/SectionScatterChart';
import { SelectedAttemptCard } from '@/features/routes/components/section/SelectedAttemptCard';
import type { PerformanceDataPoint } from '@/types';
import { colors, iconSize, darkColors, spacing } from '@/theme';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { View, StyleSheet, type ScrollViewInstance } from 'react-native';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { selectOnMap } from '@/shared/app/mapSelection';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

const best = (id: string, time: number) => ({
  count: 12,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const oneYear: CalendarSummary = {
  years: [
    { year: 2026, traversalCount: 12, activityCount: 12, forward: best('a', 390), months: [] },
  ],
  forwardPr: best('a', 390),
  sectionDistance: 2000,
};

const twoYears: CalendarSummary = {
  ...oneYear,
  years: [
    ...oneYear.years,
    { year: 2025, traversalCount: 5, activityCount: 5, forward: best('b', 400), months: [] },
  ],
};

function cards(calendar: CalendarSummary, rangeCount: number | undefined = 12) {
  return render(
    <SectionStatsCards
      calendarSummary={calendar}
      isDark={false}
      basis="time"
      rangeCount={rangeCount}
    />
  );
}

const bestSectionDirectionBest = (id: string, time: number) => ({
  count: 10,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const bestSectionRecordsSettled = (id: string, time: number) => ({
  count: 3,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const summary: CalendarSummary = {
  years: [
    {
      year: 2026,
      traversalCount: 4,
      activityCount: 4,
      forward: bestSectionRecordsSettled('quickest', 600),
      reverse: bestSectionRecordsSettled('quickest-back', 610),
      months: [
        {
          month: 6,
          traversalCount: 2,
          activityCount: 2,
          forward: bestSectionRecordsSettled('quickest', 600),
          reverse: bestSectionRecordsSettled('quickest-back', 610),
        },
      ],
    },
  ],
  forwardPr: bestSectionRecordsSettled('quickest', 600),
  reversePr: bestSectionRecordsSettled('quickest-back', 610),
  sectionDistance: 2000,
};

function trophies(tree: Awaited<ReturnType<typeof render>>) {
  return tree
    .UNSAFE_queryAllByType(MaterialCommunityIcons)
    .filter((icon) => icon.props.name === 'trophy');
}

function renderCalendar(recordsSettled: boolean) {
  const screen = render(
    <SectionStatsCards
      calendarSummary={summary}
      isDark={false}
      basis="speed"
      recordsSettled={recordsSettled}
    />
  );
  fireEvent.press(screen.getByLabelText('Year 2026'));
  return screen;
}

const POINTS = [
  {
    id: 'quickest',
    activityId: 'quickest',
    date: new Date(2026, 5, 2),
    speed: 6,
    sectionTime: 200,
    isBest: true,
    direction: 'same',
    x: 0,
  },
  {
    id: 'slower',
    activityId: 'slower',
    date: new Date(2026, 5, 3),
    speed: 5,
    sectionTime: 240,
    direction: 'same',
    x: 1,
  },
] as unknown as (PerformanceDataPoint & { x: number })[];

async function scatterCircles(recordsSettled: boolean) {
  const rendered: Record<string, unknown>[] = [];
  const circleComponent = Circle as unknown as {
    render: (props: Record<string, unknown>, ref: unknown) => React.ReactNode;
  };
  const originalRender = circleComponent.render;
  jest.spyOn(circleComponent, 'render').mockImplementation((props, ref) => {
    rendered.push(props);
    return originalRender(props, ref);
  });
  const tree = await render(
    <SectionScatterChart
      chartData={POINTS}
      activityType="Ride"
      isDark={false}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      forwardStats={null}
      reverseStats={null}
      trendCurves={{}}
      recordsSettled={recordsSettled}
    />
  );
  await layoutViews(tree, 400, 300);
  return rendered;
}

const bestSectionYearlyHistoryCard = (id: string, time: number) => ({
  count: 1,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const summarySectionYearlyHistoryCard: CalendarSummary = {
  years: [
    {
      year: 2026,
      traversalCount: 3,
      activityCount: 3,
      forward: bestSectionYearlyHistoryCard('meadow-loop', 640),
      months: [
        {
          month: 4,
          traversalCount: 1,
          activityCount: 1,
          forward: bestSectionYearlyHistoryCard('orchard-lap', 660),
        },
        {
          month: 6,
          traversalCount: 2,
          activityCount: 2,
          forward: bestSectionYearlyHistoryCard('meadow-loop', 640),
        },
      ],
    },
    {
      year: 2025,
      traversalCount: 1,
      activityCount: 1,
      forward: bestSectionYearlyHistoryCard('harbour-dash', 600),
      months: [
        {
          month: 9,
          traversalCount: 1,
          activityCount: 1,
          forward: bestSectionYearlyHistoryCard('harbour-dash', 600),
        },
      ],
    },
  ],
  forwardPr: bestSectionYearlyHistoryCard('harbour-dash', 600),
  sectionDistance: 2000,
};

function renderCard(isDark = false) {
  return render(
    <SectionStatsCards
      calendarSummary={summarySectionYearlyHistoryCard}
      isDark={isDark}
      basis="speed"
    />
  );
}

const bestSectionStatsCardScroll = (id: string, time: number) => ({
  count: 4,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const calendar: CalendarSummary = {
  years: [
    {
      year: 2026,
      traversalCount: 8,
      activityCount: 8,
      forward: bestSectionStatsCardScroll('ride-march', 550),
      months: [
        {
          month: 3,
          traversalCount: 4,
          activityCount: 4,
          forward: bestSectionStatsCardScroll('ride-march', 550),
        },
        {
          month: 9,
          traversalCount: 4,
          activityCount: 4,
          reverse: bestSectionStatsCardScroll('ride-sept', 340),
        },
      ],
    },
  ],
  sectionDistance: 2000,
};

const ROW_Y = 240;

const measureLayout = (View as unknown as { prototype: { measureLayout: jest.Mock } }).prototype
  .measureLayout;

const bestSectionStatsCards = (id: string, time: number) => ({
  count: 3,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const summarySectionStatsCards: CalendarSummary = {
  years: [
    {
      year: 2026,
      traversalCount: 4,
      activityCount: 4,
      forward: bestSectionStatsCards('pr', 600),
      months: [
        {
          month: 6,
          traversalCount: 2,
          activityCount: 2,
          forward: bestSectionStatsCards('pr', 600),
        },
      ],
    },
    {
      year: 2025,
      traversalCount: 2,
      activityCount: 2,
      forward: bestSectionStatsCards('older', 640),
      months: [
        {
          month: 6,
          traversalCount: 1,
          activityCount: 1,
          forward: bestSectionStatsCards('older', 640),
        },
      ],
    },
  ],
  forwardPr: bestSectionStatsCards('pr', 600),
  sectionDistance: 2000,
};

function renderCards() {
  const screen = render(
    <SectionStatsCards calendarSummary={summarySectionStatsCards} isDark={false} basis="speed" />
  );
  fireEvent.press(screen.getByLabelText('Year 2026'));
  return screen;
}

const bestSectionReferenceRow = (id: string, time: number) => ({
  count: 1,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const summarySectionReferenceRow: CalendarSummary = {
  years: [
    {
      year: 2026,
      traversalCount: 2,
      activityCount: 2,
      forward: bestSectionReferenceRow('ref', 600),
      months: [
        {
          month: 6,
          traversalCount: 1,
          activityCount: 1,
          forward: bestSectionReferenceRow('ref', 600),
        },
        {
          month: 5,
          traversalCount: 1,
          activityCount: 1,
          forward: bestSectionReferenceRow('other', 640),
        },
      ],
    },
  ],
  forwardPr: bestSectionReferenceRow('ref', 600),
  sectionDistance: 2000,
};

function renderCardsSectionReferenceRow() {
  const screen = render(
    <SectionStatsCards
      calendarSummary={summarySectionReferenceRow}
      isDark={false}
      basis="speed"
      referenceActivityId="ref"
    />
  );
  fireEvent.press(screen.getByLabelText('Year 2026'));
  return screen;
}

afterAll(settleVariants);

describe('SectionStatsCards', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
  });

  describe('SectionStatsCards', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
    });

    describe('sectionCardStatesOnce', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
      });

      /**
       * Scenario: a section ridden over one year, 12 traversals, best 6:30.
       *
       * Expected behaviour: the calendar's year row adds nothing the card's Peek already says
       * when that year holds every attempt the Peek counts, so no traversal count and no best repeat
       * there. A lone year counting other laps than the Peek, or two years, keep their own figures. The legend does not name the direction
       * the switch names, and no row says how many activities a year held.
       */

      describe('the calendar year rows', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        it('state no count and no best for the one year that is the whole range', async () => {
          const { toJSON, getByText } = await cards(oneYear);
          const out = JSON.stringify(toJSON());

          expect(getByText('2026')).toBeTruthy();
          expect(out).not.toContain('12 traversals');
          expect(out).not.toContain('6:30');
        });

        it("keep a lone year's count and best when the Peek counts other attempts", async () => {
          const { toJSON } = await cards(oneYear, 25);
          const out = JSON.stringify(toJSON());

          expect(out).toContain('12 traversals');
          expect(out).toContain('6:30');
        });

        it('keep each year its own count and best when there are several', async () => {
          const { toJSON } = await cards(twoYears);
          const out = JSON.stringify(toJSON());

          expect(out).toContain('12 traversals');
          expect(out).toContain('5 traversals');
          expect(out).toContain('6:30');
          expect(out).not.toMatch(/activit(y|ies)\b/);
        });
      });

      describe('the scatter legend', () => {
        it('leaves the direction to the switch', async () => {
          const { queryByTestId } = await render(
            <ScatterLegend isDark={false} direction="forward" showRecord showThisActivity />
          );

          expect(queryByTestId('scatter-legend-direction')).toBeNull();
        });
      });
    });

    describe('sectionDirectionBest', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
      });

      /**
       * Scenario: an out-and-back section whose forward climbs best 9:10 and whose reverse descents
       * best 5:40.
       *
       * Expected behaviour: the calendar year row shows each direction's own Best, never a single one.
       * Each value names its direction in words, so no reader has to tell the two apart by the colour
       * of a dot.
       */

      describe('direction Best', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        it('shows both directions on the calendar year row', async () => {
          const calendar: CalendarSummary = {
            years: [
              {
                year: 2026,
                traversalCount: 20,
                activityCount: 20,
                forward: bestSectionDirectionBest('up', 550),
                reverse: bestSectionDirectionBest('down', 340),
                months: [],
              },
              {
                year: 2025,
                traversalCount: 4,
                activityCount: 4,
                forward: bestSectionDirectionBest('up', 560),
                months: [],
              },
            ],
            forwardPr: bestSectionDirectionBest('up', 550),
            reversePr: bestSectionDirectionBest('down', 340),
            sectionDistance: 2000,
          };
          const { getByTestId } = await render(
            <SectionStatsCards calendarSummary={calendar} isDark={false} basis="speed" />
          );

          expect(getByTestId('year-best-forward-2026').props.children).toBe('9:10');
          expect(getByTestId('year-best-reverse-2026').props.children).toBe('5:40');
        });

        vaultIt(
          'names each direction in words on the calendar year row and month entries',
          async () => {
            const calendar: CalendarSummary = {
              years: [
                {
                  year: 2026,
                  traversalCount: 20,
                  activityCount: 20,
                  forward: bestSectionDirectionBest('up', 550),
                  reverse: bestSectionDirectionBest('down', 340),
                  months: [
                    {
                      month: 4,
                      traversalCount: 2,
                      activityCount: 2,
                      forward: bestSectionDirectionBest('up', 550),
                      reverse: bestSectionDirectionBest('down', 340),
                    },
                  ],
                },
                {
                  year: 2025,
                  traversalCount: 4,
                  activityCount: 4,
                  forward: bestSectionDirectionBest('up', 560),
                  months: [],
                },
              ],
              forwardPr: bestSectionDirectionBest('up', 550),
              reversePr: bestSectionDirectionBest('down', 340),
              sectionDistance: 2000,
            };
            const { getAllByText, getByLabelText } = await render(
              <SectionStatsCards calendarSummary={calendar} isDark={false} basis="speed" />
            );
            fireEvent.press(getByLabelText('Year 2026'));

            expect(getAllByText(/Forward/).length).toBeGreaterThan(0);
            expect(getAllByText(/Reverse/).length).toBeGreaterThan(0);
            expect(getByLabelText(/Forward.*9:10.*up/)).toBeTruthy();
            expect(getByLabelText(/Reverse.*5:40.*down/)).toBeTruthy();
          }
        );
      });
    });

    describe('sectionRecordsSettled', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
      });

      /**
       * Scenario: some activities on a section are still missing the time stream a
       * lap time comes from, so a faster effort may not have been read yet. The
       * stats row already shows its best as a best and not as the record.
       *
       * Expected behaviour: every other record mark on the screen holds back too,
       * the calendar's overall-record trophies, the scatter's ring and the selected
       * attempt card's trophy, and all of them return once the streams are in.
       */

      describe('the calendar card while time streams are outstanding', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        it('draws no overall-record trophy on the year row or the month row', async () => {
          const tree = await renderCalendar(false);

          // A year's best is not the record, so it carries no trophy at all.
          const gold = trophies(tree).filter((icon) => icon.props.color === colors.achievement);
          expect(gold).toHaveLength(0);
          expect(tree.queryAllByText('PR')).toHaveLength(0);
          const yearTrophies = trophies(tree).filter((icon) => icon.props.size === iconSize.sm);
          expect(yearTrophies).toHaveLength(0);
        });

        vaultIt(
          'draws no trophy on the month row, where the year-best keeps its bold time',
          async () => {
            const tree = await renderCalendar(false);

            expect(trophies(tree)).toHaveLength(0);
          }
        );

        vaultIt('draws the overall-record trophies once the streams are in', async () => {
          const tree = await renderCalendar(true);

          expect(trophies(tree).filter((icon) => icon.props.size === iconSize.sm)).toHaveLength(2);
          expect(
            trophies(tree).filter((icon) => icon.props.color === colors.achievement)
          ).toHaveLength(4);
          expect(tree.getAllByText('PR')).toHaveLength(2);
        });
      });

      describe('the scatter while time streams are outstanding', () => {
        afterEach(() => jest.restoreAllMocks());

        it('draws no record ring on the best point', async () => {
          const circles = await scatterCircles(false);

          expect(circles.length).toBeGreaterThan(0);
          expect(circles.filter((circle) => circle.color === colors.achievement)).toHaveLength(0);
        });

        it('rings the best point once the streams are in', async () => {
          const circles = await scatterCircles(true);

          expect(circles.filter((circle) => circle.color === colors.achievement)).toHaveLength(1);
        });
      });

      describe('the selected-attempt card while time streams are outstanding', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        function renderCard(recordsSettled: boolean) {
          return render(
            <SelectedAttemptCard
              attempt={POINTS[0]!}
              isDark={false}
              activityType="Ride"
              basis="speed"
              progression={[]}
              recordsSettled={recordsSettled}
            />
          );
        }

        it('does not mark the best point as the record', async () => {
          const tree = await renderCard(false);

          expect(trophies(tree)).toHaveLength(0);
        });

        it('marks it once the streams are in', async () => {
          const tree = await renderCard(true);

          expect(trophies(tree)).toHaveLength(1);
        });
      });
    });

    describe('sectionYearlyHistoryCard', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
      });

      /**
       * Scenario: the yearly history card lists each year and its months. One year
       * holds the record, another only its own best.
       *
       * Expected behaviour: the trophy marks the record alone, in the one gold on
       * the year row and the month row alike; a year's best that is not the record
       * stays bold and draws no trophy. The card carries a header title, and each
       * month's count says what it counts.
       */

      describe('the yearly history card', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        it('lists every year closed until a year is opened', async () => {
          const tree = await renderCard();

          expect(tree.getByLabelText('Year 2026').props.accessibilityState.expanded).toBe(false);
          expect(tree.getByLabelText('Year 2025').props.accessibilityState.expanded).toBe(false);
          expect(tree.queryAllByTestId('calendar-month-time')).toHaveLength(0);
          expect(tree.queryByText('Apr')).toBeNull();
          expect(tree.queryByText('Sep')).toBeNull();

          fireEvent.press(tree.getByLabelText('Year 2026'));

          expect(tree.getByLabelText('Year 2026').props.accessibilityState.expanded).toBe(true);
          expect(tree.getByLabelText('Year 2025').props.accessibilityState.expanded).toBe(false);
          expect(tree.getByText('Apr')).toBeTruthy();
          expect(tree.queryByText('Sep')).toBeNull();
        });

        it('opens a year from its shared header, which keeps the year and the figures ahead of the chevron', async () => {
          const tree = await renderCard();

          fireEvent.press(tree.getByTestId('calendar-year-2026'));

          expect(tree.getByLabelText('Year 2026').props.accessibilityState.expanded).toBe(true);
          expect(tree.getByText('Apr')).toBeTruthy();
          expect(
            tree.getByTestId('calendar-year-2026').findByProps({ name: 'chevron-down' })
          ).toBeTruthy();
        });

        it('keeps a single year closed until it is opened', async () => {
          const tree = render(
            <SectionStatsCards
              calendarSummary={{
                ...summarySectionYearlyHistoryCard,
                years: [summarySectionYearlyHistoryCard.years[0]],
              }}
              isDark={false}
              basis="speed"
            />
          );

          expect(tree.getByLabelText('Year 2026').props.accessibilityState.expanded).toBe(false);
          expect(tree.queryAllByTestId('calendar-month-time')).toHaveLength(0);
        });

        it("draws no trophy for a month holding the year's best that is not the record", async () => {
          const tree = await renderCard();

          // 2026 is open and holds no record; the one trophy is 2025's year row.
          expect(trophies(tree).filter((icon) => icon.props.size === iconSize.xs)).toHaveLength(0);
          expect(trophies(tree)).toHaveLength(1);
        });

        it('draws the record trophy in the one gold on the year row and the month row', async () => {
          const tree = await renderCard();
          fireEvent.press(tree.getByLabelText('Year 2025'));

          const yearTrophy = trophies(tree).filter((icon) => icon.props.size === iconSize.sm);
          const monthTrophy = trophies(tree).filter((icon) => icon.props.size === iconSize.xs);
          expect(yearTrophy).toHaveLength(1);
          expect(monthTrophy).toHaveLength(1);
          expect(yearTrophy[0].props.color).toBe(colors.achievement);
          expect(monthTrophy[0].props.color).toBe(yearTrophy[0].props.color);
        });

        vaultIt('draws the record trophy in the dark gold on a dark screen', async () => {
          const tree = await renderCard(true);
          fireEvent.press(tree.getByLabelText('Year 2025'));

          const colours = trophies(tree).map((icon) => icon.props.color);
          expect(colours).toEqual([darkColors.achievement, darkColors.achievement]);
        });

        vaultIt('carries a header title', async () => {
          const tree = await renderCard();

          const title = tree.getByTestId('section-calendar-header-title');
          expect(title.props.accessibilityRole).toBe('header');
          expect(title.props.children).toBe('All efforts');
        });

        vaultIt("names what each month's count counts", async () => {
          const tree = await renderCard();
          fireEvent.press(tree.getByLabelText('Year 2026'));

          expect(tree.getByText('1 traversal')).toBeTruthy();
          expect(tree.getByText('2 traversals')).toBeTruthy();
        });
      });
    });
  });

  vaultDescribe('sectionStatsCardScroll', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
    });

    /**
     * Scenario: the athlete selects a section's effort on the map while the calendar card is open in
     * the sheet, and that effort is the best of a month the card's year holds collapsed.
     *
     * Expected behaviour: the card opens that year and scrolls to the month row the selection marks.
     * A press on a row of the card itself does not scroll, since that row is already on the screen.
     */

    // Every view shares one measureLayout mock, which answers with the row's place in the content.

    describe('the calendar card scrolls to the row a selection marks', () => {
      let hostKey: string;
      let scrollTo: jest.Mock;
      let scrollRef: React.RefObject<ScrollViewInstance | null>;
      let frameBefore: typeof global.requestAnimationFrame;

      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(() => {
        jest.useFakeTimers();
        measureLayout.mockImplementation(
          (_content: unknown, done: (x: number, y: number) => void) => done(0, ROW_Y)
        );
        // The card scrolls a frame after the row is measured. A frame is a pending timer, so one
        // run of the timers delivers it, and a frame the animation loop requests waits for the next.
        frameBefore = global.requestAnimationFrame;
        global.requestAnimationFrame = ((frame: FrameRequestCallback) =>
          setTimeout(() => frame(0), 0)) as unknown as typeof global.requestAnimationFrame;
        useMapSheetHosts.setState({ hosts: {} });
        hostKey = openHost('section', 'trail-harbour');
        scrollTo = jest.fn();
        const content = {};
        scrollRef = {
          current: { getInnerViewRef: () => content, scrollTo } as unknown as ScrollViewInstance,
        };
      });

      afterEach(() => {
        measureLayout.mockReset();
        global.requestAnimationFrame = frameBefore;
        jest.useRealTimers();
      });

      function renderCard() {
        return render(
          <MapSheetCardContext.Provider
            value={{ hostKey, index: 0, onTop: true, opens: () => false }}
          >
            <SectionStatsCards
              calendarSummary={calendar}
              isDark={false}
              basis="speed"
              scrollRef={scrollRef}
            />
          </MapSheetCardContext.Provider>
        );
      }

      it('opens the collapsed year and scrolls to the marked month row', () => {
        renderCard();

        act(() => selectOnMap(hostKey, 0, { kind: 'effort', id: 'ride-sept' }));
        act(() => jest.runOnlyPendingTimers());

        expect(scrollTo).toHaveBeenCalledTimes(1);
        expect(scrollTo).toHaveBeenCalledWith({ y: ROW_Y - spacing.sm, animated: false });
      });

      it('leaves the card where it is when the selection marks no entry of the calendar', () => {
        renderCard();

        act(() => selectOnMap(hostKey, 0, { kind: 'effort', id: 'ride-elsewhere' }));
        act(() => jest.runOnlyPendingTimers());

        expect(scrollTo).not.toHaveBeenCalled();
      });

      it('does not scroll for a press on a row of the card, which is already on the screen', () => {
        const screen = renderCard();
        fireEvent.press(screen.getByLabelText('Year 2026'));

        fireEvent.press(screen.getByLabelText(/Reverse.*ride-sept/));
        act(() => jest.runOnlyPendingTimers());

        expect(scrollTo).not.toHaveBeenCalled();
      });
    });
  });
});

vaultDescribe('SectionStatsCards', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
  });

  /**
   * Scenario: on the calendar card an overall personal best and a year's best
   * are the same trophy in two hues, and on a light surface the gold measures
   * 1.89:1. Hue alone is what told the two apart.
   *
   * Expected behaviour: the overall PR says so in text, so the row is findable
   * without reading a colour.
   */

  describe('the calendar card', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    it('names the overall personal best in text, not only in gold', async () => {
      const { getAllByText } = await renderCards();

      expect(getAllByText('PR').length).toBeGreaterThan(0);
    });
  });

  /**
   * Scenario: the calendar card marks the reference attempt on its month row.
   *
   * Expected behaviour: the row says so in text and the card draws no star button, because
   * the selected attempt's card is where a reference is set.
   */

  describe('the calendar card reference row', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    it('names the reference attempt in text on its row only', async () => {
      const { getAllByText } = await renderCardsSectionReferenceRow();

      expect(getAllByText('Reference')).toHaveLength(1);
    });

    it('draws no reference button, the selected attempt owns setting one', async () => {
      const { queryAllByTestId, queryByText } = await renderCardsSectionReferenceRow();

      expect(queryAllByTestId('calendar-reference-button')).toHaveLength(0);
      expect(queryByText('Use as reference')).toBeNull();
    });

    it('keeps each month time from shrinking below its own width', async () => {
      const { getAllByTestId } = await renderCardsSectionReferenceRow();

      const times = getAllByTestId('calendar-month-time');
      expect(times).toHaveLength(2);
      for (const time of times) {
        const style = StyleSheet.flatten(time.props.style);
        expect(style.flexShrink).toBe(0);
        expect(style.flexBasis ?? 'auto').toBe('auto');
      }
    });
  });
});
