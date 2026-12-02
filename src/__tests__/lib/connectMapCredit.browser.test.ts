/**
 * Scenario: each map the connect page draws over a pane is opened on the scripted demo phone in a
 * 1440 by 900 window: an activity, the routes and sections lists, and a route and a section detail.
 * The global map is opened in the same window.
 *
 * Expected behaviour: the map's attribution sits in its pane's bottom corner, one map inset above
 * the bottom edge, and clear of the floating controls. On the global map it stays above the
 * timeline.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { SHOWN_ACTIVITY } from '../__shared__/connectDemoLibrary';
import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 90_000;

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;
const VIEWPORT = { width: 1440, height: 900 };

/** The inset every map floats its controls and its credit by, in rem: `--map-inset` in map.css. */
const INSET_REM = 0.625;

/** The floating controls of the embedded maps, the activity's colour control among them. */
const EMBEDDED_OVERLAYS = '.map-float, #activity-colour';

type Box = { left: number; right: number; top: number; bottom: number };

interface Placement {
  rem: number;
  credit: Box;
  pane: Box;
  overlays: Box[];
  timeline: Box | null;
}

/** The credit of the map under `host`, its pane, the overlays and the timeline, as the page lays them out. */
const placement = (host: string, overlays: string) => `(() => {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  };
  const credit = document.querySelector(${JSON.stringify(`${host} .map-attribution`)});
  const timeline = document.querySelector('#map-timeline');
  return {
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    credit: box(credit),
    pane: box(credit.closest('.map-pane')),
    overlays: Array.from(document.querySelectorAll(${JSON.stringify(overlays)})).map(box),
    timeline: timeline ? box(timeline) : null,
  };
})()`;

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the map credit on each map at 1440 by 900', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  beforeEach(async () => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    connect = await browser.open(await phoneScript('demo'), undefined, VIEWPORT);
    await connect.until(CONNECTED, TIMEOUT_MS);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it.each([
    ['the activity map', `#/activity/${SHOWN_ACTIVITY}`, '#activity-map'],
    ['the routes map', '#/routes', '#map-slot'],
    ['the sections map', '#/sections', '#sections-map'],
    ['the route detail map', '#/route/route-0', '#detail-map'],
    ['the section detail map', '#/section/section-0', '#detail-map'],
  ])(
    'places the credit on %s in its bottom corner, clear of the controls',
    async (_name, hash, host) => {
      await connect.evaluate(`location.hash = ${JSON.stringify(hash)}`);
      await connect.until(
        `document.querySelector(${JSON.stringify(`${host} .map-attribution`)}) !== null`,
        TIMEOUT_MS
      );
      const p = await connect.evaluate<Placement>(placement(host, EMBEDDED_OVERLAYS));
      const gap = p.pane.bottom - p.credit.bottom;
      expect(Math.abs(gap - INSET_REM * p.rem)).toBeLessThanOrEqual(1);
      for (const overlay of p.overlays) {
        expect(overlaps(p.credit, overlay)).toBe(false);
      }
    },
    TIMEOUT_MS * 2
  );

  it(
    'keeps the global map credit above the timeline',
    async () => {
      await connect.evaluate(`location.hash = '#/map'`);
      await connect.until(
        `document.querySelector('#map-screen #map-timeline') !== null && document.querySelector('#map-screen .map-attribution') !== null`,
        TIMEOUT_MS
      );
      const p = await connect.evaluate<Placement>(placement('#map-screen', '.map-float'));
      expect(p.timeline).not.toBeNull();
      expect(p.credit.bottom).toBeLessThanOrEqual((p.timeline as Box).top + 0.5);
    },
    TIMEOUT_MS
  );
});
