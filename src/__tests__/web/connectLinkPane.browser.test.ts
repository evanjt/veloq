/**
 * Scenario: the link pane under settings is opened on the scripted demo phone, with direct
 * connection on as a fresh browser keeps it.
 *
 * Expected behaviour: the advanced group starts collapsed; the pane names the path in use and how
 * it was set up, which on the demo phone is set up by the helper server; the address field and the
 * only-direct switch are disabled while the first switch is off; turning it off disables both and
 * clears only-direct; an address that does not parse shows the refusal and one that parses clears
 * it; a kept address the athlete removes leaves the list; the only-direct note invites turning it on
 * while it is off, and an info line says the helper server is not used while it is on, and that
 * line stays after a reload.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { normaliseFingerprint, proof } from '../../../web/connect/link';
import { demoScript } from '../__shared__/connectDemoLibrary';
import {
  buildPage,
  describeWithChromium,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 90_000;
const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const SECRET = new Uint8Array(32).fill(2);

/** The connection report of a channel opened at the kept address 192.0.2.10:29170. */
const DIRECT_REPORT = [
  { id: 'T', type: 'transport', selectedCandidatePairId: 'P', timestamp: 1_000 },
  {
    id: 'P',
    type: 'candidate-pair',
    localCandidateId: 'L',
    remoteCandidateId: 'R',
    state: 'succeeded',
    nominated: true,
  },
  { id: 'L', type: 'local-candidate', candidateType: 'host', address: '192.0.2.20', port: 52000 },
  { id: 'R', type: 'remote-candidate', candidateType: 'host', address: '192.0.2.10', port: 29170 },
];

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

