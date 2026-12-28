/**
 * Scenario: on the demo phone the athlete selects two strength exercises on the strength page and
 * chooses Compare from the bulk bar.
 *
 * Expected behaviour: the address opens the exercises compare view naming both exercises; each
 * exercise is a dot per session on the one chart of the figure the address names, in one colour per
 * exercise; the sessions table holds both exercises' sessions in date order, newest first, with the
 * exercise named on each row; and no read fails.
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

const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

const BENCH = '0';
const SQUAT = '28';

const chromium = findChromium();

describeWithChromium('the exercises compare view on the demo phone', () => {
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

  it(
    'compares two exercises picked on the strength page, one line each and the sessions in date order',
    async () => {
      await connect.evaluate(`location.hash = '#/strength'`);
      await connect.until(
        `document.querySelector('#strength-exercises tbody tr[data-row="${BENCH}"]') !== null`,
        TIMEOUT_MS
      );
      await connect.evaluate(
        `document.querySelector('#strength-exercises tbody tr[data-row="${BENCH}"]').click()`
      );
      await connect.evaluate(
        `document.querySelector('#strength-exercises tbody tr[data-row="${SQUAT}"]').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`
      );
      await connect.until(
        `[...document.querySelectorAll('[data-kit=table-bulk] a')].some((b) => b.textContent === 'Compare')`,
        TIMEOUT_MS
      );
      await connect.evaluate(
        `[...document.querySelectorAll('[data-kit=table-bulk] a')].find((b) => b.textContent === 'Compare').click()`
      );

      await connect.until(
        `document.querySelector('#compare-page[data-compare-kind="exercises"]') !== null`,
        TIMEOUT_MS
      );
      await connect.until(
        `document.querySelectorAll('#compare-chart circle.mark-dot').length > 0`,
        TIMEOUT_MS
      );

      const compared = await connect.evaluate<string[]>(
        `[...document.querySelectorAll('#compare-swatches li[data-compared]')].map((li) => li.dataset.compared).sort()`
      );
      expect(compared).toEqual([BENCH, SQUAT]);

      const fills = await connect.evaluate<string[]>(
        `[...document.querySelectorAll('#compare-chart circle.mark-dot')].map((dot) => dot.getAttribute('fill'))`
      );
      expect(new Set(fills).size).toBe(2);

      const sessions = await connect.evaluate<{ key: string; date: string; exercise: string }[]>(
        `[...document.querySelectorAll('#exercise-compare-sessions tbody tr[data-row]')].map((row) => ({
          key: row.dataset.row,
          date: row.children[0].textContent,
          exercise: row.children[1].textContent,
        }))`
      );
      expect(new Set(sessions.map((row) => row.exercise))).toEqual(
        new Set(['Bench press', 'Back squat'])
      );
      const dates = sessions.map((row) => row.date);
      const months = 'Jan Feb Mar Apr May Jun Jul Aug Sept Oct Nov Dec'.split(' ');
      const stamps = dates.map((label) => {
        const [day, month, year] = label.split(' ');
        return Date.UTC(Number(year), months.indexOf(month), Number(day));
      });
      expect(stamps).not.toContain(NaN);
      expect(stamps).toEqual([...stamps].sort((a, b) => b - a));

      expect(
        await connect.evaluate<number>(`document.querySelectorAll('[data-read-error]').length`)
      ).toBe(0);
    },
    TIMEOUT_MS
  );
});
