/**
 * Scenario: the activities page is opened on the scripted demo phone at 1440 by 900 and at
 * 1920 by 1080.
 *
 * Expected behaviour: the rows begin high on the page, so the list is what the window shows:
 * the first row sits above 200 px at 1080 tall, at least 16 rows of 2.7 rem lie inside the window at 900 tall, and no placeholder asks for a pick; the preview pane shows an
 * activity from the first paint.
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

/** The rows' tops and bottoms, and the window's height. */
const ROWS = `(() => {
  const rows = [...document.querySelectorAll('#feed-scroll tbody tr[data-row]')];
  return {
    height: window.innerHeight,
    rows: rows.map((row) => { const r = row.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }),
    pick: document.body.textContent.includes('Pick an activity'),
    preview: document.querySelector('#detail-pane .preview') !== null,
  };
})()`;
type Rows = {
  height: number;
  rows: { top: number; bottom: number }[];
  pick: boolean;
  preview: boolean;
};

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the activities page layout in a headless Chromium', () => {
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
    await connect.evaluate(`location.hash = '#/activities'`);
    await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length > 5`);
    await connect.until(`document.querySelector('#detail-pane .preview') !== null`);
  };

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'puts the first row above 200 px at 1920 by 1080, with no placeholder in the preview pane',
    async () => {
      await openAt(1920, 1080);
      const seen = await connect.evaluate<Rows>(ROWS);
      expect(seen.rows[0]?.top).toBeLessThan(200);
      expect(seen.pick).toBe(false);
      expect(seen.preview).toBe(true);
    },
    TIMEOUT_MS
  );

  it(
    'shows at least 16 rows inside the window at 1440 by 900',
    async () => {
      await openAt(1440, 900);
      const seen = await connect.evaluate<Rows>(ROWS);
      const inside = seen.rows.filter((row) => row.bottom <= seen.height).length;
      expect(inside).toBeGreaterThanOrEqual(16);
    },
    TIMEOUT_MS
  );
});
