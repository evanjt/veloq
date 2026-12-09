/**
 * Scenario: the link pane under settings is opened on the scripted demo phone, with direct
 * connection off as a fresh browser keeps it.
 *
 * Expected behaviour: the address field and the only-direct switch are disabled while the first
 * switch is off; turning it on enables both; an address that does not parse shows the refusal and
 * one that parses clears it; only-direct goes off again when the first switch does.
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
const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the link pane in settings', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  const read = (id: string, field: 'disabled' | 'checked' | 'value') =>
    connect.evaluate<boolean | string>(`document.querySelector('#${id}').${field}`);
  const click = (id: string) => connect.evaluate(`document.querySelector('#${id}').click()`);

  /** Types `text` into a controlled input as the browser's own value setter and input event do. */
  const fill = (id: string, text: string) =>
    connect.evaluate(`(() => {
      const input = document.querySelector('#${id}');
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);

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
      })
    );
    await connect.until(CONNECTED, TIMEOUT_MS);
    await connect.evaluate(`location.hash = '#/settings/link-settings'`);
    await connect.until(`document.querySelector('#link-direct') !== null`, TIMEOUT_MS);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'leaves the address and only-direct disabled until direct connection is on',
    async () => {
      expect(await read('link-direct', 'checked')).toBe(false);
      expect(await read('link-address', 'disabled')).toBe(true);
      expect(await read('link-direct-only', 'disabled')).toBe(true);
      await click('link-direct');
      await connect.until(`!document.querySelector('#link-address').disabled`, TIMEOUT_MS);
      expect(await read('link-direct-only', 'disabled')).toBe(false);
      await click('link-direct-only');
      await click('link-direct');
      await connect.until(`document.querySelector('#link-address').disabled`, TIMEOUT_MS);
      expect(await read('link-direct-only', 'checked')).toBe(false);
    },
    TIMEOUT_MS
  );

  it(
    'refuses an address that does not parse and clears the refusal for one that does',
    async () => {
      await click('link-direct');
      await connect.until(`!document.querySelector('#link-address').disabled`, TIMEOUT_MS);
      await fill('link-address', 'phone.local');
      await connect.evaluate(`document.querySelector('#link-address').blur()`);
      await connect.until(`document.querySelector('#link-address-notice') !== null`, TIMEOUT_MS);
      await fill('link-address', '192.0.2.10:29170');
      await connect.evaluate(`document.querySelector('#link-address').blur()`);
      await connect.until(`document.querySelector('#link-address-notice') === null`, TIMEOUT_MS);
    },
    TIMEOUT_MS
  );
});