const chromium = findChromium();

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
    connect = await browser.open({
      ...demoScript({
        browserFingerprint: BROWSER,
        phoneFingerprint: PHONE,
        phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
      }),
      stats: DIRECT_REPORT,
      // A finished copy puts its age in the chip's place, so the link's own words show only while none is held.
      silent: ['sync.changes'],
    });
    await connect.until(CONNECTED, TIMEOUT_MS);
    await connect.evaluate(`location.hash = '#/settings/link-settings'`);
    await connect.until(`document.querySelector('#link-direct') !== null`);
    expect(await connect.evaluate(`document.querySelector('#link-advanced').open`)).toBe(false);
    await connect.evaluate(`document.querySelector('#link-advanced').open = true`);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  it(
    'leaves the address and only-direct disabled once direct connection is off',
    async () => {
      expect(await read('link-direct', 'checked')).toBe(true);
      expect(await read('link-address', 'disabled')).toBe(false);
      expect(await read('link-direct-only', 'disabled')).toBe(false);
      await click('link-direct-only');
      await click('link-direct');
      await connect.until(`document.querySelector('#link-address').disabled`);
      expect(await read('link-direct-only', 'disabled')).toBe(true);
      expect(await read('link-direct-only', 'checked')).toBe(false);
      await click('link-direct');
      await connect.until(`!document.querySelector('#link-address').disabled`);
    },
    TIMEOUT_MS
  );

  it(
    'says whether the helper server is used, follows the only-direct switch and survives a reload',
    async () => {
      const notice = `document.querySelector('#link-direct-only-notice')`;
      expect(
        await connect.evaluate(`document.querySelector('#link-direct-only-note').textContent`)
      ).toContain(
        "Turn on to stop using Veloq's helper server. The page then reaches the phone only on the same network."
      );
      expect(await connect.evaluate(`${notice} === null`)).toBe(true);
      await click('link-direct-only');
      await connect.until(`${notice} !== null`);
      expect(await connect.evaluate(`${notice}.dataset.tone`)).toBe('info');
      expect(await connect.evaluate(`${notice}.textContent`)).toContain(
        "Veloq's helper server is not used. Only a direct connection to the phone on this network is possible."
      );
      expect(
        await connect.evaluate(`document.querySelector('#link-direct-only-note') === null`)
      ).toBe(true);
      await connect.evaluate(`location.reload()`);
      await connect.until(`${notice} !== null`);
      expect(await read('link-direct-only', 'checked')).toBe(true);
      await click('link-direct-only');
      await connect.until(`${notice} === null`);
      expect(
        await connect.evaluate(`document.querySelector('#link-direct-only-note') !== null`)
      ).toBe(true);
    },
    TIMEOUT_MS
  );

  it(
    'names the route the link is in use by, and drops a kept address from the list',
    async () => {
      await connect.until(
        `document.querySelector('#link-route')?.textContent.startsWith('Direct over the internet · ')`,
        TIMEOUT_MS
      );
      expect(await connect.evaluate(`document.querySelector('#link-route').textContent`)).toContain(
        '192.0.2.10:29170'
      );
      await fill('link-address', '192.0.2.10:29170');
      await connect.evaluate(`document.querySelector('#link-address').blur()`);
      await connect.until(`document.querySelector('#link-kept li') !== null`);
      expect(await connect.evaluate(`document.querySelector('#link-kept').textContent`)).toContain(
        '192.0.2.10:29170'
      );
      await click('link-forget-0');
      await connect.until(`document.querySelector('#link-kept-empty') !== null`);
      expect(await connect.evaluate(`document.querySelector('#link-kept') === null`)).toBe(true);
    },
    TIMEOUT_MS
  );

  it(
    'names the kept address once the link is reconnected over it, and drops it from the list',
    async () => {
      await fill('link-address', '192.0.2.10:29170');
      await connect.evaluate(`document.querySelector('#link-address').blur()`);
      await connect.until(`document.querySelector('#link-kept li') !== null`);
      await connect.evaluate(`location.reload()`);
      await connect.until(
        `document.querySelector('#link-route')?.textContent === 'Direct over the internet · Directly, no helper server · 192.0.2.10:29170'`,
        TIMEOUT_MS
      );
      expect(await connect.evaluate(`document.querySelector('#link-kept').textContent`)).toContain(
        '192.0.2.10:29170'
      );
      await connect.evaluate(`document.querySelector('#link-advanced').open = true`);
      await click('link-forget-0');
      await connect.until(`document.querySelector('#link-kept-empty') !== null`);
    },
    TIMEOUT_MS
  );

  it(
    'refuses an address that does not parse and clears the refusal for one that does',
    async () => {
      await connect.until(`!document.querySelector('#link-address').disabled`);
      await fill('link-address', 'phone.local');
      await connect.evaluate(`document.querySelector('#link-address').blur()`);
      await connect.until(`document.querySelector('#link-address-notice') !== null`);
      await fill('link-address', '192.0.2.10:29170');
      await connect.evaluate(`document.querySelector('#link-address').blur()`);
      await connect.until(`document.querySelector('#link-address-notice') === null`);
    },
    TIMEOUT_MS
  );

  it(
    'names the only-direct mode on the chip while the switch is on and the link waits',
    async () => {
      const status = `document.querySelector('#status').textContent`;
      await click('link-direct-only');
      await connect.until(
        `document.querySelector('#link-direct-only-notice') !== null`,
        TIMEOUT_MS
      );
      await connect.evaluate('window.__fake.channel.close()');
      await connect.until(
        `document.querySelector('#status[data-state="waiting"]') !== null`,
        TIMEOUT_MS
      );
      await connect.until(`${status} === 'Waiting for your phone, direct only'`);
    },
    TIMEOUT_MS
  );

  it(
    'leaves the chip at the plain waiting word while the switch is off',
    async () => {
      await connect.evaluate('window.__fake.channel.close()');
      await connect.until(
        `document.querySelector('#status[data-state="waiting"]') !== null`,
        TIMEOUT_MS
      );
      expect(await connect.evaluate(`document.querySelector('#status').textContent`)).toBe(
        'Waiting for your phone'
      );
    },
    TIMEOUT_MS
  );
});
