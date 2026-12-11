/**
 * Scenario: the map page has the tracks layer on over a library of rides, and the athlete zooms
 * in past street level and back out.
 *
 * Expected behaviour: from zoom 15 the pane's spec mounts one full-track source per filtered ride
 * in view and hides the coarse tracks layer; at zoom 14, after zooming back out, it mounts none
 * and shows the coarse layer again; a view that meets no ride mounts none.
 */

import { act, create } from 'react-test-renderer';

import { MapScreen } from '../../../web/connect/map/MapScreen';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { installHashWindow } from '../__shared__/connectHashWindow';

const METHODS = ['map.screen', 'geo.track', 'geo.tracks'];

const ride = (id: string, west: number, date: number) => ({
  activityId: id,
  sportType: 'Ride',
  isVirtual: false,
  bounds: { minLat: 46.18, maxLat: 46.22, minLng: west, maxLng: west + 0.04 },
  startLat: 46.2,
  startLng: west + 0.02,
  date,
  name: id,
  distance: 10_000,
  duration: 1_800,
});

const SCREEN = {
  screen: {
    activityCount: 3,
    availableSportTypes: ['Ride'],
    categoryCounts: [{ family: 'ride', count: 3 }],
    activities: [ride('old', 7.33, 1_000), ride('new', 7.34, 3_000), ride('far', 9.0, 2_000)],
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

const mockPane = jest.fn();
installHashWindow('#/map');

jest.mock('../../../web/connect/map/MapPane', () => ({
  MapPane: (props: unknown) => {
    mockPane(props);
    return null;
  },
}));

type Pane = {
  spec: { sources: Record<string, { data: unknown }>; layers: { id: string; visible?: boolean }[] };
  onView: (box: [number, number, number, number]) => void;
  onCamera: (view: { center: [number, number]; zoom: number }) => void;
};
const pane = () => mockPane.mock.calls.at(-1)?.[0] as Pane;
const fullIds = () =>
  Object.keys(pane().spec.sources).filter((id) => id.startsWith('tracks-full-'));
const coarseShown = () => pane().spec.layers.find((layer) => layer.id === 'tracks')?.visible;

const settle = async () => {
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const move = async (box: [number, number, number, number], zoom: number) => {
  await act(async () => {
    pane().onView(box);
    pane().onCamera({ center: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], zoom });
  });
};

beforeEach(async () => {
  mockPane.mockClear();
  const hash = '#/map?layers=tracks';
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  Object.defineProperty(globalThis, 'history', {
    value: { replaceState: () => undefined },
    configurable: true,
  });
  const stand = fakePhone(() => SCREEN, METHODS);
  await act(async () => {
    create(stand.wrap(<MapScreen queries={stand.queries} methods={METHODS} route={parse(hash)} />));
  });
  await settle();
});

describe('the tracks layer past street zoom', () => {
  const near: [number, number, number, number] = [7.3, 46.1, 7.4, 46.3];

  it('mounts a full track per ride in view, newest first in the source order, from zoom 15', async () => {
    await move(near, 15);
    expect(fullIds()).toEqual(['tracks-full-new', 'tracks-full-old']);
    expect(pane().spec.sources['tracks-full-new']?.data).toBe('veloq://geo/track/new');
    expect(coarseShown()).toBe(false);
  });

  vaultIt('mounts none at zoom 14 and shows the coarse layer again after zooming out', async () => {
    await move(near, 16);
    expect(fullIds()).toHaveLength(2);
    await move(near, 14);
    expect(fullIds()).toEqual([]);
    expect(coarseShown()).toBe(true);
  });

  vaultIt('mounts none where no ride is in view', async () => {
    await move([20, 40, 20.1, 40.1], 16);
    expect(fullIds()).toEqual([]);
    expect(coarseShown()).toBe(true);
  });
});
