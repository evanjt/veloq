import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { SavedViews } from '../../../web/connect/ViewsControl';
import { FitnessPage, InsightsPage } from '../../../web/connect/pages/Dashboard';
import { StrengthPage } from '../../../web/connect/pages/Strength';
import { ComparePage } from '../../../web/connect/pages/ComparePage';
import * as router from '../../../web/connect/router';
import { parse, write } from '../../../web/connect/router';
import { singles } from '../__shared__/connectDemoBase';
import { fakePhone } from '../__shared__/connectPhone';
import { textContent } from '../__shared__/connectKit';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () => {
  const actual = jest.requireActual('react-i18next');
  return {
    ...actual,
    useTranslation: (...args: unknown[]) => {
      const held = actual.useTranslation(...args);
      return { ...held, i18n: { ...held.i18n, language: held.i18n?.language ?? 'en-GB' } };
    },
  };
});

jest.mock('../../../web/connect/map/CompareMap', () =>
  require('../__shared__/moduleVariants').variants('../../../web/connect/map/CompareMap', [
    () => ({
      CompareMap: (props: MapProps) => {
        mapProps = props;
        return null;
      },
    }),
    () => jest.requireActual('../../../web/connect/map/CompareMap'),
  ])
);

type MapProps = { compare: readonly { id: string; colour: string }[] };

let mapProps: MapProps | null = null;

const doubles = (values: number[]) => {
  const view = new DataView(new ArrayBuffer(values.length * 8));
  values.forEach((value, at) => view.setFloat64(at * 8, value, true));
  return btoa(String.fromCharCode(...new Uint8Array(view.buffer)));
};

const SAMPLES = 20;

const streams = (offset: number) => ({
  latlng: '',
  time: doubles(Array.from({ length: SAMPLES }, (_, i) => i * 10)),
  distance: doubles(Array.from({ length: SAMPLES }, (_, i) => i * 30)),
  altitude: '',
  heartrate: doubles(Array.from({ length: SAMPLES }, (_, i) => 120 + offset + i)),
  watts: '',
  cadence: '',
  velocitySmooth: '',
  gradeSmooth: '',
  temp: '',
  wbal: '',
  gap: '',
});

const track = (offset: number) => ({
  text: JSON.stringify({
    features: [
      {
        geometry: {
          type: 'LineString',
          coordinates: Array.from({ length: SAMPLES }, (_, i) => [
            8 + i * 0.001,
            47 + offset + i * 0.001,
          ]),
        },
      },
    ],
  }),
});

const phone = fakePhone((method, params) => {
  const id = (params as { id?: string }).id ?? '';
  const at = Number(id.slice(1));
  switch (method) {
    case 'geo.track':
      return track(at * 0.01);
    case 'activity.streams':
      return streams(at * 5);
    case 'compare.series': {
      const ask = params as { ids: string[]; types: string[] };
      const grid = Array.from({ length: SAMPLES }, (_, i) => i * 30);
      return {
        xs: singles(grid),
        activities: ask.ids.map((who) => ({
          id: who,
          lines: ask.types.map((type) => ({
            series: type,
            values: singles(
              grid.map((_, i) =>
                // The first activity has no cadence at all; every other line breaks at sample 5.
                type === 'cadence' && who === 'a1'
                  ? NaN
                  : i === 5
                    ? NaN
                    : 100 + Number(who.slice(1)) * 10 + i
              )
            ),
          })),
        })),
      };
    }
    case 'compare.curves':
      return {
        curves: ['a1', 'a2'].map((who) => ({
          id: who,
          xs: singles([1, 5, 60]),
          values: singles([900, 700, 300]),
        })),
      };
    case 'activity.record':
      return {
        record: {
          id,
          name: `Ride ${id}`,
          sportType: 'Ride',
          distance: 10_000 + at * 1000,
          movingTime: 1800 + at * 60,
          elevationGain: 100,
          avgHr: 140 + at,
          avgPower: null,
          trainingLoad: null,
        },
      };
    case 'feed.page':
      return {
        cards: ['a1', 'a2', 'a3', 'a7', 'a8'].map((id) => ({
          id,
          name: `Ride ${id}`,
          sportType: 'Ride',
        })),
        previews: [],
        matched: 5,
        total: 5,
        hasMore: false,
      };
    case 'activity.summary':
      return { movingTime: 1800 + at * 60, elapsedTime: 1900, averageSpeed: 5 + at, maxSpeed: 9 };
    default:
      return null;
  }
});

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount(hash: string) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <ComparePage session={null as never} snapshot={null as never} route={parse(hash)} />
      )
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return root;
}

