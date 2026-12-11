/**
 * Scenario: on the calendar page of the demo library, the focused day is moved with the keys,
 * across the end of a week and out of the month on view, and a day is opened and closed.
 *
 * Expected behaviour: the arrows move focus a day or a week and the page follows the focus into
 * the next month, writing it in the address; Page Up goes back a month to the same date; Enter
 * opens the focused day in the side panel and Escape closes it, returning focus to that day.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 60_000;
const VIEWPORT = { width: 1440, height: 900 };
const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;
const DRAWN = `document.querySelectorAll('#calendar-grid .calendar-item').length > 0`;

const focused = `document.activeElement?.dataset?.day ?? null`;
const press = (key: string) =>
  `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the calendar page under the keys in a headless Chromium', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let connect: ConnectPage;

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  beforeEach(async () => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    connect = await browser.open(await phoneScript('demo'), undefined, VIEWPORT);
    await connect.until(CONNECTED, TIMEOUT_MS);
  }, TIMEOUT_MS);

  afterEach(async () => {
    expect(connect.errors()).toEqual([]);
    await browser.close();
  });

  const dayFocused = (day: string) => connect.until(`${focused} === ${JSON.stringify(day)}`);

  it(
    'moves the focused day across a week and into the next month, then back a month',
    async () => {
      await connect.evaluate(`location.hash = '#/calendar/2026-11'`);
      await connect.until(DRAWN, TIMEOUT_MS);
      // The library ends on Sunday 8 November, which the read names as today.
      expect(
        await connect.evaluate(
          `document.querySelector('[data-day="2026-11-08"]').getAttribute('aria-current')`
        )
      ).toBe('date');
      await connect.evaluate(`document.querySelector('[data-day="2026-11-08"]').focus()`);
      await dayFocused('2026-11-08');

      await connect.evaluate(press('ArrowRight'));
      await dayFocused('2026-11-09');
      expect(
        await connect.evaluate(
          `document.querySelector('[data-day="2026-11-09"]').closest('[role=row]') !== document.querySelector('[data-day="2026-11-08"]').closest('[role=row]')`
        )
      ).toBe(true);

      for (const day of ['2026-11-16', '2026-11-23', '2026-11-30']) {
        await connect.evaluate(press('ArrowDown'));
        await dayFocused(day);
      }
      expect(await connect.evaluate(`location.hash`)).toBe('#/calendar/2026-11');

      await connect.evaluate(press('ArrowDown'));
      await connect.until(`location.hash === '#/calendar/2026-12'`);
      await connect.until(`document.querySelector('[data-day="2026-12-07"]') !== null`);
      await dayFocused('2026-12-07');
      expect(await connect.evaluate(`document.getElementById('calendar-month').textContent`)).toBe(
        'December 2026'
      );

      await connect.evaluate(press('PageUp'));
      await connect.until(`location.hash === '#/calendar/2026-11'`);
      await dayFocused('2026-11-07');
    },
    TIMEOUT_MS
  );

  it(
    'opens the focused day with Enter and closes it with Escape, back on the day',
    async () => {
      await connect.evaluate(`location.hash = '#/calendar/2026-11'`);
      await connect.until(DRAWN, TIMEOUT_MS);
      await connect.evaluate(`document.querySelector('[data-day="2026-11-11"]').focus()`);
      await dayFocused('2026-11-11');

      await connect.evaluate(press('Enter'));
      await connect.until(`document.getElementById('calendar-panel') !== null`);
      expect(await connect.evaluate(`location.hash`)).toBe(
        '#/calendar/2026-11?item=day%3A2026-11-11'
      );

      await connect.evaluate(press('Escape'));
      await connect.until(`document.getElementById('calendar-panel') === null`);
      expect(await connect.evaluate(`location.hash`)).toBe('#/calendar/2026-11');
      await dayFocused('2026-11-11');
    },
    TIMEOUT_MS
  );
});
