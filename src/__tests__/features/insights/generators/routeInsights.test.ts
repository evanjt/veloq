/**
 * Scenario: the engine's insights read carries a row for every route bucket
 * that holds a recent record or a trend, with the counts of each. The panel
 * shows them as one `route` card, a single card for one row and a group card
 * for two or more, and counts nothing itself.
 *
 * Expected behaviour: the card states the engine's counts, lists every row with
 * a route page to open, keeps a route ridden and run as two rows, and ranks
 * under the existing caps.
 */

import { generateRouteInsights } from '@/features/insights/generators/routeInsights';
import { historyRange } from '@/features/insights/lib/sparkline';
import { formatDuration, formatMonthYear } from '@/shared/format/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import type { FfiRouteInsight } from 'veloqrs';

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

const NOW = Date.now();

function row(overrides: Partial<FfiRouteInsight>): FfiRouteInsight {
  return {
    routeId: 'r1',
    routeName: 'Lakeside loop',
    sportType: 'Run',
    isReverse: false,
    isRecentRecord: false,
    trend: 0,
    bestTime: 1500,
    daysSinceLast: 3,
    attemptCount: 8,
    recentEfforts: [],
    ...overrides,
  };
}

const THREE_ROUTES = [
  row({ routeId: 'r1', routeName: 'Lakeside loop', isRecentRecord: true, daysSinceLast: 2 }),
  row({ routeId: 'r2', routeName: 'Orchard lane', trend: 1, daysSinceLast: 5, attemptCount: 12 }),
  row({ routeId: 'r3', routeName: 'Mill road', trend: 1, daysSinceLast: 9, attemptCount: 7 }),
];

const NO_RECORD_ROUTES = THREE_ROUTES.map((r) => ({ ...r, isRecentRecord: false }));

const COUNTS = { records: 1, faster: 2, slower: 0 };

