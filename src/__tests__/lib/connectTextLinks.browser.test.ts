/**
 * Scenario: the fitness trends tab of the connect page, opened on the demo
 * library, has a link inside a sentence: the decoupling figures name the
 * activity they were read from.
 *
 * Expected behaviour: axe-core reports no link-in-text-block violation in either
 * colour scheme, so a link in running text is told apart from the words around
 * it by an underline and not by colour alone.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { audit } from '../../../scripts/connect-screenshots';
import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 60_000;
const VIEWPORT = { width: 1920, height: 1080 };
const DECOUPLING_LINK = `document.querySelector('#fitness-page dd a[href^="#/activity/"]') !== null`;

const chromium = findChromium();
const describeWithChromium = chromium ? describe : describe.skip;

describeWithChromium('the fitness trends tab in a headless Chromium', () => {
  let page: { dir: string; remove: () => void };
  let browser: ConnectBrowser;
  let open: ConnectPage[];

  beforeAll(() => {
    page = buildPage();
  }, TIMEOUT_MS);

  afterAll(() => page.remove());

  beforeEach(async () => {
    browser = await launchConnectBrowser(chromium as string, page.dir);
    open = [];
  }, TIMEOUT_MS);

  afterEach(async () => {
    for (const each of open) expect(each.errors()).toEqual([]);
    await browser.close();
  });

  it.each(['light', 'dark'] as const)(
    'draws its in-text links so they are not told apart by colour alone, in %s',
    async (scheme) => {
      const connect = await browser.open(await phoneScript('demo'), undefined, {
        ...VIEWPORT,
        scheme,
      });
      open.push(connect);
      await connect.evaluate(`location.hash = '#/fitness?tab=trends'`);
      await connect.until(DECOUPLING_LINK, TIMEOUT_MS);

      const violations = await audit(connect);
      expect(violations.filter((violation) => violation.id === 'link-in-text-block')).toEqual([]);
    },
    TIMEOUT_MS
  );
});
