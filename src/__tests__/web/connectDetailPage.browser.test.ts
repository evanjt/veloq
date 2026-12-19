/**
 * Scenario: a route's page and a section's page are opened on the scripted demo phone in a 1920
 * by 1080 window.
 *
 * Expected behaviour: both are one layout. The header is drawn above a hero row that holds the map
 * beside the primary chart, the map narrower than the chart and kept inside its card; the attempts
 * table starts inside the window with no tab changed; the chart's view switch writes the view into
 * the address; comparing attempts draws no overlay element over the map; nothing is logged as an
 * error.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { normaliseFingerprint, proof } from '../../../web/connect/link';
import { demoScript } from '../__shared__/connectDemoLibrary';
import {
  buildPage,
  describeWithChromium,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 90_000;
const READY_MS = 20_000;

const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

const SIZE = { width: 1920, height: 1080 };

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

const boxOf = (selector: string) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
})()`;

const PAGES = [
  { name: 'route', hash: '#/route/route-0', table: '#route-attempts', inFirstWindow: true },
  // The section page draws its statistics panels between the hero row and the laps tabs.
  { name: 'section', hash: '#/section/section-0', table: '#section-laps', inFirstWindow: false },
];

const chromium = findChromium();

describeWithChromium.each(PAGES)(
  'the $name page at 1920 by 1080',
  ({ hash, table, inFirstWindow }) => {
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
        SIZE
      );
      await connect.until(CONNECTED, TIMEOUT_MS);
      await connect.evaluate(`location.hash = ${JSON.stringify(hash)}`);
    }, TIMEOUT_MS);

    const ready = () =>
      connect.until(
        `document.querySelectorAll('${table} tbody tr[data-row]').length > 3`,
        READY_MS
      );

    afterEach(async () => {
      expect(connect.errors()).toEqual([]);
      await browser.close();
    });

    it(
      'draws the header above a hero row with the map beside the chart, and the attempts below it',
      async () => {
        await ready();
        expect(
          await connect.evaluate<boolean>(`document.querySelector('#detail-header') !== null`)
        ).toBe(true);
        const header = await connect.evaluate<Box>(boxOf('#detail-header'));
        const map = await connect.evaluate<Box>(boxOf('#detail-hero #detail-map'));
        const chart = await connect.evaluate<Box>(boxOf('#detail-hero #detail-chart'));
        expect(header.bottom).toBeLessThanOrEqual(map.top + 0.5);
        expect(map.right).toBeLessThanOrEqual(chart.left + 0.5);
        expect(Math.abs(map.top - chart.top)).toBeLessThanOrEqual(1);
        expect(map.width).toBeLessThan(chart.width);
        expect(map.height).toBeGreaterThanOrEqual(360);
        expect(map.height).toBeLessThanOrEqual(0.42 * SIZE.height + 1);
        expect(
          await connect.evaluate<boolean>(
            `document.querySelector('#detail-hero #detail-chart figure.chart') !== null`
          )
        ).toBe(true);

        const attempts = await connect.evaluate<Box>(boxOf(table));
        expect(attempts.top).toBeGreaterThanOrEqual(map.bottom - 0.5);
        if (inFirstWindow) expect(attempts.top).toBeLessThan(SIZE.height);
        expect(attempts.width).toBeGreaterThanOrEqual(map.width + chart.width - 2);
      },
      TIMEOUT_MS
    );

    it(
      'keeps the map inside its card, so the attempts row is what the pointer reaches',
      async () => {
        await ready();
        const map = await connect.evaluate<Box>(boxOf('#detail-map'));
        const pane = await connect.evaluate<Box>(boxOf('#detail-map .map-pane'));
        expect(pane.left).toBeGreaterThanOrEqual(map.left - 0.5);
        expect(pane.top).toBeGreaterThanOrEqual(map.top - 0.5);
        expect(pane.right).toBeLessThanOrEqual(map.right + 0.5);
        expect(pane.bottom).toBeLessThanOrEqual(map.bottom + 0.5);

        expect(
          await connect.evaluate<boolean>(
            `(() => {
            const row = document.querySelector('${table} tbody tr[data-row]');
            row.scrollIntoView({ block: 'center' });
            const r = row.getBoundingClientRect();
            const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return at !== null && row.contains(at);
          })()`
          )
        ).toBe(true);
      },
      TIMEOUT_MS
    );

    it(
      'writes the chart view into the address when it is switched',
      async () => {
        await ready();
        await connect.evaluate(
          `[...document.querySelectorAll('#detail-chart [data-kit=segmented] button')].find((b) => b.getAttribute('aria-checked') !== 'true' && /spread/i.test(b.textContent)).click()`
        );
        await connect.until(`location.hash.includes('view=spread')`);
        await connect.until(
          `document.querySelector('#detail-chart figure.chart .mark-bar') !== null`
        );
      },
      TIMEOUT_MS
    );

    it(
      'draws compared attempts as map layers and no overlay element',
      async () => {
        await ready();
        const click = (at: number, ctrlKey: boolean) =>
          connect.evaluate(
            `document.querySelectorAll('${table} tbody tr[data-row]')[${at}].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: ${ctrlKey} }))`
          );
        await click(0, false);
        await click(1, true);
        await connect.until(
          `document.querySelectorAll('${table} tr[aria-selected="true"]').length === 2`
        );
        expect(
          await connect.evaluate<boolean>(`document.querySelector('#compare-overlay') === null`)
        ).toBe(true);
      },
      TIMEOUT_MS
    );
  }
);
