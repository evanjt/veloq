/**
 * Scenario: the connect page is opened on the scripted demo phone and sent to
 * the insights page, in a 1600 by 1000 window.
 *
 * Expected behaviour: the page draws a grid of insight cards grouped by
 * category, with links to the fitness, sections and routes pages, and the
 * planned events of the coming fortnight. A click on a card's title opens the
 * card in a drawer beside the grid with its history chart and method, and the
 * address keeps the choice. The fitness page no longer carries the insight
 * cards.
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
/** One list of cards on the page: their widths in rem, the tracks it has, and each row's cards. */
type CardList = {
  widths: number[];
  tracks: number;
  perRow: number[];
  heightsPerRow: number[];
};

const count = (selector: string) => `document.querySelectorAll(${JSON.stringify(selector)}).length`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the connect insights page in a headless Chromium', () => {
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
      { width: 1600, height: 1000 }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'draws grouped cards and the next planned workout, and opens a card in a drawer with its chart',
    async () => {
      await connect.evaluate(`location.hash = '#/insights'`);
      await connect.until(`${count('#insight-cards article')} > 0`, TIMEOUT_MS);
      expect(await connect.evaluate(count('#insight-cards [data-group]'))).toBeGreaterThan(0);
      expect(await connect.evaluate(`document.getElementById('insights-today') === null`)).toBe(
        true
      );
      expect(await connect.evaluate(count('#insights-links a'))).toBe(1);
      await connect.until(
        `document.querySelector('#insights-next-planned a[href^="#/calendar/"]') !== null`,
        TIMEOUT_MS
      );
      expect(await connect.evaluate(`document.getElementById('insight-drawer') === null`)).toBe(
        true
      );

      await connect.evaluate(
        `document.querySelector('#insight-cards article[data-history] button[data-kit=title-button]')?.click()`
      );
      await connect.until(`document.querySelector('#insight-drawer svg') !== null`);
      expect(await connect.evaluate(`location.hash.includes('card=')`)).toBe(true);
      expect(
        await connect.evaluate(
          `document.querySelector('#insight-drawer details, #insight-drawer .method') !== null`
        )
      ).toBe(true);

      await connect.evaluate(
        `document.querySelector('#insight-drawer button[data-action=close]')?.click()`
      );
      await connect.until(`document.getElementById('insight-drawer') === null`);
      expect(await connect.evaluate(`location.hash.includes('card=')`)).toBe(false);
    },
    TIMEOUT_MS
  );

  it(
    'keeps the insight cards off the fitness page',
    async () => {
      await connect.evaluate(`location.hash = '#/fitness'`);
      await connect.until(`document.getElementById('fitness-page') !== null`, TIMEOUT_MS);
      expect(await connect.evaluate(`document.getElementById('insight-cards') === null`)).toBe(
        true
      );
    },
    TIMEOUT_MS
  );
});

describeWithChromium('the insights page with the settings read unanswered', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  afterEach(async () => {
    await browser.close();
  });

  it(
    'draws the cards while settings.get is held',
    async () => {
      browser = await launchConnectBrowser(chromium as string, page.dir);
      const script = demoScript({
        browserFingerprint: BROWSER,
        phoneFingerprint: PHONE,
        phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
      });
      const connect = await browser.open({ ...script, silent: ['settings.get'] }, undefined, {
        width: 1600,
        height: 1000,
      });
      await connect.until(CONNECTED, TIMEOUT_MS);
      await connect.evaluate(`location.hash = '#/insights'`);
      // Well inside the 30 s a held reply takes to time out.
      await connect.until(`${count('#insight-cards article')} > 0`, 10_000);
    },
    TIMEOUT_MS
  );
});

describeWithChromium('the insight cards on a 2560 by 1600 screen', () => {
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
      { width: 2560, height: 1600 }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'lays cards 17.5 to 22.5 rem wide, equal in height within a row, with no empty track before a short last row',
    async () => {
      await connect.evaluate(`location.hash = '#/insights'`);
      await connect.until(`${count('#insight-cards article')} > 0`, TIMEOUT_MS);

      const layout = await connect.evaluate<CardList[]>(`(() => {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        const lists = [...document.querySelectorAll('#insight-cards ul')];
        return lists.map((list) => {
          const cards = [...list.querySelectorAll(':scope > li > article')];
          const rows = new Map();
          for (const card of cards) {
            const top = Math.round(card.getBoundingClientRect().top);
            rows.set(top, [...(rows.get(top) ?? []), card]);
          }
          const ordered = [...rows.values()];
          return {
            widths: cards.map((card) => card.getBoundingClientRect().width / rem),
            tracks: getComputedStyle(list).gridTemplateColumns.split(' ').length,
            perRow: ordered.map((row) => row.length),
            heightsPerRow: ordered.map((row) => new Set(row.map((card) => Math.round(card.getBoundingClientRect().height))).size),
          };
        });
      })()`);

      expect(layout.length).toBeGreaterThan(0);
      for (const list of layout) {
        for (const width of list.widths) {
          expect(width).toBeGreaterThanOrEqual(17.5 - 0.01);
          expect(width).toBeLessThanOrEqual(22.5 + 0.01);
        }
        expect(list.heightsPerRow.every((count) => count === 1)).toBe(true);
        const full = list.perRow.slice(0, -1);
        expect(full.every((count) => count === list.tracks)).toBe(true);
        expect(list.perRow.at(-1) ?? 0).toBeLessThanOrEqual(list.tracks);
      }
      expect(
        await connect.evaluate(`document.querySelectorAll('#fitness-tiles, #form-now').length`)
      ).toBe(0);
    },
    TIMEOUT_MS
  );
});
