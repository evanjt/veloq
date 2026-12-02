/**
 * Scenario: three activities are named in the compare address.
 *
 * Expected behaviour: the page shows three swatches, the shared map with three track layers, a
 * chart figure with labelled axes and three lines and a table with three columns; the phone is asked `geo.track`
 * once per id and `activity.streams` once per id; a second axis choice redraws
 * the lines without asking again; an eleventh id is named as dropped.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ComparePage } from '../../../web/connect/pages/ComparePage';
import * as router from '../../../web/connect/router';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';

type MapProps = { compare: readonly { id: string; colour: string }[] };
let mapProps: MapProps | null = null;

jest.mock('../../../web/connect/map/CompareMap', () => ({
  CompareMap: (props: MapProps) => {
    mapProps = props;
    return null;
  },
}));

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

describe('the compare page', () => {
  beforeEach(() => {
    phone.calls.length = 0;
    mapProps = null;
  });

  it('draws three swatches, tracks, lines and table columns and asks once per id', async () => {
    const root = await mount('#/compare?ids=a1,a2,a3');
    const compared = (type: string) =>
      all(root, (node) => node.type === type && node.props['data-compared'] !== undefined);
    expect(compared('li')).toHaveLength(3);
    expect(mapProps?.compare.map((entry) => entry.id)).toEqual(['a1', 'a2', 'a3']);
    expect(all(root, (node) => node.props.id === 'compare-overlay')).toHaveLength(0);
    const figure = all(root, (node) => node.type === 'figure' && node.props.className === 'chart');
    expect(figure).toHaveLength(1);
    const axisText = (kind: string) =>
      all(root, (node) => node.type === 'g' && node.props.className === `axis ${kind}`).flatMap(
        (axis) => axis.findAll((node) => node.type === 'text')
      );
    expect(axisText('y-axis').length).toBeGreaterThan(1);
    expect(axisText('x-axis').length).toBeGreaterThan(1);
    expect(
      all(
        root,
        (node) => node.type === 'th' && String(node.props.className ?? '').includes('compare-line-')
      )
    ).toHaveLength(3);
    for (const id of ['a1', 'a2', 'a3']) {
      expect(
        phone.callsOf('geo.track').filter((call) => (call.params as { id: string }).id === id)
      ).toHaveLength(1);
      expect(
        phone
          .callsOf('activity.streams')
          .filter((call) => (call.params as { id: string }).id === id)
      ).toHaveLength(1);
    }
    expect(phone.callsOf('geo.track')).toHaveLength(3);
    expect(phone.callsOf('activity.streams')).toHaveLength(3);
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

  it('offers an Export menu for the compared set', async () => {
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

  it('offers no search at the cap', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `a${i + 10}`).join(',');
    const root = await mount(`#/compare?ids=${ids}`);
    expect(
      all(root, (node) => node.type === 'button' && node.props['data-add'] !== undefined)
    ).toHaveLength(0);
    expect(all(root, (node) => node.props.id === 'compare-add')).toHaveLength(0);
  });

  it('asks nothing with fewer than two ids', async () => {
    await mount('#/compare?ids=a1');
    expect(phone.callsOf('geo.track')).toHaveLength(0);
    expect(phone.callsOf('activity.streams')).toHaveLength(0);
  });
});
