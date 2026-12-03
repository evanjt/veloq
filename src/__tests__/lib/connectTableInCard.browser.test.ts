/**
 * Scenario: a data table with more columns than its card is wide is drawn inside a card, in a
 * 1280 by 800 window.
 *
 * Expected behaviour: the table's own box scrolls sideways inside the card, and the page itself
 * gains no horizontal scroll.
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

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

const MOUNT_TABLE_IN_CARD = `(() => {
  const cells = (tag) =>
    Array.from({ length: 8 }, (_, i) => '<' + tag + ' style="white-space:nowrap;min-width:120px">Column ' + i + '</' + tag + '>').join('');
  const host = document.createElement('div');
  host.innerHTML =
    '<section data-kit="card" id="probe-card" style="width:480px;box-sizing:border-box">' +
    '<div data-kit="table-frame"><div data-kit="table-scroll" id="probe-scroll">' +
    '<table data-kit="table"><thead><tr>' + cells('th') + '</tr></thead>' +
    '<tbody><tr>' + cells('td') + '</tr></tbody></table></div></div></section>';
  document.body.prepend(host);
})()`;

describeWithChromium('a data table inside a card', () => {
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
      { width: 1280, height: 800 }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'scrolls inside the card rather than drawing past its edge',
    async () => {
      await connect.evaluate(MOUNT_TABLE_IN_CARD);
      const [scrolls, pageOverflow, drawnPastCard] = await connect.evaluate<number[]>(`(() => {
        const box = document.querySelector('#probe-scroll');
        const root = document.scrollingElement;
        const card = document.querySelector('#probe-card').getBoundingClientRect();
        const row = box.querySelector('tbody tr').getBoundingClientRect();
        const hit = document.elementFromPoint(card.right + 40, row.top + row.height / 2);
        return [
          box.scrollWidth - box.clientWidth,
          root.scrollWidth - root.clientWidth,
          hit !== null && hit.closest('table') !== null ? 1 : 0,
        ];
      })()`);
      expect(scrolls).toBeGreaterThan(0);
      expect(pageOverflow).toBeLessThanOrEqual(0);
      expect(drawnPastCard).toBe(0);
    },
    TIMEOUT_MS
  );
});
