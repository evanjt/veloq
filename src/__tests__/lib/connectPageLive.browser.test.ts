/**
 * Scenario: the live strength session is followed from the linked browser in a 1440 px window,
 * where the reps and weight cells once sized to their headers and clipped a two-figure value.
 *
 * Expected behaviour: every reps and weight input in the session table is wide enough for the
 * value it holds, so the athlete reads back what they typed. The value is measured as text in the
 * input's own font, against the input's width less its padding.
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

const TIMEOUT_MS = 60_000;

const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;
const ROWS = `document.querySelectorAll('#live-sets input[data-cell]').length > 0`;

type Fit = { cell: string; value: string; text: number; inner: number };

/** Every reps and weight input of the session table, with its value's width and its usable width. */
const fitOf = `(() => {
  const out = [];
  for (const input of document.querySelectorAll('#live-sets input[data-cell]')) {
    const style = getComputedStyle(input);
    const probe = document.createElement('span');
    probe.style.position = 'absolute';
    probe.style.whiteSpace = 'pre';
    probe.style.fontFamily = style.fontFamily;
    probe.style.fontSize = style.fontSize;
    probe.style.fontWeight = style.fontWeight;
    probe.style.letterSpacing = style.letterSpacing;
    probe.textContent = input.value;
    document.body.appendChild(probe);
    const text = probe.getBoundingClientRect().width;
    probe.remove();
    const inner =
      input.getBoundingClientRect().width -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight) -
      parseFloat(style.borderLeftWidth) -
      parseFloat(style.borderRightWidth);
    out.push({ cell: input.dataset.cell, value: input.value, text, inner });
  }
  return out;
})()`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the live session table on a 1440 px window in a headless Chromium', () => {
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

  it(
    'fits every reps and weight value in its input at 1440 px',
    async () => {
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
      await connect.evaluate(`location.hash = '#/live'`);
      await connect.until(ROWS, TIMEOUT_MS);

      const fits = await connect.evaluate<Fit[]>(fitOf);
      expect(fits.length).toBeGreaterThan(0);
      expect(fits.filter((fit) => fit.cell === 'reps' && /\d/.test(fit.value))).not.toEqual([]);
      for (const fit of fits) {
        expect([fit.cell, fit.value, fit.text <= fit.inner]).toEqual([fit.cell, fit.value, true]);
      }
    },
    TIMEOUT_MS
  );
});