const all = (root: ReactTestRenderer, test: (node: ReactTestInstance) => boolean) =>
  root.root.findAll(test);

const exercise = (category: number, name: string, sessions: [number, string, number][]) => ({
  weightSymbol: 'kg',
  exerciseCategory: category,
  exerciseName: name,
  sessions: sessions.map(([date, activityId, oneRep]) => ({
    activityId,
    activityName: `Session ${activityId}`,
    date,
    bestSet: { weight: oneRep - 10, repetitions: 5 },
    estimatedOneRepMax: oneRep,
    volume: oneRep * 20,
  })),
  records: {},
});

const phoneConnectPageExerciseCompare = fakePhone((method, params) => {
  if (method !== 'strength.exercise') return null;
  const category = (params as { exerciseCategory: number }).exerciseCategory;
  if (category === 3) {
    return exercise(3, 'Squat', [
      [200, 'a2', 120],
      [100, 'a1', 110],
    ]);
  }
  if (category === 7) return exercise(7, 'Bench', [[150, 'b1', 90]]);
  return null;
});

async function mountConnectPageExerciseCompare(hash: string) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phoneConnectPageExerciseCompare.wrap(
        <ComparePage session={null as never} snapshot={null as never} route={parse(hash)} />
      )
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return root;
}

afterAll(settleVariants);

