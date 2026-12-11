/**
 * Scenario: a Connect page is opened cold on its address, while the link to the phone is still
 * being made and then once the phone has answered.
 *
 * Expected behaviour: nothing the page has drawn moves when the link banner leaves or the
 * connection chip changes its label. The sum of layout shifts without recent input stays under
 * the budget once the page is ready and the window after it has passed.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 60_000;
const SETTLE_MS = 500;
const BUDGET = 0.05;
const VIEWPORT = { width: 1440, height: 900 };

/** Counts the area that moved, from before the page's first script. */
const OBSERVER = `
  window.__shift = 0;
  window.__moved = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.hadRecentInput) continue;
      window.__shift += entry.value;
      window.__moved.push(entry.value.toFixed(3) + ' ' + entry.sources.map((source) => {
        const node = source.node;
        return node && node.nodeType === 1 ? node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + '.' + String(node.className).replace(/ /g, '.') : '?';
      }).join(' | '));
    }
  }).observe({ type: 'layout-shift', buffered: true });
`;

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('a Connect page opened cold, in a headless Chromium', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  beforeEach(async () => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
  }, TIMEOUT_MS);

  afterEach(async () => {
    await browser.close();
  });

  it.each([
    ['#/feed', '#content > *'],
    ['#/activities', '#content > *'],
    ['#/calendar', '#content > *'],
    ['#/routes', '#routes-page .row-thumb'],
    ['#/sections', '#content > *'],
    ['#/fitness', '#content > *'],
    ['#/insights', '#insights-page'],
    ['#/explore', '#content > *'],
    ['#/strength', '#content > *'],
    ['#/workouts', '#content > *'],
    ['#/live', '#content > *'],
    ['#/recordings', '#recordings'],
    ['#/library', '#content > *'],
    ['#/settings', '#content > *'],
  ])(
    'moves nothing on %s once the link is made',
    async (hash, ready) => {
      const script = { ...(await phoneScript('demo')), delayMs: 150 };
      const connect = await browser.open(script, undefined, VIEWPORT, { hash, before: OBSERVER });
      const shown = `${CONNECTED} && document.querySelector(${JSON.stringify(ready)}) !== null && document.querySelector('[data-kit="skeleton"]') === null`;
      await connect.until(shown, TIMEOUT_MS);
      // The browser now keeps its pairing, so the reload is a paired browser opened cold.
      await connect.evaluate('window.__before = true; location.reload()');
      await connect.until(`window.__before === undefined && ${shown}`, TIMEOUT_MS);
      await new Promise((later) => setTimeout(later, SETTLE_MS));
      const shift = await connect.evaluate<number>('window.__shift');
      const moved = await connect.evaluate<string[]>('window.__moved');
      expect({ shift: shift <= BUDGET ? 0 : shift, moved: shift <= BUDGET ? [] : moved }).toEqual({
        shift: 0,
        moved: [],
      });
    },
    TIMEOUT_MS
  );
});
