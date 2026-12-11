/**
 * Scenario: the activities page is opened on the scripted demo phone at 1440 by 900 and at
 * 1920 by 1080, and the preview's primary action is read in the light and the dark scheme.
 *
 * Expected behaviour: the rows begin high on the page, so the list is what the window shows:
 * the first row sits above 200 px at 1080 tall, at least 20 rows lie inside the window at 900
 * tall, each as tall as a Routes row, and no placeholder asks for a pick; the preview pane shows
 * an activity from the first paint. The preview's primary action is a filled button whose label
 * takes the button's colour and reads at 4.5:1 or better on its fill.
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
  type Viewport,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 60_000;

const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);
const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

/** The label and fill colours of the first element `selector` names, or null when none is drawn. */
const paintOf = (selector: string) =>
  `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const style = getComputedStyle(element);
    return { text: style.color, fill: style.backgroundColor };
  })()`;
const PREVIEW_LINK = paintOf('#detail-pane a[data-kit="button"][data-variant="primary"]');
const PRIMARY_BUTTON = paintOf('button[data-kit="button"][data-variant="primary"]');
type Paint = { text: string | null; fill: string | null } | null;

/** The WCAG contrast of two `rgb()` or `rgba()` colours, as the browser serialises them. */
function contrast(a: string, b: string): number {
  const luminance = (colour: string) => {
    const [r, g, bl] = colour
      .match(/\d+(\.\d+)?/g)!
      .slice(0, 3)
      .map((channel) => {
        const value = Number(channel) / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

/** The rows' tops and bottoms, and the window's height. */
const ROWS = `(() => {
  const rows = [...document.querySelectorAll('#feed-scroll tbody tr[data-row]')];
  return {
    height: window.innerHeight,
    rows: rows.map((row) => { const r = row.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }),
    pick: document.body.textContent.includes('Pick an activity'),
    preview: document.querySelector('#detail-pane .preview') !== null,
  };
})()`;
type Rows = {
  height: number;
  rows: { top: number; bottom: number }[];
  pick: boolean;
  preview: boolean;
};

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the activities page layout in a headless Chromium', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  const openAt = async (width: number, height: number, scheme?: Viewport['scheme']) => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    connect = await browser.open(
      demoScript({
        browserFingerprint: BROWSER,
        phoneFingerprint: PHONE,
        phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
      }),
      undefined,
      scheme === undefined ? { width, height } : { width, height, scheme }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
    await connect.evaluate(`location.hash = '#/activities'`);
    await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length > 5`);
    await connect.until(`document.querySelector('#detail-pane .preview') !== null`);
  };

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'puts the first row above 200 px at 1920 by 1080, with no placeholder in the preview pane',
    async () => {
      await openAt(1920, 1080);
      const seen = await connect.evaluate<Rows>(ROWS);
      expect(seen.rows[0]?.top).toBeLessThan(200);
      expect(seen.pick).toBe(false);
      expect(seen.preview).toBe(true);
    },
    TIMEOUT_MS
  );

  it(
    'shows at least 20 rows inside the window at 1440 by 900, each as tall as a Routes row',
    async () => {
      await openAt(1440, 900);
      const seen = await connect.evaluate<Rows>(ROWS);
      const inside = seen.rows.filter((row) => row.bottom <= seen.height).length;
      expect(inside).toBeGreaterThanOrEqual(20);
      const activityRow = seen.rows[0]!.bottom - seen.rows[0]!.top;

      await connect.evaluate(`location.hash = '#/routes'`);
      await connect.until(`document.querySelector('#routes-list tbody tr[data-row]') !== null`);
      const routeRow = await connect.evaluate<number>(
        `document.querySelector('#routes-list tbody tr[data-row]').getBoundingClientRect().height`
      );
      expect(activityRow).toBe(routeRow);
    },
    TIMEOUT_MS
  );

  it.each(['light', 'dark'] as const)(
    "draws the preview's primary action in the button colours, readable on its fill, in the %s scheme",
    async (scheme) => {
      await openAt(1440, 900, scheme);
      await connect.evaluate(`document.querySelector('#feed-scroll tbody tr[data-row]').click()`);
      await connect.until(`${PREVIEW_LINK} !== null`);
      const link = await connect.evaluate<Paint>(PREVIEW_LINK);

      // The import and export screen draws a primary button at rest, the kit's own, in the same scheme.
      await connect.evaluate(`location.hash = '#/settings/import-export'`);
      await connect.until(`${PRIMARY_BUTTON} !== null`);
      const button = await connect.evaluate<Paint>(PRIMARY_BUTTON);

      expect(link).not.toBeNull();
      expect(button).not.toBeNull();
      expect(link?.text).toBe(button?.text);
      expect(link?.fill).toBe(button?.fill);
      expect(contrast(link?.text ?? '', link?.fill ?? '')).toBeGreaterThanOrEqual(4.5);
    },
    TIMEOUT_MS
  );
});