describe('connectPageComparePage', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/CompareMap', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: three activities are named in the compare address.
   *
   * Expected behaviour: the page shows three swatches, the shared map with three track layers, one
   * lane per chosen stream with a line per activity, and a table with three columns; the phone is
   * asked `geo.track` once per id and `compare.series` once, and never `activity.streams`; an
   * eleventh id is named as dropped.
   */

  describe('the compare page', () => {
    beforeEach(() => {
      phone.calls.length = 0;
      mapProps = null;
    });

    it('draws one lane per chosen stream from one compare.series ask', async () => {
      const root = await mount('#/compare?ids=a1,a2,a3&series=heartrate,watts,cadence');
      const compared = (type: string) =>
        all(root, (node) => node.type === type && node.props['data-compared'] !== undefined);
      expect(compared('li')).toHaveLength(3);
      expect(mapProps?.compare.map((entry) => entry.id)).toEqual(['a1', 'a2', 'a3']);
      const lanes = all(root, (node) => node.type === 'g' && node.props.className === 'lane');
      expect(lanes.map((lane) => lane.props['data-lane'])).toEqual([
        'heartrate',
        'watts',
        'cadence',
      ]);
      expect(
        all(
          root,
          (node) =>
            node.type === 'td' && String(node.props.className ?? '').includes('compare-line-')
        )
      ).toHaveLength(3);
      expect(phone.callsOf('compare.series')).toHaveLength(1);
      expect(phone.callsOf('compare.series')[0]?.params).toMatchObject({
        ids: ['a1', 'a2', 'a3'],
        axis: 'distance',
        types: ['heartrate', 'watts', 'cadence'],
      });
      expect(phone.callsOf('activity.streams')).toHaveLength(0);
      expect(phone.callsOf('geo.track')).toHaveLength(3);
    });

    it('draws a line per activity in each lane, breaking at a NaN run, and names who lacks a lane', async () => {
      const root = await mount('#/compare?ids=a1,a2,a3&series=heartrate,cadence');
      const line = (key: string) =>
        all(root, (node) => node.type === 'g' && node.props['data-lane'] === key)[0]!.findAll(
          (node) => node.type === 'path' && node.props.className === 'mark-line'
        );
      expect(line('heartrate')).toHaveLength(3);
      for (const path of line('heartrate'))
        expect(String(path.props.d).match(/M/g)).toHaveLength(2);
      expect(line('cadence').filter((path) => path.props.d !== '')).toHaveLength(2);
      const first = all(
        root,
        (node) => node.type === 'li' && node.props['data-compared'] === 'a1'
      )[0]!;
      const text = (node: ReactTestInstance): string =>
        node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');
      expect(text(first)).toContain('connectPage.compare.noSamples');
    });

    it('reads each activity at a grid point from the answer', async () => {
      const root = await mount('#/compare?ids=a1,a2&series=heartrate');
      const svg = all(root, (node) => node.type === 'svg' && node.props.role === 'group')[0]!;
      await act(async () => svg.props.onKeyDown({ key: 'ArrowRight', preventDefault() {} }));
      const readout = all(
        root,
        (node) => node.type === 'p' && node.props.className === 'readout'
      )[0]!;
      const text = readout.children.join('');
      expect(text).toContain('Ride a1 110');
      expect(text).toContain('Ride a2 120');
    });

    vaultIt('steps the lit activity with the bracket keys', async () => {
      const root = await mount('#/compare?ids=a1,a2,a3&series=heartrate');
      const frame = all(root, (node) => node.props.id === 'compare-chart')[0]!;
      await act(async () => frame.props.onKeyDown({ key: ']', preventDefault() {} }));
      const lit = () =>
        all(root, (node) => node.type === 'li' && node.props['data-lit'] === 'true').map(
          (node) => node.props['data-compared']
        );
      expect(lit()).toEqual(['a1']);
      await act(async () => frame.props.onKeyDown({ key: ']', preventDefault() {} }));
      expect(lit()).toEqual(['a2']);
      await act(async () => frame.props.onKeyDown({ key: '[', preventDefault() {} }));
      expect(lit()).toEqual(['a1']);
    });

    it('draws each activity curve from compare.curves on the Curves tab', async () => {
      const root = await mount('#/compare?ids=a1,a2,a3&tab=curves');
      expect(phone.callsOf('compare.curves')).toHaveLength(1);
      expect(phone.callsOf('compare.curves')[0]?.params).toEqual({
        ids: ['a1', 'a2', 'a3'],
        kind: 'power',
      });
      expect(phone.callsOf('compare.series')).toHaveLength(0);
      const entries = all(
        root,
        (node) => node.props['data-curve'] !== undefined && node.type === 'div'
      );
      expect(entries.map((node) => node.props['data-curve'])).toEqual(['a1', 'a2', 'a3']);
      expect(entries.map((node) => node.findAll((part) => part.type === 'figure').length)).toEqual([
        1, 1, 0,
      ]);
    });

    it('names an eleventh id as dropped', async () => {
      const ids = Array.from({ length: 11 }, (_, i) => `a${i}`).join(',');
      const root = await mount(`#/compare?ids=${ids}`);
      const note = all(root, (node) => node.props.id === 'compare-note' && node.type === 'p')[0];
      expect(note).toBeDefined();
      expect(
        all(root, (node) => node.type === 'li' && node.props['data-compared'] !== undefined)
      ).toHaveLength(10);
    });

    it('writes the axis to the address and keeps it from there', async () => {
      const replace = jest.spyOn(router, 'replaceRoute').mockImplementation(() => undefined);
      const root = await mount('#/compare?ids=a1,a2,a3');
      const text = (node: ReactTestInstance): string =>
        node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');
      const byTime = all(
        root,
        (node) =>
          node.props['aria-checked'] === false &&
          typeof node.props.onClick === 'function' &&
          text(node) === 'connectPage.compare.byTime'
      )[0]!;
      await act(async () => byTime.props.onClick());
      const written = replace.mock.calls[0]?.[0];
      expect(written && router.queryValue(written, 'axis')).toBe('time');
      replace.mockRestore();

      const again = await mount(`#/compare?ids=a1,a2,a3&axis=time`);
      const chart = all(again, (node) => node.props.id === 'compare-chart')[0];
      expect(chart?.props['data-axis']).toBe('time');
    });

    it('links each legend name to its activity', async () => {
      const root = await mount('#/compare?ids=a1,a2,a3');
      const links = all(
        root,
        (node) =>
          node.type === 'a' &&
          typeof node.props.href === 'string' &&
          node.props.href.startsWith('#/activity/')
      );
      expect(links.map((link) => link.props.href)).toEqual(
        expect.arrayContaining(['#/activity/a1', '#/activity/a2', '#/activity/a3'])
      );
    });

    it('removes one of three compared activities through the address and disables removal at two', async () => {
      const replace = jest.spyOn(router, 'replaceRoute').mockImplementation(() => undefined);
      const root = await mount('#/compare?ids=a1,a2,a3');
      const removers = all(
        root,
        (node) =>
          node.props.className === 'compare-remove' &&
          typeof node.props.onClick === 'function' &&
          node.props.variant === 'ghost'
      );
      expect(removers).toHaveLength(3);
      expect(removers.every((button) => button.props.disabled === false)).toBe(true);
      await act(async () => removers[1]!.props.onClick());
      const written = replace.mock.calls[0]?.[0];
      expect(written && router.queryValue(written, 'ids')).toBe('a1,a3');
      replace.mockRestore();

      const two = await mount('#/compare?ids=a1,a3');
      const left = all(
        two,
        (node) =>
          node.props.className === 'compare-remove' &&
          typeof node.props.onClick === 'function' &&
          node.props.variant === 'ghost'
      );
      expect(left).toHaveLength(2);
      expect(left.every((button) => button.props.disabled === true)).toBe(true);
    });

    vaultIt('offers an Export menu for the compared set', async () => {
      const root = await mount('#/compare?ids=a1,a2,a3');
      const menu = all(root, (node) => node.props['aria-haspopup'] === 'menu');
      expect(menu.length).toBeGreaterThan(0);
    });

    it('adds a searched activity to the set, leaving out those already compared', async () => {
      const replace = jest.spyOn(router, 'replaceRoute').mockImplementation(() => undefined);
      const root = await mount('#/compare?ids=a1,a2,a3');
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const [addMenu] = all(
        root,
        (node) =>
          node.type === 'button' &&
          node.props['aria-expanded'] === false &&
          node.findAll((part) => part.children.includes('connectPage.compare.addMenu')).length > 0
      );
      await act(async () => addMenu!.props.onClick());
      const adders = all(
        root,
        (node) =>
          node.type === 'button' &&
          typeof node.props.onClick === 'function' &&
          node.props['data-add'] !== undefined
      );
      expect(adders.map((node) => node.props['data-add'])).toEqual(['a7', 'a8']);
      await act(async () => adders[0]!.props.onClick());
      const written = replace.mock.calls[0]?.[0];
      expect(written && router.queryValue(written, 'ids')).toBe('a1,a2,a3,a7');
      replace.mockRestore();
    });

    vaultIt('offers no search at the cap', async () => {
      const ids = Array.from({ length: 10 }, (_, i) => `a${i + 10}`).join(',');
      const root = await mount(`#/compare?ids=${ids}`);
      expect(
        all(root, (node) => node.type === 'button' && node.props['data-add'] !== undefined)
      ).toHaveLength(0);
      expect(all(root, (node) => node.props.id === 'compare-add')).toHaveLength(0);
    });

    vaultIt('asks nothing with fewer than two ids', async () => {
      await mount('#/compare?ids=a1');
      expect(phone.callsOf('geo.track')).toHaveLength(0);
      expect(phone.callsOf('compare.series')).toHaveLength(0);
    });
  });
});

