/**
 * Scenario: a keyboard user reaches a list page's rows only after Tab has crossed every filter
 * control and every header control, and a page's own actions are not offered by the palette.
 *
 * Expected behaviour: on the list pages the tab stops from the top of the content to the list,
 * the list included, number three or fewer; each page that has actions of its own lists more
 * palette actions than the shell does alone; the heading the shell focuses on navigation draws
 * no outline.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { normaliseFingerprint, proof } from '../../../web/connect/link';
import { demoScript } from '../__shared__/connectDemoLibrary';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 60_000;
const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);
const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;
const PALETTE_OPEN = `document.querySelector('#palette-input') !== null`;
const CLOSE_PALETTE = `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`;
const OPEN_PALETTE = `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`;

/** The tab stops in the content up to and including the list, in document order. */
const STOPS_TO_LIST = `(() => {
  const list = document.querySelector('#content [role=grid], #content table');
  const focusable = 'a[href], button, input, select, textarea, [tabindex]';
  let stops = 0;
  for (const element of document.querySelectorAll('#content ' + focusable.split(', ').join(', #content '))) {
    if (element.disabled || element.tabIndex < 0 || element.getClientRects().length === 0) continue;
    stops += 1;
    if (element === list || list?.contains(element)) return stops;
  }
  return stops;
})()`;

const ACTION_COUNT = `document.querySelectorAll('[role=listbox] [role=option]').length`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the connect page keyboard model in a headless Chromium', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  beforeEach(async () => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    connect = await browser.open(
      demoScript({
        browserFingerprint: BROWSER,
        phoneFingerprint: PHONE,
        phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
      }),
      undefined,
      { width: 1440, height: 900 }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  async function go(hash: string, ready: string) {
    await connect.evaluate(`location.hash = ${JSON.stringify(hash)}`);
    await connect.until(ready, TIMEOUT_MS);
  }

  async function paletteCount() {
    await connect.evaluate(OPEN_PALETTE);
    await connect.until(PALETTE_OPEN);
    const count = await connect.evaluate<number>(ACTION_COUNT);
    await connect.evaluate(CLOSE_PALETTE);
    await connect.until(`!(${PALETTE_OPEN})`);
    return count;
  }

  it.each([
    ['activities', '#/activities'],
    ['routes', '#/routes'],
    ['sections', '#/sections'],
    ['strength', '#/strength'],
  ])(
    'reaches the list on %s within three tab stops of the content',
    async (_name, hash) => {
      await go(hash, `document.querySelector('#content [role=grid], #content table') !== null`);
      expect(await connect.evaluate<number>(STOPS_TO_LIST)).toBeLessThanOrEqual(3);
    },
    TIMEOUT_MS
  );

  it.each([
    ['activities', '#/activities', '#library'],
    ['fitness', '#/fitness', '#fitness-page'],
    ['insights', '#/insights', '#insights-page'],
    ['settings', '#/settings', '#settings'],
  ])(
    'offers the palette actions of its own on %s',
    async (_name, hash, root) => {
      await go('#/no-such-page', `document.querySelector('#content') !== null`);
      const shell = await paletteCount();
      await go(hash, `document.querySelector('${root}') !== null`);
      expect(await paletteCount()).toBeGreaterThan(shell);
    },
    TIMEOUT_MS
  );

  it(
    'draws no outline on the title the shell focuses after a page change',
    async () => {
      await go('#/fitness', `document.querySelector('#fitness-page') !== null`);
      await go('#/activities', `document.querySelector('#library') !== null`);
      const outline = await connect.evaluate<string>(
        `getComputedStyle(document.querySelector('#topbar h1')).outlineStyle`
      );
      expect(outline).toBe('none');
    },
    TIMEOUT_MS
  );
});
