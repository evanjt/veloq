import {
  groupedNumber,
  plainNumber,
  setNumberLocale,
  signedDuration,
  dayText,
  dayTextOf,
  monthText,
  localDateTime,
  km,
  longKm,
  axisDuration,
  megabytes,
  setUnitSystem,
  climb,
  temperature,
  weight,
  weightValue,
  weightUnit,
  kilogramsOfWeight,
} from '../../../web/connect/format';
import { comparisonFigures } from '../../../web/connect/pages/FitnessPane';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { FeedPage, feedCell } from '../../../web/connect/pages/Feed';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { card, newestFirst } from '../__shared__/connectDemoBase';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, options?: Record<string, unknown>) =>
            options ? `${key}:${Object.values(options).join('/')}` : key,
          i18n: { language: 'en-GB' },
        }),
      }),
    ],
    1
  )
);

jest.mock('../../../web/connect/map/MapPane', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../web/connect/map/MapPane',
    [() => jest.requireActual('../../../web/connect/map/MapPane'), () => ({ MapPane: () => null })],
    1
  )
);

const AUG_16 = Date.UTC(2026, 7, 16) / 1000;

const results = demoResults() as unknown as Record<string, unknown>;

const ROWS = newestFirst.slice(0, 12);

const MATCHED = 40;

const FILTER_TOTALS = {
  count: MATCHED,
  distance: { sum: 52_000, rows: MATCHED },
  movingTime: { sum: 90_000, rows: MATCHED },
  elapsedTime: { sum: 95_000, rows: MATCHED },
  climb: { sum: 1_800, rows: 36 },
  load: { sum: 610, rows: MATCHED },
  calories: { sum: 0, rows: 0 },
};

const SELECTED_TOTALS = {
  count: 2,
  distance: { sum: 7_500, rows: 2 },
  movingTime: { sum: 2_400, rows: 2 },
  elapsedTime: { sum: 2_500, rows: 2 },
  climb: { sum: 0, rows: 0 },
  load: { sum: 80, rows: 1 },
  calories: { sum: 0, rows: 0 },
};

const handler = (method: string, params: object) => {
  if (method === 'feed.page') {
    return {
      cards: ROWS.map(card),
      previews: [],
      hasMore: true,
      matchedCount: MATCHED,
      familyCounts: [{ family: 'ride', count: 9 }],
    };
  }
  if (method === 'feed.totals') {
    const { ids } = params as { ids: string[] | null };
    return ids === null ? FILTER_TOTALS : SELECTED_TOTALS;
  }
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount() {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <FeedPage
          route={parse('#/activities')}
          session={{} as Session}
          snapshot={{ libraryChanges: 0 } as Snapshot}
        />
      )
    );
  });
  await settle();
  return { root, stand };
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

const hosts = (root: ReactTestInstance, test: (node: ReactTestInstance) => boolean) =>
  root.findAll((node) => typeof node.type === 'string' && test(node));

const kit = (root: ReactTestInstance, name: string) =>
  hosts(root, (node) => node.props['data-kit'] === name);

function totalUnder(root: ReactTestInstance, label: string): string {
  const head = hosts(root, (node) => node.type === 'tr' && node.parent?.type === 'thead')[0];
  const foot = hosts(root, (node) => node.type === 'tr' && node.parent?.type === 'tfoot')[0];
  expect(head === undefined || foot === undefined).toBe(false);
  const at = head!.children.findIndex((node) => textOf(node as ReactTestInstance).includes(label));
  expect(at).toBeGreaterThanOrEqual(0);
  return textOf(foot!.children[at] as ReactTestInstance);
}

function rowBoxes(root: ReactTestInstance) {
  return hosts(
    root,
    (node) =>
      node.type === 'input' &&
      node.props.type === 'checkbox' &&
      node.props['data-row-box'] !== undefined
  );
}

afterAll(settleVariants);

