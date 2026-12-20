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
import { SHOWN_ACTIVITY } from '../__shared__/connectDemoLibrary';
import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  describeWithChromium,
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
      await connect.until(`document.getElementById('map-selection') !== null`);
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
      await connect.until(`document.querySelector(${JSON.stringify(map)}) !== null`);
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
      await connect.until(`document.querySelector('#map-list') !== null`);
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
      await connect.until(`document.querySelector('${panel}') !== null`);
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

  describe('the Layers panel', () => {
    const PAGES = [
      ['activity', `#/activity/${SHOWN_ACTIVITY}`, '#activity-map'],
      ['routes', '#/routes', '#routes-page'],
      ['sections', '#/sections', '#sections-page'],
      ['map', '#/map', '#map-stage'],
    ] as const;

    const open = async (hash: string, host: string) => {
      await connect.evaluate(`location.hash = ${JSON.stringify(hash)}`);
      await connect.until(
        `document.querySelector(${JSON.stringify(`${host} #map-layers button[aria-expanded]`)}) !== null`,
        TIMEOUT_MS
      );
      await connect.evaluate(
        `document.querySelector(${JSON.stringify(`${host} #map-layers button[aria-expanded]`)}).click()`
      );
      await connect.until(
        `document.querySelector(${JSON.stringify(`${host} #map-layers [data-group="base"]`)}) !== null`,
        TIMEOUT_MS
      );
    };

    it.each(PAGES)(
      'offers a base map choice on the %s page, and Satellite changes the style',
      async (_name, hash, host) => {
        await open(hash, host);
        const credit = `document.querySelector(${JSON.stringify(`${host} .map-attribution`)}).textContent`;
        const before = await connect.evaluate<string>(credit);
        await connect.evaluate(`(() => {
          const group = document.querySelector(${JSON.stringify(`${host} #map-layers [data-group="base"]`)});
          Array.from(group.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Satellite').click();
        })()`);
        await connect.until(`${credit} !== ${JSON.stringify(before)}`);
        expect(await connect.evaluate<string>(credit)).not.toBe(before);
      },
      TIMEOUT_MS
    );

    it.each(PAGES)(
      'puts zoom, fit, north and a scale on the %s page, and zoom in raises the zoom',
      async (_name, hash, host) => {
        await open(hash, host);
        const control = (name: string) =>
          JSON.stringify(`${host} .map-cluster [data-action="${name}"]`);
        for (const name of ['zoom-in', 'zoom-out', 'fit', 'reset-north']) {
          expect(
            await connect.evaluate<boolean>(`document.querySelector(${control(name)}) !== null`)
          ).toBe(true);
        }
        await connect.until(
          `document.querySelector(${JSON.stringify(`${host} .map-pane .map-scale`)}) !== null`,
          TIMEOUT_MS
        );
        const zoom = `Number(document.querySelector(${JSON.stringify(`${host} .map-pane`)}).dataset.zoom)`;
        await connect.until(`${zoom} >= 0`);
        const before = await connect.evaluate<number>(zoom);
        await connect.evaluate(`document.querySelector(${control('zoom-in')}).click()`);
        await connect.until(`${zoom} > ${before}`);
      },
      TIMEOUT_MS
    );

    it.each(PAGES)(
      'keeps every control on the %s page clear of the attribution, panel open or shut',
      async (_name, hash, host) => {
        await open(hash, host);
        const meets = await connect.evaluate<boolean>(`(() => {
          const host = document.querySelector(${JSON.stringify(host)});
          const credit = host.querySelector('.map-attribution').getBoundingClientRect();
          return Array.from(host.querySelectorAll('.map-float, #map-colour-key, .map-cluster, .map-scale')).some((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.left < credit.right && credit.left < r.right && r.top < credit.bottom && credit.top < r.bottom;
          });
        })()`);
        expect(meets).toBe(false);
      },
      TIMEOUT_MS
    );

    it.each(PAGES)(
      'places Layers in the bottom-right corner above the %s page control cluster',
      async (_name, hash, host) => {
        await open(hash, host);
        const placed = await connect.evaluate<{ gap: number; edge: number }>(`(() => {
          const host = document.querySelector(${JSON.stringify(host)});
          const layers = host.querySelector('#map-layers').getBoundingClientRect();
          const cluster = host.querySelector('.map-cluster').getBoundingClientRect();
          return {
            gap: cluster.top - layers.bottom,
            edge: Math.abs(cluster.right - layers.right)
          };
        })()`);
        expect(placed.gap).toBeGreaterThanOrEqual(0);
        expect(placed.edge).toBeLessThanOrEqual(1);
        expect(placed.gap).toBeLessThanOrEqual(24);
      },
      TIMEOUT_MS
    );

    it.each(PAGES)(
      'fits every Satellite segment on the %s page without clipping',
      async (_name, hash, host) => {
        await open(hash, host);
        const clipped = await connect.evaluate<string[]>(`Array.from(
          document.querySelectorAll(${JSON.stringify(`${host} #map-layers [data-group="base"] button`)})
        ).filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent)`);
        expect(clipped).toEqual([]);
      },
      TIMEOUT_MS
    );

    it(
      'gives each layer of the map page one toggle, with its own swatch',
      async () => {
        await open('#/map', '#map-stage');
        const counts = await connect.evaluate<Record<string, number>>(`(() => {
          const out = {};
          // A chip that is on draws a check mark before its name, which is not part of the name.
          const name = (b) => Array.from(b.childNodes)
            .filter((n) => !(n instanceof Element && n.matches('[data-kit=chip-mark]')))
            .map((n) => n.textContent)
            .join('')
            .trim();
          for (const layer of ['Activities', 'Heatmap', 'Routes', 'Sections']) {
            out[layer] = Array.from(document.querySelectorAll('#map-stage button, #map-stage [role=switch]'))
              .filter((b) => name(b) === layer).length;
          }
          return out;
        })()`);
        expect(counts).toEqual({ Activities: 1, Heatmap: 1, Routes: 1, Sections: 1 });
        expect(
          await connect.evaluate(`document.querySelector('#map-legend button') === null`)
        ).toBe(true);
      },
      TIMEOUT_MS
    );

    it(
      'draws a key with values on the activity map once Grade is chosen',
      async () => {
        await open(`#/activity/${SHOWN_ACTIVITY}`, '#activity-map');
        expect(await connect.evaluate(`document.querySelector('#map-colour-key') === null`)).toBe(
          true
        );
        await connect.until(
          `document.querySelector('#activity-map #map-layers [data-group="colour"]') !== null`,
          TIMEOUT_MS
        );
        await connect.evaluate(`(() => {
          const group = document.querySelector('#activity-map #map-layers [data-group="colour"]');
          Array.from(group.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Grade').click();
        })()`);
        await connect.until(`document.querySelector('#map-colour-key li') !== null`);
        const items = await connect.evaluate<string[]>(
          `Array.from(document.querySelectorAll('#map-colour-key li')).map((li) => li.textContent.trim())`
        );
        expect(items.length).toBe(7);
        expect(items[0]).toContain('10');
      },
      TIMEOUT_MS
    );
  });
});
