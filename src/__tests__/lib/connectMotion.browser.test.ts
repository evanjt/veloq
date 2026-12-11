/**
 * Scenario: the connect page is opened on the scripted demo phone, once with motion allowed and
 * once with reduced motion asked for, and the shared controls' computed transitions are read.
 *
 * Expected behaviour: a button, a table row, a chip, a tab and a nav link change state over the
 * state duration, an opening menu fades over the open duration, and with reduced motion the
 * skeleton and progress animations compute no duration while overlays keep their fade only.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { normaliseFingerprint, proof } from '../../../web/connect/link';
import { durationTokens } from '../../theme/tokens.generated';
import { SHOWN_ACTIVITY, demoScript } from '../__shared__/connectDemoLibrary';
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
const STATE = `${durationTokens['duration-quick'] / 1000}s`;
const OPEN_MS = durationTokens['duration-quick'];

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the connect page moves from one block of motion tokens', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  async function open(reducedMotion: boolean) {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    connect = await browser.open(
      demoScript({
        browserFingerprint: BROWSER,
        phoneFingerprint: PHONE,
        phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
      }),
      undefined,
      { width: 1600, height: 1000, reducedMotion }
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
  }

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  const duration = (selector: string) =>
    connect.evaluate<string | null>(
      `(() => {
        const node = document.querySelector(${JSON.stringify(selector)});
        return node === null ? null : getComputedStyle(node).transitionDuration.split(',')[0].trim();
      })()`
    );

  it(
    'changes a button, a row, a chip, a tab and a nav link over the state duration',
    async () => {
      await open(false);
      await connect.evaluate(`location.hash = '#/activities'`);
      await connect.until(
        `document.querySelector("[data-kit='table'] tbody tr") !== null`,
        TIMEOUT_MS
      );
      for (const selector of [
        "[data-kit='button']",
        "[data-kit='table'] tbody tr",
        "[data-kit='chip']",
        '#rail a',
      ]) {
        expect([selector, await duration(selector)]).toEqual([selector, STATE]);
      }
      await connect.evaluate(`location.hash = '#/activity/${SHOWN_ACTIVITY}'`);
      await connect.until(
        `document.querySelector("[data-kit='tabs'] [role='tab']") !== null`,
        TIMEOUT_MS
      );
      expect(await duration("[data-kit='tabs'] [role='tab']")).toBe(STATE);
    },
    TIMEOUT_MS
  );

  it(
    'opens the account popover with the open duration',
    async () => {
      await open(false);
      const seen = await connect.evaluate<string>(
        `new Promise((resolve) => {
          const watch = new MutationObserver(() => {
            const menu = document.querySelector('.mantine-Popover-dropdown');
            const value = menu && menu.style.transitionDuration;
            if (value) { watch.disconnect(); resolve(value); }
          });
          watch.observe(document.body, { subtree: true, childList: true, attributes: true });
          document.querySelector('#account [aria-expanded]').click();
        })`
      );
      expect(seen).toBe(`${OPEN_MS}ms`);
    },
    TIMEOUT_MS
  );

  it(
    'stops the pulse and the sweep under reduced motion',
    async () => {
      await open(true);
      const stopped = await connect.evaluate<boolean>(
        `getComputedStyle(document.documentElement).getPropertyValue('--motion-pulse-duration').trim() === '0s' &&
         getComputedStyle(document.documentElement).getPropertyValue('--motion-loop-duration').trim() === '0s'`
      );
      expect(stopped).toBe(true);
    },
    TIMEOUT_MS
  );
});
