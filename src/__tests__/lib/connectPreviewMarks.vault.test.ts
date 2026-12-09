/**
 * Scenario: the activities page previews the shown ride, which has a GPS track, in a 1440 by 900
 * window in the light scheme and in the dark one.
 *
 * Expected behaviour: the preview's route line and its start and end marks each read against the
 * panel they sit on, at least 3 to 1, so the route stays visible end to end in both schemes; the
 * marks are no larger than twice the line's width.
 *
 * Runs with `npm run test:vault` where a Chromium is installed, and is skipped elsewhere.
 */

import { normaliseFingerprint, proof } from '../../../web/connect/link';
import { demoScript, SHOWN_ACTIVITY } from '../__shared__/connectDemoLibrary';
import {
  buildPage,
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
const PREVIEWED = `document.querySelector('.preview .preview-track') !== null`;

/** The colours and sizes the preview's track is drawn with, read from the computed style. */
const TRACK_STYLE = `(() => {
  const svg = document.querySelector('.preview .preview-track');
  const parts = {
    line: document.querySelector('.preview .preview-track .thumb-line'),
    start: document.querySelector('.preview .preview-track .thumb-start'),
    end: document.querySelector('.preview .preview-track .thumb-end'),
  };
  let panel = svg;
  while (panel && getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)') panel = panel.parentElement;
  const box = svg.getBoundingClientRect();
  const scale = Math.min(box.width, box.height) / svg.viewBox.baseVal.width;
  const style = getComputedStyle(parts.line);
  return {
    panel: getComputedStyle(panel).backgroundColor,
    line: getComputedStyle(parts.line).stroke,
    lineWidth: parseFloat(style.strokeWidth) * scale,
    start: getComputedStyle(parts.start).stroke,
    startDiameter: parts.start.getBoundingClientRect().width,
    end: getComputedStyle(parts.end).fill,
    endDiameter: parts.end.getBoundingClientRect().width,
  };
})()`;

type Style = {
  panel: string;
  line: string;
  lineWidth: number;
  start: string;
  startDiameter: number;
  end: string;
  endDiameter: number;
};

const channels = (colour: string): [number, number, number] => {
  const [r, g, b] = colour
    .match(/\d+(\.\d+)?/g)
    ?.slice(0, 3)
    .map(Number) ?? [0, 0, 0];
  return [r as number, g as number, b as number];
};

const luminance = (colour: string): number => {
  const [r, g, b] = channels(colour).map((value) => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
};

/** The WCAG contrast ratio of two computed colours. A mark with no paint reads as 1 to 1. */
const contrast = (a: string, b: string): number => {
  if (!a.startsWith('rgb') || /^rgba\(.*, 0\)$/.test(a)) return 1;
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium.each(['light', 'dark'] as const)(
  'the activity preview route in the %s scheme',
  (scheme) => {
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
        { width: 1440, height: 900, scheme }
      );
      await connect.until(CONNECTED, TIMEOUT_MS);
    }, TIMEOUT_MS);

    afterEach(async () => {
      expect(connect.errors()).toEqual([]);
      await browser.close();
    });

    it(
      'draws the line and both marks against the panel',
      async () => {
        await connect.evaluate(
          `location.hash = ${JSON.stringify(`#/activities?id=${SHOWN_ACTIVITY}`)}`
        );
        await connect.until(PREVIEWED, TIMEOUT_MS);
        const style = await connect.evaluate<Style>(TRACK_STYLE);

        expect(contrast(style.line, style.panel)).toBeGreaterThanOrEqual(3);
        expect(contrast(style.start, style.panel)).toBeGreaterThanOrEqual(3);
        expect(contrast(style.end, style.panel)).toBeGreaterThanOrEqual(3);
      },
      TIMEOUT_MS
    );

    it(
      'sizes the marks in proportion to the line',
      async () => {
        await connect.evaluate(
          `location.hash = ${JSON.stringify(`#/activities?id=${SHOWN_ACTIVITY}`)}`
        );
        await connect.until(PREVIEWED, TIMEOUT_MS);
        const style = await connect.evaluate<Style>(TRACK_STYLE);

        expect(style.startDiameter).toBeLessThanOrEqual(style.lineWidth * 2);
        expect(style.endDiameter).toBeLessThanOrEqual(style.lineWidth * 2);
      },
      TIMEOUT_MS
    );
  }
);
