/**
 * Scenario: the page opens on a screen that draws no map, moves to the map screen, then to the
 * routes list and back.
 *
 * Expected behaviour: the map renderer's script and stylesheet are fetched when the first map
 * is on a screen, not before, the map draws, and neither file is fetched a second time.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

const TIMEOUT_MS = 60_000;

/** How many times each renderer file has been requested so far. */
const FETCHED = `(() => {
  const names = performance.getEntriesByType('resource').map((entry) => entry.name);
  return {
    script: names.filter((name) => /\\/maplibre-[^/]*\\.js$/.test(name)).length,
    stylesheet: names.filter((name) => /\\/maplibre-[^/]*\\.css$/.test(name)).length,
  };
})()`;

describeWithChromium('the map renderer', () => {
  it('is fetched once, when the first map is shown', async () => {
    const built = buildPage();
    const browser = await launchConnectBrowser(chromium as string, built.dir);
    let page: ConnectPage | null = null;
    try {
      page = await browser.open(await phoneScript('demo'), 'en', { width: 1280, height: 800 });
      await page.evaluate(`location.hash = '#/settings'`);
      await page.until(
        `document.querySelector('#status[data-state="connected"]') !== null`,
        TIMEOUT_MS
      );
      await page.evaluate(`new Promise((done) => setTimeout(done, 1_000))`);
      expect(await page.evaluate(FETCHED)).toEqual({ script: 0, stylesheet: 0 });

      await page.evaluate(`location.hash = '#/map'`);
      await page.until(
        `document.querySelector('#map-screen .maplibregl-canvas') !== null`,
        TIMEOUT_MS
      );
      expect(await page.evaluate(FETCHED)).toEqual({ script: 1, stylesheet: 1 });

      await page.evaluate(`location.hash = '#/routes'`);
      await page.evaluate(`new Promise((done) => setTimeout(done, 1_000))`);
      await page.evaluate(`location.hash = '#/map'`);
      await page.until(
        `document.querySelector('#map-screen .maplibregl-canvas') !== null`,
        TIMEOUT_MS
      );
      expect(await page.evaluate(FETCHED)).toEqual({ script: 1, stylesheet: 1 });
      expect(page.errors()).toEqual([]);
    } finally {
      await page?.close();
      await browser.close();
      built.remove();
    }
  }, 120_000);
});
