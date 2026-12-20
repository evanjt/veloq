/**
 * Scenario: the activity page's map has framed the track, and its container is then resized from
 * 900 to 1600 px wide and back, as a pane opening or the window changing size would.
 *
 * Expected behaviour: once each size has settled, the visible area holds the whole track, and the
 * map can be zoomed out one step from there.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { SHOWN_ACTIVITY } from '../__shared__/connectDemoLibrary';
import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  describeWithChromium,
  findChromium,
  launchConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const chromium = findChromium();

const TIMEOUT_MS = 60_000;

/**
 * Keeps the page's own map and the box its first frame was asked to fit. The renderer is added
 * with the first map, so the hook wraps the map class when the global is set.
 */
const HOOK = `(() => {
  const wrap = (renderer) => {
    const Original = renderer.Map;
    function Hooked(options) {
      const map = new Original(options);
      window.__map = map;
      const fit = map.fitBounds.bind(map);
      map.fitBounds = (bounds, ...rest) => {
        window.__box = bounds;
        return fit(bounds, ...rest);
      };
      return map;
    }
    Hooked.prototype = Original.prototype;
    Object.assign(Hooked, Original);
    renderer.Map = Hooked;
  };
  let value;
  Object.defineProperty(window, 'maplibregl', {
    configurable: true,
    get: () => value,
    set: (renderer) => {
      value = renderer;
      wrap(renderer);
    },
  });
})()`;

const pause = (ms: number) => `new Promise((done) => setTimeout(done, ${ms}))`;

/** Whether the visible area holds the whole box the first frame was asked to fit. */
const HOLDS = `(() => {
  const [[west, south], [east, north]] = window.__map.getBounds().toArray();
  const [[bw, bs], [be, bn]] = window.__box;
  return west <= bw && south <= bs && east >= be && north >= bn;
})()`;

const resizeTo = (width: number) => `(async () => {
  document.querySelector('#activity-map').style.width = '${width}px';
  await ${pause(1_500)};
})()`;

/** Whether the visible area holds the whole box, and whether one step out is allowed. */
const STATE = `(() => {
  const map = window.__map;
  const [[west, south], [east, north]] = map.getBounds().toArray();
  const [[bw, bs], [be, bn]] = window.__box;
  const holds = west <= bw && south <= bs && east >= be && north >= bn;
  const zoom = map.getZoom();
  map.jumpTo({ zoom: zoom - 1 });
  const steppedOut = Math.abs(map.getZoom() - (zoom - 1)) < 1e-6;
  map.jumpTo({ zoom });
  return { holds, steppedOut };
})()`;

describeWithChromium('the activity map after its container is resized', () => {
  it('keeps the whole track in view and allows zooming out at each size', async () => {
    const built = buildPage();
    const browser = await launchConnectBrowser(chromium as string, built.dir);
    let page: ConnectPage | null = null;
    try {
      page = await browser.open(await phoneScript('demo'), 'en', { width: 1920, height: 1080 });
      await page.until(
        `document.querySelector('#status[data-state="connected"]') !== null`,
        TIMEOUT_MS
      );
      await page.evaluate(HOOK);
      await page.evaluate(`location.hash = '#/activity/${SHOWN_ACTIVITY}'`);
      await page.until(`window.__box !== undefined`);
      await page.evaluate(pause(1_500));

      for (const width of [320, 1600, 320]) {
        await page.evaluate(resizeTo(width));
        expect(await page.evaluate(STATE)).toEqual({ holds: true, steppedOut: true });
      }
      expect(page.errors()).toEqual([]);
    } finally {
      await page?.close();
      await browser.close();
      built.remove();
    }
  }, 120_000);
});

describeWithChromium('the activity map on a slow or failing start', () => {
  /** Opens the activity page on the scripted phone and runs `check` against it. */
  async function withActivity(
    change: (script: Awaited<ReturnType<typeof phoneScript>>) => void,
    options: { unanswered?: RegExp },
    check: (page: ConnectPage) => Promise<void>
  ) {
    const built = buildPage();
    const browser = await launchConnectBrowser(chromium as string, built.dir);
    let page: ConnectPage | null = null;
    try {
      const script = await phoneScript('demo');
      change(script);
      page = await browser.open(script, 'en', { width: 1920, height: 1080 }, options);
      await page.until(
        `document.querySelector('#status[data-state="connected"]') !== null`,
        TIMEOUT_MS
      );
      await page.evaluate(HOOK);
      await page.evaluate(`location.hash = '#/activity/${SHOWN_ACTIVITY}'`);
      await check(page);
    } finally {
      await page?.close();
      await browser.close();
      built.remove();
    }
  }

  it('frames the whole track while one basemap source never answers', async () => {
    await withActivity(
      () => undefined,
      { unanswered: /^\/planet$/ },
      async (page) => {
        await page.until(`window.__box !== undefined`, TIMEOUT_MS);
        await page.evaluate(pause(1_500));
        expect(await page.evaluate(HOLDS)).toBe(true);
        expect(Number(await page.evaluate(`window.__map.getZoom()`))).toBeGreaterThan(3);
      }
    );
  }, 120_000);

  it('says a refused track read over the map, and frames the track once a retry is answered', async () => {
    await withActivity(
      (script) => {
        script.refuseFirst = ['geo.track'];
      },
      {},
      async (page) => {
        const notice = `#activity-map [data-read-error] button`;
        await page.until(`document.querySelector('${notice}') !== null`, TIMEOUT_MS);
        await page.evaluate(`document.querySelector('${notice}').click()`);
        await page.until(`window.__box !== undefined`, TIMEOUT_MS);
        await page.evaluate(pause(1_500));
        expect(await page.evaluate(HOLDS)).toBe(true);
        expect(await page.evaluate(`document.querySelector('${notice}')`)).toBeNull();
      }
    );
  }, 120_000);

  it('keeps the whole track in view when the library changes while the map eases', async () => {
    await withActivity(
      () => undefined,
      {},
      async (page) => {
        await page.until(`window.__box !== undefined`, TIMEOUT_MS);
        await page.evaluate(pause(1_000));
        await page.evaluate(
          `window.__fake.channel.onmessage({ data: JSON.stringify({ id: 0, event: 'changed', revision: 99 }) })`
        );
        await page.evaluate(pause(2_500));
        expect(await page.evaluate(HOLDS)).toBe(true);
        expect(Number(await page.evaluate(`window.__map.getZoom()`))).toBeGreaterThan(3);
      }
    );
  }, 120_000);
});
