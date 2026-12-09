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
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!entry.hadRecentInput) window.__shift += entry.value;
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
    ['#/routes', '#routes-page .row-thumb'],
    ['#/recordings', '#recordings'],
    ['#/insights', '#insights-page'],
  ])(
    'moves nothing on %s once the link is made',
    async (hash, ready) => {
      const script = { ...(await phoneScript('demo')), delayMs: 150 };
      const connect = await browser.open(script, undefined, VIEWPORT, { hash, before: OBSERVER });
      const shown = `${CONNECTED} && document.querySelector(${JSON.stringify(ready)}) !== null`;
      await connect.until(shown, TIMEOUT_MS);
      // The browser now keeps its pairing, so the reload is a paired browser opened cold.
      await connect.evaluate('window.__before = true; location.reload()');
      await connect.until(`window.__before === undefined && ${shown}`, TIMEOUT_MS);
      await new Promise((later) => setTimeout(later, SETTLE_MS));
      expect(await connect.evaluate<number>('window.__shift')).toBeLessThanOrEqual(BUDGET);
    },
    TIMEOUT_MS
  );
});