describe('connectFormat', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('../../../web/connect/map/MapPane', 0);
  });

  /**
   * Scenario: an axis tick or readout for a count, a load or a duration in hours
   * is written by one formatter in the page's number locale.
   *
   * Expected behaviour: a whole value carries no trailing zero decimal, a
   * fractional one keeps one decimal, and the decimal mark follows the locale.
   */

  describe('connectChartNumberFormat', () => {
    describe('plainNumber', () => {
      afterEach(() => setNumberLocale('en-GB'));

      it('drops the decimal of a whole value and keeps one for a fraction', () => {
        expect(plainNumber(150)).toBe('150');
        expect(plainNumber(0)).toBe('0');
        expect(plainNumber(12.34)).toBe('12.3');
        expect(plainNumber(-0.04)).toBe('0');
      });

      it('writes the decimal mark of the page locale', () => {
        setNumberLocale('de-CH');
        expect(plainNumber(2.5)).toBe('2.5');
        setNumberLocale('fr-FR');
        expect(plainNumber(2.5)).toBe('2,5');
      });
    });

    describe('signedDuration', () => {
      afterEach(() => setNumberLocale('en-GB'));

      it('writes seconds, minutes and hours of a gap with its sign', () => {
        expect(signedDuration(0)).toBe('0 s');
        expect(signedDuration(4.26)).toBe('+4.3 s');
        expect(signedDuration(-12)).toBe('−12 s');
        expect(signedDuration(75)).toBe('+1:15');
        expect(signedDuration(-600)).toBe('−10:00');
        expect(signedDuration(10_000)).toBe('+2 h 47 min');
      });

      it('carries a rounded second into the minute rather than writing 60', () => {
        expect(signedDuration(59.96)).toBe('+1:00');
        expect(signedDuration(3599.6)).toBe('+1 h 00 min');
      });

      it('writes the decimal mark of the page locale', () => {
        setNumberLocale('fr-FR');
        expect(signedDuration(2.5)).toBe('+2,5 s');
      });
    });

    describe('the fitness curve axis duration', () => {
      it('names the unit of every part: seconds, minutes and seconds, then hours and minutes', () => {
        expect(axisDuration(45)).toBe('45 s');
        expect(axisDuration(75)).toBe('1:15');
        expect(axisDuration(3600)).toBe('1 h 00 min');
        expect(axisDuration(4980)).toBe('1 h 23 min');
      });

      it('carries a rounded second into the next unit rather than writing 60', () => {
        expect(axisDuration(119.6)).toBe('2:00');
        expect(axisDuration(59.6)).toBe('1:00');
        expect(axisDuration(3599.6)).toBe('1 h 00 min');
      });
    });

    describe('the season comparison figures', () => {
      afterEach(() => setUnitSystem('metric'));
      const period = (totalDuration: number, totalDistance: number) =>
        ({ totalDuration, totalDistance, totalTss: 0 }) as never;
      const figures = () =>
        comparisonFigures(
          { currentStats: period(119.6, 12000), previousStats: period(0, 0) } as never,
          'vs',
          (key) => key
        );

      it('writes the time without a sixty-second minute', () => {
        expect(figures()[0]?.[1]).toBe('2:00');
      });

      it('writes the distance in the phone unit system', () => {
        expect(figures()[1]?.[1]).toBe('12.0 km');
        setUnitSystem('imperial');
        expect(figures()[1]?.[1]).toBe('7.5 mi');
      });
    });

    describe('the changes a comparison may draw', () => {
      const stats = (totalTss: number, loadlessCount = 0) =>
        ({ totalDuration: 3600, totalDistance: 10000, totalTss, loadlessCount }) as never;
      const comparison = (over: Record<string, unknown>) =>
        ({
          currentStats: stats(100),
          previousStats: stats(50),
          currentCoverage: 'loaded',
          previousCoverage: 'loaded',
          load: { glyph: '↑', percent: 100, change: 100 },
          ...over,
        }) as never;
      const drawn = (over: Record<string, unknown>) =>
        comparisonFigures(comparison(over), 'vs', (key) => key).map(([, , delta]) => delta);

      it('draws every change for a held period', () => {
        expect(drawn({}).every((delta) => delta !== undefined)).toBe(true);
      });

      it('draws no change for any figure while a period is not fully held', () => {
        expect(drawn({ previousCoverage: 'notFetched' })).toEqual([
          undefined,
          undefined,
          undefined,
        ]);
        expect(drawn({ currentCoverage: 'notFetched' })).toEqual([undefined, undefined, undefined]);
      });

      it('draws no load change where the engine judged the loads not comparable', () => {
        const [time, distance, load] = drawn({
          load: null,
          currentStats: stats(0, 3),
          previousStats: stats(240),
        });
        expect(time).toBeDefined();
        expect(distance).toBeDefined();
        expect(load).toBeUndefined();
      });

      it('still draws a rise after a week with no load and nothing unscored', () => {
        const [, , load] = drawn({ load: null, previousStats: stats(0) });
        expect(load?.change).toBe(100);
      });

      it('withholds a rise from a zero week whose activities have no load', () => {
        const [, , load] = drawn({ load: null, previousStats: stats(0, 2) });
        expect(load).toBeUndefined();
      });
    });

    describe('climb, temperature and body weight', () => {
      afterEach(() => setUnitSystem('metric'));

      it('writes metres, Celsius and kilograms for a metric athlete', () => {
        expect(climb(1366)).toBe('1,366 m');
        expect(temperature(20.4)).toBe('20 °C');
        expect(weight(80)).toBe('80 kg');
      });

      it('writes feet, Fahrenheit and pounds for an imperial athlete', () => {
        setUnitSystem('imperial');
        expect(climb(366)).toBe('1,201 ft');
        expect(temperature(20)).toBe('68 °F');
        expect(weight(80)).toBe('176.4 lb');
        expect(weightUnit()).toBe('lb');
        expect(weightValue(80)).toBeCloseTo(176.37, 2);
        expect(kilogramsOfWeight(176.37)).toBeCloseTo(80, 1);
      });

      it('leaves an absent figure absent', () => {
        expect(climb(null)).toBeNull();
        expect(temperature(undefined)).toBeNull();
        expect(weight(null)).toBeNull();
      });
    });

    describe('megabytes', () => {
      afterEach(() => setNumberLocale('en-GB'));

      it('writes one decimal in the page locale', () => {
        expect(megabytes(12_340_000)).toBe('12.3');
        setNumberLocale('de-DE');
        expect(megabytes(12_340_000)).toBe('12,3');
      });
    });

    describe('groupedNumber', () => {
      afterEach(() => setNumberLocale('en-GB'));

      it('writes a whole number with the locale’s grouping and rounds a fraction away', () => {
        expect(groupedNumber(14000)).toBe('14,000');
        expect(groupedNumber(999)).toBe('999');
        expect(groupedNumber(1234567.6)).toBe('1,234,568');
        expect(groupedNumber(0)).toBe('0');
        expect(groupedNumber(-0.2)).toBe('0');
        setNumberLocale('de-DE');
        expect(groupedNumber(14000)).toBe('14.000');
      });
    });
  });

  /**
   * Scenario: a day the connect page writes, in a table cell, an axis, a tooltip or a palette row,
   * comes from one formatter in the page's locale, so one page never mixes ISO days with words.
   *
   * Expected behaviour: a wall-clock second is written as its calendar day in the page locale with
   * no zone shift, a `YYYY-MM-DD` string gives the same text, and the locale chooses the words.
   */

  describe('connectDayFormat', () => {
    describe('dayText', () => {
      afterEach(() => setNumberLocale('en-GB'));

      it('writes the calendar day in the page locale, not as an ISO string', () => {
        const expected = new Intl.DateTimeFormat('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(AUG_16 * 1000));
        expect(dayText(AUG_16)).toBe(expected);
        expect(dayText(AUG_16)).toBe('16 Aug 2026');
      });

      it('keeps the day of a second near midnight, because the digits are a wall-clock reading', () => {
        expect(dayText(AUG_16 + 86_399)).toBe('16 Aug 2026');
        expect(dayText(AUG_16 + 86_400)).toBe('17 Aug 2026');
      });

      it('changes the words with the page locale', () => {
        setNumberLocale('de-DE');
        expect(dayText(AUG_16)).not.toBe('16 Aug 2026');
        expect(dayText(AUG_16)).toContain('2026');
      });
    });

    describe('monthText', () => {
      afterEach(() => setNumberLocale('en-GB'));

      it('labels the first second of a month with that month in a zone behind UTC', () => {
        const march = Date.UTC(2026, 2, 1) / 1000;
        expect(monthText(march)).toBe('Mar 2026');
        expect(monthText(march - 1)).toBe('Feb 2026');
      });
    });

    describe('dayTextOf', () => {
      afterEach(() => setNumberLocale('en-GB'));

      it('writes a day string in the locale', () => {
        expect(dayTextOf('2026-03-01')).toBe('1 Mar 2026');
      });

      it('writes a calendar day string as the same text as its second', () => {
        expect(dayTextOf('2026-08-16')).toBe(dayText(AUG_16));
        expect(dayTextOf('2026-08-16T06:00:00')).toBe(dayText(AUG_16));
      });

      it('writes the day in the page locale', () => {
        setNumberLocale('de-DE');
        expect(dayTextOf('2026-08-16')).toBe(dayText(AUG_16));
      });
    });

    describe('localDateTime', () => {
      afterEach(() => setNumberLocale('en-GB'));

      it('writes the day in words and a locale time of day after it', () => {
        const at = new Date(2026, 7, 16, 6, 5).getTime();
        expect(localDateTime(at)).toBe('16 Aug 2026 06:05');
      });
    });
  });
});

