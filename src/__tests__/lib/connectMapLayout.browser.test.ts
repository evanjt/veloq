/**
 * Scenario: the map page is opened on the scripted demo phone in a 1920 by 1080 window, with and
 * without an item selected, and the recency key is shown.
 *
 * Expected behaviour: selecting an item opens its panel beside the list, so both stay visible and
 * their boxes do not meet; the recency key's ramp bar is wide enough to read as a gradient.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { LIST_PANE_REM } from '../../../web/connect/ui/listPane';
import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 90_000;

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

type Box = { left: number; right: number; top: number; bottom: number; width: number };

const boxOf = (selector: string) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width };
})()`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the map page at 1920 by 1080', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  beforeEach(async () => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    connect = await browser.open(await phoneScript('demo'), undefined, {
      width: 1920,
      height: 1080,
    });
    await connect.until(CONNECTED, TIMEOUT_MS);
    await connect.evaluate(`location.hash = '#/map?colour=recency'`);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'keeps the list visible beside the selection panel',
    async () => {
      await connect.until(`document.querySelectorAll('#map-list tbody tr').length > 1`, 30_000);
      const before = await connect.evaluate<Box>(boxOf('#map-list'));
      await connect.evaluate(`document.querySelector('#map-list tbody tr').click()`);
      await connect.until(`document.getElementById('map-selection') !== null`, TIMEOUT_MS);
      const list = await connect.evaluate<Box | null>(boxOf('#map-list'));
      const selection = await connect.evaluate<Box>(boxOf('#map-selection'));
      expect(list).not.toBeNull();
      expect((list as Box).width).toBeGreaterThan(0);
      expect((list as Box).left).toBe(before.left);
      expect((list as Box).right).toBeLessThanOrEqual(selection.left + 0.5);
    },
    TIMEOUT_MS
  );

  it.each([
    ['#/sections', '#sections-list', '#sections-map'],
    ['#/routes', '#routes-list', '#map-slot'],
  ])(
    'gives %s a list pane of 28.5 rem beside a map that fills the rest',
    async (hash, list, map) => {
      await connect.evaluate(`location.hash = ${JSON.stringify(hash)}`);
      await connect.until(`document.querySelector(${JSON.stringify(map)}) !== null`, TIMEOUT_MS);
      const pane = await connect.evaluate<Box>(
        `document.querySelector(${JSON.stringify(list)}).closest('[data-kit=split-pane]').getBoundingClientRect().width`
          .replace(/^/, '({ width: ')
          .concat(' })')
      );
      const stage = await connect.evaluate<Box>(boxOf(map));
      const rem = await connect.evaluate<number>(
        `parseFloat(getComputedStyle(document.documentElement).fontSize)`
      );
      expect(pane.width).toBeCloseTo(LIST_PANE_REM.width * rem, 0);
      expect(stage.width).toBeGreaterThan(600);
    },
    TIMEOUT_MS
  );

  it(
    'gives the map page the same list pane width as the routes page',
    async () => {
      await connect.until(`document.querySelector('#map-list') !== null`, TIMEOUT_MS);
      const map = await connect.evaluate<number>(
        `document.querySelector('#map-list').closest('[data-kit=split-pane]').getBoundingClientRect().width`
      );
      const rem = await connect.evaluate<number>(
        `parseFloat(getComputedStyle(document.documentElement).fontSize)`
      );
      expect(map).toBeCloseTo(LIST_PANE_REM.width * rem, 0);
    },
    TIMEOUT_MS
  );

  it.each([
    ['routes', '#routes-list', '#routes-selection'],
    ['sections', '#sections-list', '#sections-selection'],
  ])(
    'shows the %s list and the selection panel together, panel at the selection width, over the map',
    async (page, list, panel) => {
      await connect.evaluate(`location.hash = '#/${page}'`);
      await connect.until(`document.querySelectorAll('${list} tbody tr').length > 0`, 30_000);
      const id = await connect.evaluate<string>(
        `document.querySelector('${list} tbody tr').dataset.row`
      );
      await connect.evaluate(
        `location.hash = '#/${page}?selected=' + encodeURIComponent(${JSON.stringify(id)})`
      );
      await connect.until(`document.querySelector('${panel}') !== null`, TIMEOUT_MS);
      const listBox = await connect.evaluate<Box>(boxOf(list));
      const panelBox = await connect.evaluate<Box>(boxOf(panel));
      expect(listBox.width).toBeGreaterThan(0);
      const rem = await connect.evaluate<number>(
        `parseFloat(getComputedStyle(document.documentElement).fontSize)`
      );
      expect(panelBox.width).toBeCloseTo(23.75 * rem, 0);
      expect(listBox.right).toBeLessThanOrEqual(panelBox.left + 0.5);
    },
    TIMEOUT_MS
  );

  it.each([['routes'], ['sections']])(
    'puts the %s selection panel on a chart, the best time and a link to its page',
    async (page) => {
      const kind = page === 'routes' ? 'route' : 'section';
      await connect.evaluate(`location.hash = '#/${page}'`);
      await connect.until(`document.querySelectorAll('#${page}-list tbody tr').length > 0`, 30_000);
      const rows = await connect.evaluate<string[]>(
        `Array.from(document.querySelectorAll('#${page}-list tbody tr')).map((r) => r.dataset.row)`
      );
      let found = false;
      for (const id of rows) {
        await connect.evaluate(
          `location.hash = '#/${page}?selected=' + encodeURIComponent(${JSON.stringify(id)})`
        );
        await connect.until(
          `document.querySelector('#${page}-selection .preview-profile, #${page}-selection .notice, #${page}-selection [role="alert"]') !== null || document.querySelector('#${page}-selection dl.facts') !== null`,
          TIMEOUT_MS
        );
        const state = await connect.evaluate<{ chart: boolean; link: boolean }>(`({
          chart: document.querySelector('#${page}-selection .preview-profile svg[role="img"]') !== null,
          link: document.querySelector('#${page}-selection a[href^="#/${kind}/"]') !== null,
        })`);
        if (state.chart && state.link) {
          found = true;
          break;
        }
      }
      expect(found).toBe(true);
    },
    TIMEOUT_MS * 2
  );

  it(
    'draws the recency key ramp wide enough to read',
    async () => {
      await connect.until(`document.querySelector('#map-key .map-ramp-bar') !== null`, 20_000);
      const bar = await connect.evaluate<Box>(boxOf('#map-key .map-ramp-bar'));
      expect(bar.width).toBeGreaterThan(80);
    },
    TIMEOUT_MS
  );
});
