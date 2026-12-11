/**
 * Scenario: the settings thresholds pane is opened on the scripted demo phone in a 1440 by 900
 * window, where its figure inputs were too narrow for a whole value, its tables ran wider than
 * the pane, and the reset button sat in the source cell beside the source's words.
 *
 * Expected behaviour: each figure input is at least 5 rem wide and holds its whole value; every
 * table fits inside the settings pane; the pane reaches the pane's right edge rather than leaving
 * its second column empty; the reset button is in its own trailing cell, inside the window; the
 * search field and the section list share the left column, with the pane beside them from the
 * top of the page.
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

const TIMEOUT_MS = 90_000;
const SIZE = { width: 1440, height: 900 };
const EDGE_TOLERANCE = 24;

const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

type Measures = {
  rem: number;
  ftp: { width: number; scrollWidth: number; clientWidth: number };
  tables: { id: string; width: number }[];
  paneWidth: number;
  paneRight: number;
  paneLeft: number;
  paneTop: number;
  thresholdsRight: number;
  field: { top: number; right: number };
  listRight: number;
  clear: { inViewport: boolean; inSourceCell: boolean; right: number; left: number };
  cellWords: string;
  buttonWords: string;
  windowWidth: number;
};

const measuresOf = `(() => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const ftp = document.querySelector('#threshold-Ride-ftp');
  const pane = document.querySelector('#settings-pane').getBoundingClientRect();
  const thresholds = document.querySelector('#thresholds-pane').getBoundingClientRect();
  const clear = document.querySelector('#threshold-clear-Run-maxHr');
  const clearBox = clear ? clear.getBoundingClientRect() : { left: 0, right: 0 };
  const field = document.querySelector('#settings-search').closest('[data-kit="field"]').getBoundingClientRect();
  const list = document.querySelector('#settings-list').getBoundingClientRect();
  return {
    rem,
    ftp: { width: ftp.getBoundingClientRect().width, scrollWidth: ftp.scrollWidth, clientWidth: ftp.clientWidth },
    tables: [...document.querySelectorAll('[id^="settings-thresholds-"], [id^="settings-zones-"], [id^="settings-power-zones-"]')].map((table) => ({
      id: table.id,
      width: table.getBoundingClientRect().width,
    })),
    paneWidth: pane.width,
    paneRight: pane.right,
    paneLeft: pane.left,
    paneTop: pane.top,
    field: { top: field.top, right: field.right },
    listRight: list.right,
    thresholdsRight: thresholds.right,
    clear: {
      inViewport: clear !== null && clearBox.left >= 0 && clearBox.right <= window.innerWidth,
      inSourceCell: clear !== null && clear.closest('.settings-source') !== null,
      left: clearBox.left,
      right: clearBox.right,
    },
    cellWords: clear === null ? '' : clear.closest('td').textContent.trim(),
    buttonWords: clear === null ? '' : clear.textContent.trim(),
    windowWidth: window.innerWidth,
  };
})()`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the settings thresholds pane on a 1440 by 900 window', () => {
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
    await connect.evaluate(`location.hash = '#/settings/thresholds-settings'`);
    await connect.until(
      `document.querySelector('#threshold-clear-Run-maxHr') !== null`,
      TIMEOUT_MS
    );
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'shows each figure whole in an input at least five rems wide',
    async () => {
      const measured = await connect.evaluate<Measures>(measuresOf);
      expect(measured.ftp.scrollWidth).toBeLessThanOrEqual(measured.ftp.clientWidth);
      expect(measured.ftp.clientWidth).toBeGreaterThanOrEqual(5 * measured.rem);
    },
    TIMEOUT_MS
  );

  it(
    'keeps every table inside the settings pane, with the pane filled to its right edge',
    async () => {
      const measured = await connect.evaluate<Measures>(measuresOf);
      expect(measured.tables.length).toBeGreaterThan(0);
      for (const table of measured.tables) {
        expect(table.width).toBeLessThanOrEqual(measured.paneWidth + 1);
      }
      expect(measured.paneRight - measured.thresholdsRight).toBeLessThanOrEqual(EDGE_TOLERANCE);
    },
    TIMEOUT_MS
  );

  it(
    'sets the search field and the section list in the left column, the pane beside them',
    async () => {
      const measured = await connect.evaluate<Measures>(measuresOf);
      expect(measured.field.right).toBeLessThanOrEqual(measured.paneLeft + 1);
      expect(measured.listRight).toBeLessThanOrEqual(measured.paneLeft + 1);
      expect(measured.paneTop - measured.field.top).toBeLessThanOrEqual(EDGE_TOLERANCE);
    },
    TIMEOUT_MS
  );

  it(
    'puts the reset button in a cell of its own inside the window, not in the source cell',
    async () => {
      const measured = await connect.evaluate<Measures>(measuresOf);
      expect(measured.clear.inViewport).toBe(true);
      expect(measured.clear.inSourceCell).toBe(false);
      expect(measured.cellWords).toBe(measured.buttonWords);
    },
    TIMEOUT_MS
  );
});
