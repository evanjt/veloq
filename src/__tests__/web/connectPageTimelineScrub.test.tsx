/**
 * Scenario: the athlete drags a handle of the global map's timeline. The handles follow the
 * pointer, and the page does not ask the phone for the screen again while they move, because a
 * screen read that is loading leaves the handles empty until it answers.
 *
 * Expected behaviour: moving since or until asks for the screen with the same arguments as before,
 * whatever the clock reads at the move; choosing another range asks for the window of that range.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MapScreen } from '../../../web/connect/map/MapScreen';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { installHashWindow } from '../__shared__/connectHashWindow';

const METHODS = ['map.screen'];

const SCREEN = {
  screen: {
    activityCount: 1,
    availableSportTypes: ['Ride'],
    categoryCounts: [{ family: 'ride', count: 1 }],
    activities: [
      {
        activityId: 'ride',
        sportType: 'Ride',
        isVirtual: false,
        bounds: { minLat: 46.18, maxLat: 46.22, minLng: 7.33, maxLng: 7.37 },
        startLat: 46.2,
        startLng: 7.35,
        date: Date.UTC(2026, 9, 1) / 1000,
        name: 'ride',
        distance: 10_000,
        duration: 1_800,
      },
    ],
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

const settle = async () => {
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

/** A page open on `hash`, reading from a phone that answers every screen read alike. */
async function open(hash: string) {
  const stand = fakePhone(() => SCREEN, METHODS);
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  const page = { stand, root: null as ReactTestRenderer | null };
  await draw(page, hash);
  return page;
}

/** The page drawn from the address `hash` names, updating the renderer when one is mounted. */
async function draw(page: Page, hash: string) {
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  const element = <MapScreen queries={page.stand.queries} methods={METHODS} route={parse(hash)} />;
  await act(async () => {
    if (page.root) page.root.update(page.stand.wrap(element));
    else page.root = create(page.stand.wrap(element));
  });
  await settle();
}

type Page = Awaited<ReturnType<typeof open>>;

const askedParams = (page: Page) =>
  page.stand.callsOf('map.screen').map((call) => JSON.stringify(call.params));

beforeEach(() => {
  jest.useFakeTimers({
    now: new Date(2026, 10, 30, 9, 0, 0),
    doNotFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'setImmediate',
      'clearImmediate',
      'nextTick',
      'queueMicrotask',
    ],
  });
  mockPane.mockClear();
});

afterEach(() => jest.useRealTimers());

describe('the screen read while the timeline is scrubbed', () => {
  it('asks for the same screen while the handles move, whatever the clock reads', async () => {
    const page = await open('#/map?since=2026-01-01&until=2026-11-30');
    const first = askedParams(page);
    expect(first.length).toBeGreaterThan(0);

    jest.setSystemTime(new Date(2026, 10, 30, 9, 0, 7));
    await draw(page, '#/map?since=2026-02-01&until=2026-11-30');
    await draw(page, '#/map?since=2026-02-01&until=2026-11-29');

    expect(new Set(askedParams(page)).size).toBe(1);
  });

  it('asks for the window of a range once it is chosen', async () => {
    const page = await open('#/map');
    const initial = page.stand.callsOf('map.screen').at(-1)?.params as { startDate: number };

    await draw(page, '#/map?range=lastYear');

    const chosen = page.stand.callsOf('map.screen').at(-1)?.params as { startDate: number };
    expect(chosen.startDate).not.toBe(initial.startDate);
    expect(chosen.startDate).toBe(Date.UTC(2025, 0, 1) / 1000);
  });
});
