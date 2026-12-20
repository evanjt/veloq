/**
 * Scenario: the strength, exercise and live pages are opened in windows of 1440, 1920 and 2560 px,
 * where the exercise page left a 1280 px gap between its columns, the live page used about a
 * third of the width and the strength page left a blank region under its tables.
 *
 * Expected behaviour: on each page, no more than 15 % of the content area above the fold holds
 * nothing drawn, the strength page's volume chart has the body figure beside it at every width,
 * and every card header on the strength page sits inside a card.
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

const TIMEOUT_MS = 60_000;
const HEIGHT = 1200;
const CELL = 32;
const MOST_BLANK = 0.15;
/** Whitespace narrower than this on every side is a gap between things, not a blank region. */
const NEAR = 48;

const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

/**
 * The share of the content area's cells, above the fold and above the lowest drawn element, that lie
 * more than NEAR px from any drawn element: a window taller than the page is not a blank page. An
 * element is drawn when it holds its own text, or is a graphic, a control or a table row.
 */
const BLANK_SHARE = `(() => {
  const area = document.querySelector('#content');
  const style = getComputedStyle(area);
  const box = area.getBoundingClientRect();
  const left = box.left + parseFloat(style.paddingLeft);
  const right = box.right - parseFloat(style.paddingRight);
  const top = box.top + parseFloat(style.paddingTop);
  const drawn = [];
  const inks = 'svg, canvas, img, input, select, textarea, button, tr, hr, [role="img"]';
  for (const element of area.querySelectorAll('*')) {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (getComputedStyle(element).visibility === 'hidden') continue;
    if (element.closest('svg') && element.tagName !== 'svg') continue;
    const own = [...element.childNodes].some(
      (node) => node.nodeType === 3 && node.textContent.trim() !== ''
    );
    if (own || element.matches(inks)) drawn.push(rect);
  }
  const bottom = Math.min(
    box.bottom,
    window.innerHeight,
    Math.max(...drawn.map((rect) => rect.bottom)) + ${NEAR}
  );
  let blank = 0;
  let total = 0;
  for (let y = top + ${CELL} / 2; y < bottom; y += ${CELL}) {
    for (let x = left + ${CELL} / 2; x < right; x += ${CELL}) {
      total += 1;
      const covered = drawn.some(
        (rect) =>
          x >= rect.left - ${NEAR} &&
          x <= rect.right + ${NEAR} &&
          y >= rect.top - ${NEAR} &&
          y <= rect.bottom + ${NEAR}
      );
      if (!covered) blank += 1;
    }
  }
  return { blank: blank / total, total };
})()`;

const chromium = findChromium();

describeWithChromium('the strength, exercise and live pages on a wide window', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  async function openAt(width: number, hash: string, ready: string) {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    connect = await browser.open(
      demoScript({
        browserFingerprint: BROWSER,
        phoneFingerprint: PHONE,
        phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
      }),
      undefined,
      { width, height: HEIGHT }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
    await connect.evaluate(`location.hash = '${hash}'`);
    await connect.until(ready);
  }

  const pages = [
    [
      '#/strength?period=3m',
      `document.querySelectorAll('#strength-exercises tbody tr').length > 0`,
    ],
    ['#/exercise/0', `document.querySelectorAll('#exercise-sessions tbody tr').length > 0`],
    ['#/live', `document.querySelector('#live-sets-table') !== null`],
  ] as const;

  async function expectFilledAbove(width: number, hash: string, ready: string) {
    await openAt(width, hash, ready);
    // Let charts and fonts settle before the page is measured.
    await connect.evaluate(`new Promise((done) => setTimeout(done, 400))`);
    const { blank, total } = await connect.evaluate<{ blank: number; total: number }>(BLANK_SHARE);
    expect(total).toBeGreaterThan(100);
    expect(blank).toBeLessThanOrEqual(MOST_BLANK);
  }

  describe.each([1920, 2560])('at %i px', (width) => {
    it.each(pages)(
      'leaves at most 15 %% of %s above the fold blank',
      async (hash, ready) => {
        await expectFilledAbove(width, hash, ready);
      },
      TIMEOUT_MS
    );
  });

  it(
    'leaves at most 15 % of the strength page above the fold blank at 1440 px',
    async () => {
      await expectFilledAbove(
        1440,
        '#/strength?period=3m',
        `document.querySelectorAll('#strength-exercises tbody tr').length > 0`
      );
    },
    TIMEOUT_MS
  );

  it(
    'puts every table heading inside a card at 1440 px',
    async () => {
      await openAt(
        1440,
        '#/strength?period=3m',
        `document.querySelectorAll('#strength-exercises tbody tr').length > 0`
      );
      const bare = await connect.evaluate<number>(`[...document.querySelectorAll(
      '#content [data-kit="card-header"]'
    )].filter((header) => header.closest('[data-kit="card"]') === null).length`);
      expect(bare).toBe(0);
    },
    TIMEOUT_MS
  );

  it.each([1440, 1920, 2560])(
    'puts the body figure and the weekly volume chart side by side at %i px',
    async (width) => {
      await openAt(
        width,
        '#/strength?period=3m',
        `document.querySelector('#strength-volume-chart svg') !== null`
      );
      const rects = await connect.evaluate<{ chart: number[]; figure: number[] }>(`(() => {
        const read = (selector) => {
          const r = document.querySelector(selector).getBoundingClientRect();
          return [r.left, r.right, r.top, r.bottom];
        };
        return { chart: read('#strength-volume-chart'), figure: read('.body-figure') };
      })()`);
      const [figureLeft, figureRight, figureTop, figureBottom] = rects.figure as [
        number,
        number,
        number,
        number,
      ];
      const [chartLeft, , chartTop, chartBottom] = rects.chart as [number, number, number, number];
      expect(chartLeft).toBeGreaterThanOrEqual(figureRight);
      expect(Math.max(figureTop, chartTop)).toBeLessThan(Math.min(figureBottom, chartBottom));
      expect(figureLeft).toBeLessThan(chartLeft);
    },
    TIMEOUT_MS
  );
});
