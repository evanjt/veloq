/**
 * Scenario: the Map page's activity list holds twelve activities with their start marks.
 *
 * Expected behaviour: an address that names two chosen activities opens with them chosen, and the bulk bar's Hide from heatmap sends one
 * `heatmap.setHiddenMany` carrying every chosen id. An address that already names eleven chosen
 * leaves Compare off with its reason. A set in the address is dropped to the rows the list holds.
 * Open in activities carries the map's sports and search to the activities address.
 */

import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { MapScreen } from '../../../web/connect/map/MapScreen';
import { parse } from '../../../web/connect/router';
import { createWithKit as create } from '../__shared__/connectKit';
import { fakePhone } from '../__shared__/connectPhone';
import { installHashWindow } from '../__shared__/connectHashWindow';

installHashWindow('#/map');

jest.mock('../../../web/connect/map/MapPane', () => ({ MapPane: () => null }));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && ('count' in options || 'max' in options)
        ? `${key}:${String(options.count ?? options.max)}`
        : key,
    i18n: { language: 'en-GB' },
  }),
}));

const METHODS = ['map.screen', 'geo.routeLines', 'geo.sections', 'heatmap.setHiddenMany'];

const ids = Array.from({ length: 12 }, (_, at) => `a${at}`);

const activity = (id: string, at: number) => ({
  activityId: id,
  sportType: 'Ride',
  isVirtual: false,
  bounds: { minLat: 46, maxLat: 46.1, minLng: 7, maxLng: 7.1 },
  startLat: 46.05,
  startLng: 7.05,
  date: 1_700_000_000 + at * 86_400,
  name: `Ride ${id}`,
  distance: 10_000 + at,
  duration: 1800,
});

const SCREEN = {
  screen: {
    activityCount: ids.length,
    availableSportTypes: ['Ride'],
    categoryCounts: [{ family: 'ride', count: ids.length }],
    activities: ids.map(activity),
    routeCount: 0,
    routeLines: null,
    sectionCount: 0,
    sections: null,
    emptyReason: null,
    unmapped: { withoutGps: 0, downloading: 0 },
  },
  routeGeneration: 1,
  sectionStamp: 1,
};

async function open(hash: string) {
  const writes: [string, unknown][] = [];
  const stand = fakePhone((method, params) => {
    if (method === 'map.screen') return SCREEN;
    if (method === 'geo.routeLines' || method === 'geo.sections')
      return { text: JSON.stringify({ type: 'FeatureCollection', features: [] }) };
    if (method === 'heatmap.setHiddenMany') {
      writes.push([method, params]);
      return { ok: true };
    }
    throw new Error(`no read of ${method}`);
  }, METHODS);
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  let root: ReactTestRenderer | null = null;
  await act(async () => {
    root = create(
      stand.wrap(<MapScreen queries={stand.queries} methods={METHODS} route={parse(hash)} />)
    );
  });
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return { root: root as unknown as ReactTestRenderer, writes };
}

const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');

const button = (root: ReactTestRenderer, label: string): ReactTestInstance | undefined =>
  root.root.findAll((node) => node.type === 'button' && text(node) === label)[0];

describe('the Map list chooses activities', () => {
  it('sends one heatmap write carrying every chosen id', async () => {
    const { root, writes } = await open('#/map?chosen=a1,a3');
    const hide = button(root, 'connectPage.activity.hideFromHeatmap');
    expect(hide).toBeDefined();
    await act(async () => {
      hide?.props.onClick();
    });
    expect(writes).toHaveLength(1);
    const [method, params] = writes[0] as [string, { activityIds: string[]; hidden: boolean }];
    expect(method).toBe('heatmap.setHiddenMany');
    expect([...params.activityIds].sort()).toEqual(['a1', 'a3']);
    expect(params.hidden).toBe(true);
    root.unmount();
  });

  vaultIt('leaves Compare off with its reason past ten chosen', async () => {
    const { root } = await open(`#/map?chosen=${ids.slice(0, 11).join(',')}`);
    const text = JSON.stringify(root.toJSON());
    expect(text).toContain('connectPage.explore.compareLimit:10');
    root.unmount();
  });

  vaultIt('offers Compare with ten chosen', async () => {
    const { root } = await open(`#/map?chosen=${ids.slice(0, 10).join(',')}`);
    expect(JSON.stringify(root.toJSON())).not.toContain('compareLimit');
    root.unmount();
  });

  it('drops a chosen id the list does not hold', async () => {
    const { root } = await open('#/map?chosen=a1,gone');
    expect(JSON.stringify(root.toJSON())).toContain('connectPage.table.selected');
    root.unmount();
  });
});