describe('generateRouteInsights', () => {
  it('states the best time on a single record card too short a history to draw', () => {
    const day = 86_400;
    const start = NOW / 1000 - 30 * day;
    const [card] = generateRouteInsights(
      [
        row({
          isRecentRecord: true,
          bestTime: 1505.4,
          attemptCount: 3,
          recentEfforts: [
            { value: 1560, date: start, activityId: 'a1' },
            { value: 1530, date: start + 10 * day, activityId: 'a2' },
            { value: 1505.4, date: start + 20 * day, activityId: 'a3' },
          ],
        }),
      ],
      { records: 1, faster: 0, slower: 0 },
      NOW,
      t
    );

    expect(card.supportingData?.history).toBeUndefined();
    expect(card.supportingData?.hero).toEqual({
      label: 'insights.data.bestTime',
      value: formatDuration(1505.4),
      context: 'good',
    });
    expect(card.supportingData?.change).toBeUndefined();
  });

  it('gives no card for no rows', () => {
    expect(generateRouteInsights([], { records: 0, faster: 0, slower: 0 }, NOW, t)).toEqual([]);
    expect(generateRouteInsights(undefined, undefined, NOW, t)).toEqual([]);
  });

  it('names the route and its sport on a single row and opens that route', () => {
    const [card, ...rest] = generateRouteInsights(
      [THREE_ROUTES[0]],
      { records: 1, faster: 0, slower: 0 },
      NOW,
      t
    );

    expect(rest).toEqual([]);
    expect(card.category).toBe('route');
    expect(card.id).toBe('route-r1-Run-forward');
    expect(card.title).toContain('Lakeside loop');
    expect(card.title).toContain('Run');
    expect(card.title).toContain('insights.route.recordTitle');
    expect(card.navigationTarget).toBe('/route/r1');
  });

  it("draws a single route's times fastest at the top, as the section timelines do", () => {
    const efforts = [3000, 2990, 2980, 2960, 2940, 2900].map((value, i) => ({
      date: 1_772_323_200 + i * 86_400,
      value,
    }));
    const [card] = generateRouteInsights(
      [row({ trend: 1, recentEfforts: efforts })],
      { records: 0, faster: 1, slower: 0 },
      NOW,
      t
    );

    const history = card.supportingData?.history;
    expect(history?.kind).toBe('timeline');
    if (history?.kind !== 'timeline') return;
    const values = history.series[0].points.map((p) => p.value);
    expect(historyRange(history.kind, values)).toEqual({ top: 2900, bottom: 3000 });
    const format = history.series[0].format;
    expect([2900, 3000].map((value) => format?.(value))).toEqual(['48:20', '50:00']);
  });

  it("names the month a single trend row's comparison goes back to in its method", () => {
    const lastDecember = Date.UTC(2025, 11, 14) / 1000;
    const month = formatMonthYear(wallClockSecondsToLocalDate(lastDecember));
    const [trend] = generateRouteInsights(
      [row({ trend: 1, trendSeconds: -100, trendSince: lastDecember })],
      { records: 0, faster: 1, slower: 0 },
      NOW,
      t
    );
    const [record] = generateRouteInsights(
      [row({ isRecentRecord: true, trend: 1, trendSeconds: -100, trendSince: lastDecember })],
      { records: 1, faster: 0, slower: 0 },
      NOW,
      t
    );

    expect(trend.methodology?.description).toContain('insights.methodology.route');
    expect(trend.methodology?.description).toContain('insights.methodology.routeSince');
    expect(trend.methodology?.description).toContain(`"month":"${month}"`);
    expect(record.methodology?.description).not.toContain('routeSince');
  });

  it("states a single trend row's change in seconds in its figure and its sentence", () => {
    const [faster] = generateRouteInsights(
      [row({ trend: 1, trendSeconds: -100, bestTime: 2920 })],
      { records: 0, faster: 1, slower: 0 },
      NOW,
      t
    );
    const [slower] = generateRouteInsights(
      [row({ trend: -1, trendSeconds: 42 })],
      { records: 0, faster: 0, slower: 1 },
      NOW,
      t
    );

    expect(faster.supportingData?.change?.value).toBe('-1:40');
    expect(faster.supportingData?.trend).toEqual({ direction: 'down', verdict: 'improved' });
    expect(faster.line).toContain('insights.line.routeFasterBy');
    expect(faster.line).toContain('"change":"1:40"');
    expect(faster.line).toContain(`"time":"${formatDuration(2920)}"`);
    expect(slower.supportingData?.change?.value).toBe('+42 s');
    expect(slower.supportingData?.trend).toEqual({ direction: 'up', verdict: 'declined' });
    expect(slower.line).toContain('insights.line.routeSlowerBy');
    expect(slower.line).toContain('"change":"42 s"');
  });

  it('carries three routes as one group card stating the engine counts', () => {
    const cards = generateRouteInsights(THREE_ROUTES, COUNTS, NOW, t);

    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card.id).toBe('route-group');
    expect(card.category).toBe('route');
    expect(card.title).toContain('insights.route.recordCount {"count":1}');
    expect(card.title).toContain('insights.route.fasterCount {"count":2}');
    expect(card.title).not.toContain('slowerCount');
    expect(card.supportingData?.routes?.map((r) => r.routeId)).toEqual(['r1', 'r2', 'r3']);
    expect(
      card.supportingData?.routes?.every((r) => r.navigationTarget.startsWith('/route/'))
    ).toBe(true);
    expect(card.supportingData?.routes?.map((r) => r.navigationTarget)).toEqual([
      '/route/r1',
      '/route/r2',
      '/route/r3',
    ]);
  });

  it('takes the counts from the engine and does not recount the rows', () => {
    const [card] = generateRouteInsights(
      THREE_ROUTES,
      { records: 4, faster: 5, slower: 6 },
      NOW,
      t
    );

    expect(card.title).toContain('{"count":4}');
    expect(card.title).toContain('{"count":5}');
    expect(card.title).toContain('{"count":6}');
  });

  it('draws a tie between faster and slower routes as neutral', () => {
    const [card] = generateRouteInsights(
      NO_RECORD_ROUTES,
      { records: 0, faster: 1, slower: 1 },
      NOW,
      t
    );

    expect(card.icon).toBe('minus');
    expect(card.iconTone).toBe('neutral');
  });

  it('draws more slower routes than faster as negative and the reverse as positive', () => {
    const [worse] = generateRouteInsights(
      NO_RECORD_ROUTES,
      { records: 0, faster: 1, slower: 2 },
      NOW,
      t
    );
    const [better] = generateRouteInsights(
      NO_RECORD_ROUTES,
      { records: 0, faster: 2, slower: 1 },
      NOW,
      t
    );

    expect([worse.icon, worse.iconTone]).toEqual(['trending-down', 'negative']);
    expect([better.icon, better.iconTone]).toEqual(['trending-up', 'positive']);
  });

  it('lists a route ridden and run as two rows, each under its own sport', () => {
    const rows = [
      row({ routeId: 'r9', routeName: 'Harbour path', sportType: 'Ride', trend: 1 }),
      row({ routeId: 'r9', routeName: 'Harbour path', sportType: 'Run', trend: -1 }),
    ];
    const [card] = generateRouteInsights(rows, { records: 0, faster: 1, slower: 1 }, NOW, t);

    const listed = card.supportingData?.routes ?? [];
    expect(listed.map((r) => r.sportType)).toEqual(['Ride', 'Run']);
    expect(listed.map((r) => r.trend)).toEqual([1, -1]);
    expect(new Set(listed.map((r) => r.rowKey)).size).toBe(2);
  });
});