describe('the feed column of intensity', () => {
  /**
   * Scenario: a feed card carries intensity as the engine stores it, a percentage of threshold, so
   * 81.4 is 81 per cent.
   *
   * Expected behaviour: the column writes the whole percentage with its unit, as the phone prints
   * it, and not the bare number.
   */

  it('writes intensity as a whole percentage with its unit', () => {
    expect(feedCell({ ...card(newestFirst[0]), intensity: 81.4 }, 'intensity')).toBe('81%');
  });

  it("writes a swim's average as the engine's pace and a ride's as a speed", () => {
    const swim = {
      ...card(newestFirst[0]),
      sportType: 'Swim',
      averageSpeed: 0.8,
      averagePaceMetricText: '2:05',
      averagePaceImperialText: '1:54',
    };
    expect(feedCell(swim, 'speed')).toBe('2:05 /100 m');
    expect(feedCell({ ...swim, sportType: 'Ride', averagePaceMetricText: null }, 'speed')).toBe(
      '2.9 km/h'
    );
  });
});

describe('connectPageActivitiesTotals', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('../../../web/connect/map/MapPane', 0);
  });

  /**
   * Scenario: the activities table shows a foot row that totals what is listed, and when rows are
   * selected, totals what is selected.
   *
   * Expected behaviour: the foot reads the phone's totals for the filter in force, each figure
   * under its column, and a figure only some rows carry says how many of the rows it adds up. While
   * rows are selected the foot reads those rows; with every match selected it reads the match. A
   * changed selection asks the selection, and clearing it reads the filter again without a new ask.
   */

  beforeEach(() => {
    const location = { hash: '#/activities', assign: () => undefined };
    (globalThis as { location?: unknown }).location = location;
    (globalThis as { window?: unknown }).window = {
      innerWidth: 1440,
      location,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    (globalThis as { document?: unknown }).document = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  });

  afterEach(() => {
    delete (globalThis as { location?: unknown }).location;
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { document?: unknown }).document;
  });

  /** The foot cell that sits under the header cell whose label is `label`. */

  describe('the activities table foot', () => {
    it('reads the filter totals once, figure by figure under the columns', async () => {
      const { root, stand } = await mount();
      const asks = stand.callsOf('feed.totals');
      expect(asks.length).toBe(1);
      expect(asks[0]!.params).toMatchObject({ ids: null, needle: '' });
      expect(kit(root.root, 'table-foot').map(textOf)).toEqual([
        `connectPage.library.count:${MATCHED}`,
      ]);
      expect(totalUnder(root.root, 'connectPage.columns.distance')).toBe(km(52_000));
      expect(totalUnder(root.root, 'connectPage.columns.climb')).toContain('1,800 m');
      expect(totalUnder(root.root, 'connectPage.columns.climb')).toContain(
        'connectPage.table.carried:36/40'
      );
      expect(
        kit(root.root, 'table-total')
          .map(textOf)
          .filter((text) => text !== '').length
      ).toBe(4);
      root.unmount();
    });

    it('reads the selection while rows are selected, and the filter again when cleared', async () => {
      const { root, stand } = await mount();
      const [first, second] = rowBoxes(root.root);
      await act(async () => {
        first!.props.onChange({ target: first, nativeEvent: {} });
      });
      await act(async () => {
        second!.props.onChange({ target: second, nativeEvent: {} });
      });
      await settle();
      expect(kit(root.root, 'table-foot').map(textOf)).toEqual(['connectPage.table.selected:2']);
      expect(totalUnder(root.root, 'connectPage.columns.distance')).toBe(km(7_500));
      const selectedAsks = stand.callsOf('feed.totals').filter((call) => {
        const { ids } = call.params as { ids: string[] | null };
        return ids !== null;
      });
      expect(selectedAsks.at(-1)!.params).toMatchObject({ ids: [ROWS[0]!.id, ROWS[1]!.id] });

      const clear = hosts(root.root, (node) => node.type === 'button').find(
        (node) => textOf(node) === 'connectPage.table.clearSelection'
      );
      expect(clear === undefined).toBe(false);
      await act(async () => {
        clear!.props.onClick();
      });
      await settle();
      expect(kit(root.root, 'table-foot').map(textOf)).toEqual([
        `connectPage.library.count:${MATCHED}`,
      ]);
      expect(totalUnder(root.root, 'connectPage.columns.distance')).toBe(km(52_000));
      const filterAsks = stand.callsOf('feed.totals').filter((call) => {
        const { ids } = call.params as { ids: string[] | null };
        return ids === null;
      });
      expect(filterAsks.length).toBe(1);
      root.unmount();
    });

    it('reads the match, not the rows, once every match is selected', async () => {
      const { root, stand } = await mount();
      const [headerBox] = hosts(
        root.root,
        (node) =>
          node.type === 'input' &&
          node.props.type === 'checkbox' &&
          node.props['aria-label'] === 'connectPage.table.selectAll'
      );
      expect(headerBox === undefined).toBe(false);
      await act(async () => {
        headerBox!.props.onChange({ target: headerBox, nativeEvent: {} });
      });
      await settle();
      const widen = hosts(root.root, (node) => node.type === 'button').find(
        (node) => textOf(node) === `connectPage.table.selectMatching:${MATCHED}`
      );
      expect(widen === undefined).toBe(false);
      await act(async () => {
        widen!.props.onClick();
      });
      await settle();
      expect(kit(root.root, 'table-foot').map(textOf)).toEqual([
        `connectPage.library.count:${MATCHED}`,
      ]);
      expect(totalUnder(root.root, 'connectPage.columns.distance')).toBe(km(52_000));
      expect(
        stand.callsOf('feed.totals').some((call) => (call.params as { ids: unknown }).ids !== null)
      ).toBe(true);
      root.unmount();
    });
  });
});

describe('km writes a short distance in metres or feet', () => {
  afterEach(() => setUnitSystem('metric'));

  it('writes whole metres under a kilometre and a decimal from it', () => {
    expect(km(340)).toBe('340 m');
    expect(km(750)).toBe('750 m');
    expect(km(260)).not.toBe(km(340));
    expect(km(1500)).toBe('1.5 km');
    expect(km(null)).toBeNull();
  });

  it('writes feet under a quarter mile and miles from it', () => {
    setUnitSystem('imperial');
    expect(km(340)).toBe('1,115 ft');
    expect(km(1609.344)).toBe('1.0 mi');
  });

  it('keeps an axis in one unit with longKm', () => {
    expect(longKm(340)).toBe('0.3 km');
  });
});
