/**
 * Scenario: the fitness overview is opened on the scripted demo phone at 1440 by 900 and at 1280
 * by 800, its charts at the page's width with the year to date and decoupling side by side.
 *
 * Expected behaviour: the page does not scroll sideways, every element of the overview sits
 * inside its right edge, and the form tile carries its zone as a badge.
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
const OVERVIEW_LOADED = `(() => {
  const week = document.querySelector('#fitness-week');
  return week !== null && document.querySelector('#fitness-tiles') !== null && /\\d/.test(week.innerText);
})()`;

/**
 * The widest scrolling box the overview sits in against its own width, and the overview's
 * elements that reach past its edge. The shell scrolls its own content, so the box is the
 * overview's nearest vertical scroller rather than the document.
 */
const LAYOUT = `(() => {
  const overview = document.querySelector('#fitness-overview');
  let box = overview.parentElement;
  while (box.parentElement && getComputedStyle(box).overflowY === 'visible') box = box.parentElement;
  const right = overview.getBoundingClientRect().right;
  const spilled = [...overview.querySelectorAll('*')]
    .filter((el) => el.getBoundingClientRect().right > right + 0.5)
    .map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : ''));
  return {
    pageWidth: box.scrollWidth,
    viewport: box.clientWidth,
    spilled,
    badge: document.querySelector('#fitness-tiles [data-kit="badge"]') !== null,
  };
})()`;
type Layout = {
  pageWidth: number;
  viewport: number;
  spilled: string[];
  badge: boolean;
};

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the fitness overview layout in a headless Chromium', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  const openAt = async (width: number, height: number) => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    connect = await browser.open(
      demoScript({
        browserFingerprint: BROWSER,
        phoneFingerprint: PHONE,
        phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
      }),
      undefined,
      { width, height }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
    await connect.evaluate(`location.hash = '#/fitness'`);
    await connect.until(OVERVIEW_LOADED, TIMEOUT_MS);
  };

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'keeps the page inside the viewport at 1440 by 900',
    async () => {
      await openAt(1440, 900);
      const seen = await connect.evaluate<Layout>(LAYOUT);
      expect(seen.pageWidth).toBeLessThanOrEqual(seen.viewport);
      expect(seen.spilled).toEqual([]);
    },
    TIMEOUT_MS
  );

  it(
    'keeps the page inside the viewport at 1280 by 800',
    async () => {
      await openAt(1280, 800);
      const seen = await connect.evaluate<Layout>(LAYOUT);
      expect(seen.pageWidth).toBeLessThanOrEqual(seen.viewport);
      expect(seen.spilled).toEqual([]);
    },
    TIMEOUT_MS
  );

  it(
    'draws the form zone as a badge on the form tile',
    async () => {
      await openAt(1440, 900);
      const seen = await connect.evaluate<Layout>(LAYOUT);
      expect(seen.badge).toBe(true);
    },
    TIMEOUT_MS
  );
});
