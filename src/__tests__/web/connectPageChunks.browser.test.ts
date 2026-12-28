/**
 * Scenario: the connect page is built as the deploy builds it and opened on the settings address,
 * on the scripted demo phone, in a 1440 by 900 window. The harness logs every file it serves.
 *
 * Expected behaviour: the page on view is served as its own chunk, and no chunk holding the body
 * drawing or a map style is served before it. Once the page is idle every page script the build wrote
 * has been served exactly once, so a later page change finds its chunk held: a change to the
 * fitness address serves no file at all.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { normaliseFingerprint, proof } from '../../../web/connect/link';
import { EOX_S2CLOUDLESS_TEMPLATE } from '@/features/maps/lib/eoxTemplate';
import { BODY_DRAWINGS } from '@/features/strength/lib/bodyPaths.generated';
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

const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;
const SETTINGS_SHOWN = `document.querySelector('#settings-pane') !== null`;
const STRENGTH_SHOWN = `document.querySelector('#strength') !== null`;
const FITNESS_SHOWN = `(() => {
  const week = document.querySelector('#fitness-week');
  return week !== null && document.querySelector('#fitness-tiles') !== null && /\\d/.test(week.innerText);
})()`;

/** A long path from the body drawing, which only the file that holds the drawing carries. */
function bodyMarker(): string {
  const found = JSON.stringify(BODY_DRAWINGS).match(/M[0-9.\-a-zA-Z ]{60,}/);
  if (!found) throw new Error('the body drawing holds no path to look for');
  return found[0].slice(0, 60);
}

/**
 * The scripts the page asks for when it needs them and not while idle: the dialogs, the map
 * renderer and its styles, and the service worker with its wake script.
 */
const ON_DEMAND =
  /^(CommandPalette|ConnectorExamples|KeysPane|LabelDialog|maplibre|traceStyle|wake|sw)[-.]/;

const chromium = findChromium();

describeWithChromium('the connect page loads each page as its own chunk', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  const scripts = () =>
    readdirSync(page.dir)
      .filter((name) => name.endsWith('.js'))
      .sort();
  const holding = (marker: string) =>
    scripts().filter((name) => readFileSync(join(page.dir, name), 'utf8').includes(marker));

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  const openOnSettings = async (held?: RegExp) => {
    connect = await browser.open(
      demoScript({
        browserFingerprint: BROWSER,
        phoneFingerprint: PHONE,
        phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
      }),
      undefined,
      { width: 1440, height: 900 },
      { hash: '#/settings', ...(held ? { held } : {}) }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
    await connect.until(SETTINGS_SHOWN);
  };

  beforeEach(async () => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'serves no chunk holding the body drawing or a map style before the page on view',
    async () => {
      await openOnSettings();
      const heavy = [...holding(bodyMarker()), ...holding(EOX_S2CLOUDLESS_TEMPLATE)];
      expect(heavy.length).toBeGreaterThan(0);
      const settings = holding('settings-pane');
      expect(settings.length).toBeGreaterThan(0);
      const served = connect.served();
      const shownAt = Math.min(...settings.map((name) => served.indexOf(name)));
      expect(shownAt).toBeGreaterThanOrEqual(0);
      for (const name of heavy) {
        const at = served.indexOf(name);
        expect(at === -1 || at > shownAt).toBe(true);
      }
    },
    TIMEOUT_MS
  );

  it(
    'holds every page chunk once the page is idle, so a page change serves no file',
    async () => {
      await openOnSettings();
      const all = scripts().filter((name) => !ON_DEMAND.test(name));
      await connect.until(
        `performance.getEntriesByType('resource').filter((e) => e.name.endsWith('.js')).length >= ${all.length}`,
        TIMEOUT_MS
      );
      const served = connect.served().filter((name) => name.endsWith('.js'));
      expect([...new Set(served)].sort()).toEqual(all);
      expect(served.filter((name) => ON_DEMAND.test(name))).toEqual([]);
      expect(served).toHaveLength(all.length);

      const before = connect.served();
      await connect.evaluate(`location.hash = '#/fitness'`);
      await connect.until(FITNESS_SHOWN);
      expect(connect.served()).toEqual(before);
    },
    TIMEOUT_MS
  );

  it(
    'keeps the page on view until the next page script arrives, and shows a placeholder only when it is slow',
    async () => {
      await openOnSettings(/^Strength-/);
      // The settings reads draw their own placeholder until they answer, which is not the page change's.
      await connect.until(`document.querySelector('[data-kit="skeleton"]') === null`);
      await connect.evaluate(`location.hash = '#/strength'`);
      expect(
        await connect.evaluate(
          `document.querySelector('#settings-pane') !== null && document.querySelector('[data-kit="skeleton"]') === null`
        )
      ).toBe(true);
      await connect.until(`document.querySelector('[data-kit="skeleton"]') !== null`);
      expect(await connect.evaluate(`document.querySelector('#settings-pane') === null`)).toBe(
        true
      );
      connect.release();
      await connect.until(STRENGTH_SHOWN);
      expect(
        await connect.evaluate(`document.querySelector('[data-kit="skeleton"]') === null`)
      ).toBe(true);
    },
    TIMEOUT_MS
  );
});