describe('connectPageExerciseCompare', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/CompareMap', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: two strength exercises are named in the compare address with kind=exercises.
   *
   * Expected behaviour: the page shows a swatch per exercise, one line per exercise on the chart of
   * the figure the switch names, and one table of their sessions interleaved by date with the
   * exercise named on each row; the phone is asked `strength.exercise` once per category.
   */

  describe('the exercise compare page', () => {
    beforeEach(() => {
      phoneConnectPageExerciseCompare.calls.length = 0;
    });

    it('draws a swatch per exercise, one line per exercise on the chart, and the sessions interleaved by date, asking once per exercise', async () => {
      const root = await mountConnectPageExerciseCompare('#/compare?kind=exercises&ids=3,7');

      expect(
        all(root, (node) => node.type === 'li' && node.props['data-compared'] !== undefined)
      ).toHaveLength(2);

      const lines = all(
        root,
        (node) => node.type === 'path' && String(node.props.className).includes('mark-line')
      );
      expect(lines).toHaveLength(2);

      const [sessions] = all(
        root,
        (node) => node.type === 'table' && node.props.id === 'exercise-compare-sessions'
      );
      const rows = sessions!
        .findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined)
        .map((node) => node.props['data-row'] as string);
      expect(rows).toEqual(['3:a2', '7:b1', '3:a1']);

      const asked = phoneConnectPageExerciseCompare
        .callsOf('strength.exercise')
        .map((call) => (call.params as { exerciseCategory: number }).exerciseCategory);
      expect(asked.sort()).toEqual([3, 7]);
      expect(phoneConnectPageExerciseCompare.callsOf('strength.exercise')).toHaveLength(2);
    });

    vaultIt(
      'names the figures in its switch without a unit, the unit staying on the chart',
      async () => {
        const root = await mountConnectPageExerciseCompare('#/compare?kind=exercises&ids=3,7');
        const group = all(
          root,
          (node) => node.props.role === 'radiogroup' && node.props.id === 'compare-metric'
        );
        expect(group).toHaveLength(1);
        const segments = group[0]!
          .findAll((node) => node.type === 'button' && node.props.role === 'radio')
          .map((node) => textContent(node));
        expect(segments).toEqual([
          'connectPage.strength.colOneRepMax',
          'connectPage.strength.colBestSet',
          'connectPage.compare.volume',
        ]);
      }
    );

    vaultIt(
      'offers the GPX and FIT of the compared sessions from an Export menu beside the legend',
      async () => {
        const root = await mountConnectPageExerciseCompare('#/compare?kind=exercises&ids=3,7');
        const trigger = all(
          root,
          (node) =>
            node.type === 'button' &&
            node.props['aria-haspopup'] === 'menu' &&
            textContent(node) === 'connectPage.compare.export'
        );
        expect(trigger).toHaveLength(1);
        await act(async () => trigger[0]!.props.onClick());
        const items = all(
          root,
          (node) => node.type === 'button' && node.props.role === 'menuitem'
        ).map((node) => textContent(node));
        expect(items).toEqual(['connectPage.export.bulkGpx', 'connectPage.export.bulkFit']);
      }
    );

    it('offers one-rep max, best set and volume on one chart, and redraws the lines for the chosen metric', async () => {
      const replace = jest.spyOn(router, 'replaceRoute').mockImplementation(() => undefined);
      const root = await mountConnectPageExerciseCompare('#/compare?kind=exercises&ids=3,7');
      const charts = () => all(root, (node) => node.type === 'svg' && node.props.role === 'group');
      const lines = () =>
        all(
          root,
          (node) => node.type === 'path' && String(node.props.className).includes('mark-line')
        ).map((node) => node.props.d as string);
      const radios = () =>
        all(root, (node) => node.type === 'button' && node.props.role === 'radio');

      expect(charts()).toHaveLength(1);
      expect(radios().map((node) => node.props['aria-checked'])).toEqual([true, false, false]);
      expect(radios()).toHaveLength(3);
      const oneRep = lines();

      await act(async () => {
        radios()[2]?.props.onClick();
      });
      const written = replace.mock.calls[0]?.[0];
      replace.mockRestore();
      expect(written && router.queryValue(written, 'metric')).toBe('volume');
      await act(async () => {
        root.update(
          phoneConnectPageExerciseCompare.wrap(
            <ComparePage session={null as never} snapshot={null as never} route={written!} />
          )
        );
      });
      expect(radios().map((node) => node.props['aria-checked'])).toEqual([false, false, true]);
      expect(charts()).toHaveLength(1);
      expect(lines()).toHaveLength(2);
      expect(lines()).not.toEqual(oneRep);
    });

    vaultIt('asks nothing with fewer than two exercises', async () => {
      await mountConnectPageExerciseCompare('#/compare?kind=exercises&ids=3');
      expect(phoneConnectPageExerciseCompare.calls).toHaveLength(0);
    });
  });
});

describe('the compare page header', () => {
  it.each([
    '#/compare?ids=a1,a2',
    '#/compare?kind=sections&ids=s1,s2',
    '#/compare?kind=exercises&ids=3,7',
  ])('carries the views control for %s', async (hash) => {
    const root = await mount(hash);
    const controls = root.root.findAllByType(SavedViews);
    expect(controls).toHaveLength(1);
    expect(write(controls[0]!.props.route)).toBe(write(parse(hash)));
  });
});

describe('the analysis page headers', () => {
  it.each([
    ['fitness', FitnessPage, '#/fitness?period=last90Days'],
    ['insights', InsightsPage, '#/insights'],
    ['strength', StrengthPage, '#/strength?range=last90Days'],
  ] as const)(
    'carry the views control on the %s page for its own address',
    async (_name, Page, hash) => {
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(
          phone.wrap(<Page session={null as never} snapshot={null as never} route={parse(hash)} />)
        );
      });
      const controls = root.root.findAllByType(SavedViews);
      expect(controls).toHaveLength(1);
      expect(write(controls[0]!.props.route)).toBe(write(parse(hash)));
    }
  );
});
