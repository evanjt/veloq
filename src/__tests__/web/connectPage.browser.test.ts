/**
 * Scenario: the connect page is built as the deploy builds it and served on
 * the origin it is deployed on, with its content security policy. The relay
 * and the phone are scripts; IndexedDB is the browser's own.
 *
 * Expected behaviour: a browser with nothing kept shows the pairing pane and
 * draws a code onto the canvas. A phone that answers and proves itself takes
 * it through checking and confirming to connected, the feed shows the phone's
 * rows and a click on one shows its facts. A channel that closes returns the
 * page to waiting with an empty feed, and it connects again on its own. A
 * kept phone that answers with another fingerprint is refused and the page
 * pairs afresh with the refusal in view. Through every run nothing is logged
 * as an error and no content security policy violation is reported. On the map
 * screen the built page mounts a map canvas under the deployed policy with the
 * renderer the app ships, asks the phone once for each heatmap tile the
 * viewport covers, draws a route line from the phone's GeoJSON and reports a
 * hover over it by its id, reaching no host but the basemap's.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { readFileSync } from 'fs';
import path from 'path';

import { normaliseFingerprint, proof } from '../../../web/connect/link';
import { LIST_PANE_REM } from '../../../web/connect/ui/listPane';
import vectors from '../../../modules/veloqrs/rust/veloqrs/tests/fixtures/track_codec_vectors.json';
import { WELLNESS } from '../__shared__/connectDemoBase';
import { greyPng } from '../__shared__/headlessMapPage';
import {
  ACTIVITIES,
  PROTOCOL_METHODS,
  demoResults,
  demoScript,
  type DemoActivity,
} from '../__shared__/connectDemoLibrary';
import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  INVITE_ROOM,
  buildPage,
  describeWithChromium,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
  type Point,
  type Script,
  type Viewport,
} from '../__shared__/headlessConnectPage';

const TIMEOUT_MS = 60_000;

/** For a case that waits for the whole demo library to reach the page's copy. */
const SYNC_TIMEOUT_MS = 180_000;

const BROWSER = normaliseFingerprint('sha-256', 'AA:11:22:33');
const PHONE = normaliseFingerprint('sha-256', 'BB:44:55:66');
const OTHER_PHONE = normaliseFingerprint('sha-256', 'CC:77:88:99');

/** The page draws its secret from 32 bytes of 2 under the stand-in's fixed random bytes. */
const SECRET = new Uint8Array(32).fill(2);

const ROWS = [
  {
    id: 'ride-1',
    intervalsWebId: null,
    sportType: 'Ride',
    name: 'Ridgeline loop',
    hasGps: true,
    startDateLocal: '2026-03-02T07:30:00',
    distance: 42_300,
    movingTime: 5_400,
    elevationGain: 640,
    avgHr: 142,
    avgPower: 188,
    trainingLoad: 71,
  },
  {
    id: 'run-2',
    intervalsWebId: null,
    sportType: 'Run',
    name: 'Harbour sprint',
    startDateLocal: '2026-03-04T18:05:00',
    distance: 5_000,
    movingTime: 1_320,
    elevationGain: 12,
    avgHr: null,
    avgPower: null,
    trainingLoad: null,
  },
];

/** The ride's preview line as the phone sends it: the engine's track encoding, base64. */
const RIDE_LINE = Buffer.from(
  vectors.cases.find((entry) => entry.name === 'every point carries elevation')?.bytes ?? []
).toString('base64');

/** The feed page the phone answers: the two rows, and the ride's line; the run has no track. */
const FEED_PAGE = {
  cards: ROWS,
  matchedCount: ROWS.length,
  hasMore: false,
  previews: [{ activityId: 'ride-1', encodedCoords: RIDE_LINE }],
};

async function scriptFor(overrides: Partial<Script> = {}): Promise<Script> {
  return {
    browserFingerprint: BROWSER,
    invite: { fingerprint: PHONE },
    linked: { fingerprint: PHONE },
    phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
    methods: PROTOCOL_METHODS,
    stats: [
      {
        id: 'T',
        type: 'transport',
        selectedCandidatePairId: 'P',
        bytesSent: 1_000,
        bytesReceived: 2_000,
        timestamp: 5_000,
      },
      {
        id: 'P',
        type: 'candidate-pair',
        localCandidateId: 'L',
        remoteCandidateId: 'R',
        currentRoundTripTime: 0.042,
        state: 'succeeded',
        nominated: true,
      },
      {
        id: 'L',
        type: 'local-candidate',
        candidateType: 'host',
        address: '192.0.2.20',
        port: 52000,
      },
      {
        id: 'R',
        type: 'remote-candidate',
        candidateType: 'host',
        address: '169.254.20.31',
        port: 41000,
      },
    ],
    results: {
      ...demoResults(),
      'feed.page': FEED_PAGE,
      'activity.preview': {
        id: 'ride-1',
        name: 'Ridgeline loop',
        sportType: 'Ride',
        date: Date.parse('2026-03-02T07:30:00Z') / 1000,
        distanceMeters: 42_300,
        movingTimeSecs: 5_400,
        elevationGainM: 640,
        avgHr: 142,
        avgPower: 188,
        trainingLoad: 71,
        track: RIDE_LINE,
        profile: [],
        sections: [],
        route: null,
      },
      'activity.summary': {
        movingTime: 5_400,
        elapsedTime: 5_700,
        averageSpeed: 7.83,
        maxSpeed: 12.5,
      },
    },
    ...overrides,
  };
}

/** One recording's track, as the phone's track read answers it. */
const RECORDING_TRACK = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: [
          [144.96, -37.81],
          [144.97, -37.82],
          [144.99, -37.8],
          [145.0, -37.79],
        ],
      },
    },
  ],
});

const EMPTY_OVERLAY = JSON.stringify({ type: 'FeatureCollection', features: [] });

/** One route across the equator, as the phone writes a route-line layer. */
const ROUTE_LINES = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'route-1',
      properties: { id: 'route-1', number: 1, palette: 0 },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-30, 0],
          [30, 0],
        ],
      },
    },
  ],
});

/**
 * A click on a feed row follows its link to the activity page. The detail pane of the feed is
 * the active row, which the table's keys move: `j` activates the first row.
 */
const FEED_ACTIVATE_FIRST_ROW = `(() => {
  const grid = document.querySelector('#feed-scroll table');
  grid.focus();
  grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
})()`;

/** The chip's link state, which holds across a change of wording or language. */
const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

/** The chip's word for a connected link in a locale, read from the locale's own file. */
function connectedWording(tag: string): string {
  const file = path.join(__dirname, '..', '..', 'i18n', 'locales', `${tag}.json`);
  return JSON.parse(readFileSync(file, 'utf8')).connectPage.status.connected;
}

/** The notice a screen shows in place of its content when the phone lacks its method. */
function unsupportedWording(tag: string): string {
  const file = path.join(__dirname, '..', '..', 'i18n', 'locales', `${tag}.json`);
  return JSON.parse(readFileSync(file, 'utf8')).connectPage.read.unsupported;
}

/** Opens the account menu, which holds the linked phone's name, and reads it. */
async function accountPhone(connect: ConnectPage): Promise<string | null> {
  await connect.evaluate(`document.getElementById('account-button').click()`);
  await connect.until(`document.getElementById('account-phone') !== null`);
  return connect.evaluate(text('#account-phone'));
}

const text = (selector: string) =>
  `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? null)`;

const chromium = findChromium();

describeWithChromium('the connect page in a headless Chromium', () => {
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
    for (const each of open) {
      expect(each.errors()).toEqual([]);
      expect(await each.evaluate('window.__fake.violations')).toEqual([]);
    }
    await browser.close();
  });

  async function visit(script: Script, languages?: string, viewport?: Viewport) {
    const visited = await browser.open(script, languages, viewport);
    open.push(visited);
    return visited;
  }

  vaultIt(
    'shows the pairing pane with a code drawn on the canvas when nothing is kept',
    async () => {
      const connect = await visit(await scriptFor({ invite: null, linked: null }));
      await connect.until(`${text('#status')} === 'Waiting for the code to be scanned'`);
      expect(await connect.evaluate(text('h2'))).toBe('Link this browser');
      expect(INVITE_ROOM).toBe('AQEBAQEBAQEBAQEBAQEBAQ');
      await connect.until(`window.__fake.sockets.some((s) => s.url.endsWith('/${INVITE_ROOM}'))`);

      const drawn = await connect.evaluate<number>(`(() => {
        const canvas = document.getElementById('code');
        const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let dark = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] < 128) dark++;
        return dark;
      })()`);
      expect(drawn).toBeGreaterThan(1000);
      expect(await connect.evaluate(`document.getElementById('forget')`)).toBeNull();
    },
    TIMEOUT_MS
  );

  it(
    'loads the Manrope faces as WOFF2, with the regular and semibold preloaded ahead of the stylesheet',
    async () => {
      const connect = await visit(await scriptFor({ invite: null, linked: null }));
      await connect.until(`${text('#status')} === 'Waiting for the code to be scanned'`);
      const loaded = await connect.evaluate<{
        preloads: (string | null)[];
        faces: string[];
        requested: string[];
      }>(`(async () => {
        await Promise.all([400, 600, 700].map((weight) => document.fonts.load(weight + ' 16px Manrope')));
        const names = performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .filter((name) => /Manrope/.test(name))
          .map((name) => name.split('/').pop());
        return {
          preloads: [...document.querySelectorAll('link[rel="preload"][as="font"]')].map((link) =>
            link.getAttribute('type')
          ),
          faces: [...document.fonts]
            .filter((face) => face.family === 'Manrope')
            .map((face) => face.weight + ':' + face.status)
            .sort(),
          requested: [...new Set(names)],
        };
      })()`);

      expect(loaded.preloads).toEqual(['font/woff2', 'font/woff2']);
      expect(loaded.faces).toEqual(['400:loaded', '600:loaded', '700:loaded']);
      expect(loaded.requested).toHaveLength(3);
      expect(loaded.requested.every((name) => name?.endsWith('.woff2'))).toBe(true);
    },
    TIMEOUT_MS
  );

  vaultIt.each([
    ['fr', 'fr', 'Associer ce navigateur'],
    ['ja', 'ja', 'このブラウザーをリンク'],
    ['de-CH,fr', 'de-CH', 'Dä Browser verchnüpfe'],
    ['xx', 'en-GB', 'Link this browser'],
  ])(
    'speaks %s from its own chunk once the phone connects',
    async (accept, tag, heading) => {
      const pairing = await visit(await scriptFor({ invite: null, linked: null }), accept);
      await pairing.until(`${text('h2')} === ${JSON.stringify(heading)}`);
      expect(await pairing.evaluate('document.documentElement.lang')).toBe(tag);

      const connect = await visit(await scriptFor(), accept);
      await connect.until(CONNECTED);
      expect(await connect.evaluate(text('#status'))).toBe(connectedWording(tag));
      expect(await connect.evaluate('document.documentElement.lang')).toBe(tag);
    },
    TIMEOUT_MS
  );

  it(
    'pairs through checking and confirming to connected, lists the feed and opens an activity',
    async () => {
      const connect = await visit(await scriptFor({ device: 'Trail handset' }));
      await connect.until(CONNECTED);
      const statuses = await connect.evaluate<string[]>('window.__fake.statuses');
      const order = ['Checking the phone', 'Confirm on your phone', 'Connected to your phone'].map(
        (status) => statuses.indexOf(status)
      );
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);

      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);
      expect(
        await connect.evaluate<string[]>(
          `[...document.querySelectorAll('#feed-scroll tbody tr')].map((li) => li.querySelector('.name').textContent)`
        )
      ).toEqual(['Ridgeline loop', 'Harbour sprint']);
      expect(
        await connect.evaluate<string[]>(
          `[...document.querySelectorAll('#feed-scroll tbody tr')].map((tr) => tr.querySelector('.sport-dot').dataset.sport)`
        )
      ).toEqual(['ride', 'run']);
      // Before any row is pointed at, the pane previews the newest activity.
      await connect.until(`document.querySelector('#detail-pane .preview .facts dt') !== null`);
      expect(await connect.evaluate(text('#detail-pane .preview .panel-title'))).toBe(
        'Ridgeline loop'
      );

      await connect.evaluate(FEED_ACTIVATE_FIRST_ROW);
      await connect.until(`document.querySelector('#detail-pane .preview .facts dt') !== null`);
      expect(await connect.evaluate(text('#detail-pane .preview .panel-title'))).toBe(
        'Ridgeline loop'
      );
      const facts = await connect.evaluate<string[][]>(
        `[...document.querySelectorAll('#detail-pane .preview .facts dt')].map((dt) => [dt.textContent, dt.nextSibling.textContent])`
      );
      expect(facts).toContainEqual(['Distance', '42.3 km']);
      expect(facts).toContainEqual(['Moving time', '1:30:00']);
      expect(facts).toContainEqual(['Climbing', '640 m']);
      await connect.until(
        `${text('#feed-scroll tr[aria-selected="true"] .name')} === 'Ridgeline loop'`
      );
      expect(
        await connect.evaluate(`document.querySelector('#rail a[aria-current="page"]').dataset.tab`)
      ).toBe('feed');
      expect(await connect.evaluate(`document.getElementById('status').getAttribute('role')`)).toBe(
        'status'
      );

      await connect.evaluate(
        `(() => { const chip = document.querySelector('#connection .chip'); chip.focus(); chip.click(); })()`
      );
      await connect.until(
        `[...document.querySelectorAll('#connection-details dd')].some((dd) => dd.textContent === 'Direct, on the same network')`
      );
      const details = await connect.evaluate<string[][]>(
        `[...document.querySelectorAll('#connection-details dt')].map((dt) => [dt.textContent, dt.nextSibling.textContent])`
      );
      expect(details).toContainEqual(['This browser', '192.0.2.20:52000']);
      expect(details).toContainEqual(['Phone', '169.254.20.31:41000']);
      expect(details).toContainEqual(['Round trip', '42 ms']);
      expect(await connect.evaluate(text('#connection-phone'))).toBe('Trail handset');

      await connect.evaluate(
        `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
      );
      await connect.until(`document.getElementById('connection-details') === null`);
      expect(await connect.evaluate(`document.activeElement.matches('#connection .chip')`)).toBe(
        true
      );
      expect(await connect.evaluate(text('#detail-pane .preview .panel-title'))).toBe(
        'Ridgeline loop'
      );
      await connect.evaluate(`location.hash = '#/settings/display-settings'`);
      await connect.until(`document.getElementById('settings-title') !== null`);
      expect(await connect.evaluate(text('#settings-title'))).toBe('Display');
      await connect.until(`${text('#settings-list a[aria-current="page"]')} === 'Display'`);

      await connect.evaluate(`location.hash = '#/settings/sensor-settings'`);
      await connect.until(`${text('#settings-title')} === 'Sensors'`);
      expect(
        await connect.evaluate(
          `document.querySelectorAll('#settings-pane input, #settings-pane button, #settings-pane select').length`
        )
      ).toBe(0);
    },
    TIMEOUT_MS
  );

  it(
    'opens an activity the feed does not list from the phone’s record of it',
    async () => {
      const older = ACTIVITIES[0] as DemoActivity;
      expect(ACTIVITIES.length).toBeGreaterThan(60);
      const connect = await visit(
        demoScript({
          browserFingerprint: BROWSER,
          phoneFingerprint: PHONE,
          phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
        })
      );
      await connect.until(CONNECTED);
      await connect.evaluate(`location.hash = '#/activity/${older.id}'`);
      await connect.until(`${text('#topbar h1')} === ${JSON.stringify(older.name)}`);
      expect(await connect.evaluate(text('#activity-when'))).toBe(
        `${new Date(older.start).toISOString().slice(0, 16).replace('T', ' ')} · ${older.sport.type}`
      );
      expect(await connect.evaluate(text('#activity-tiles'))).toContain(
        `${(older.distance / 1000).toFixed(1)} km`
      );
    },
    TIMEOUT_MS
  );

  it(
    'lays the activity page out with the map beside the charts at 1920 wide, the key figures across the page under both, and stacks them at 1280',
    async () => {
      const ride = ACTIVITIES.find((a) => a.sport.gps) as DemoActivity;
      const geometry = `(() => {
        const box = (selector) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        };
        return { map: box('#activity-map'), lanes: box('#activity-lanes'), tiles: box('#activity-tiles'), tileCount: document.querySelectorAll('#activity-tiles [data-kit=stat-tile]').length, width: window.innerWidth, height: window.innerHeight };
      })()`;
      type Box = {
        left: number;
        right: number;
        top: number;
        bottom: number;
        width: number;
        height: number;
      };
      type Geometry = {
        map: Box | null;
        lanes: Box | null;
        tiles: Box | null;
        tileCount: number;
        width: number;
        height: number;
      };

      const wide = await visit(await phoneScript('demo'), undefined, { width: 1920, height: 1080 });
      await wide.until(CONNECTED);
      await wide.evaluate(`location.hash = '#/activity/${ride.id}'`);
      await wide.until(
        `document.querySelector('#activity-map') !== null && document.querySelector('#activity-lanes') !== null`
      );
      const before = await wide.evaluate<Geometry>(geometry);
      const map = before.map as Box;
      const lanes = before.lanes as Box;
      expect(map.right).toBeLessThanOrEqual(lanes.left);
      expect(map.width / map.height).toBeGreaterThan(0.7);
      expect(map.width / map.height).toBeLessThanOrEqual(1.0);
      expect(map.width / (lanes.right - map.left)).toBeGreaterThan(0.3);
      expect(map.width / (lanes.right - map.left)).toBeLessThan(0.4);
      expect(lanes.right).toBeLessThanOrEqual(before.width);
      expect(before.tileCount).toBeGreaterThanOrEqual(3);
      expect(before.tileCount).toBeLessThanOrEqual(6);
      const tiles = before.tiles as Box;
      expect(tiles.top).toBeGreaterThanOrEqual(map.bottom);
      expect(tiles.top).toBeGreaterThanOrEqual(lanes.bottom);
      expect(tiles.left).toBeLessThanOrEqual(map.left + 1);
      expect(tiles.right).toBeGreaterThanOrEqual(lanes.right - 1);

      // Scenario: the charts column is short (fonts or data differ), so the stretch rule gives the map little height.
      // Expected behaviour: the map stays at least as tall as it is wide.
      await wide.evaluate(
        `(() => { const s = document.createElement('style'); s.textContent = '#activity-main { max-height: 300px; overflow: hidden; }'; document.head.appendChild(s); })()`
      );
      const short = (await wide.evaluate<Geometry>(geometry)).map as Box;
      expect(short.width / short.height).toBeLessThanOrEqual(1.0);

      const narrow = await visit(await phoneScript('demo'), undefined, {
        width: 1280,
        height: 800,
      });
      await narrow.until(CONNECTED);
      await narrow.evaluate(`location.hash = '#/activity/${ride.id}'`);
      await narrow.until(
        `document.querySelector('#activity-map') !== null && document.querySelector('#activity-lanes') !== null`
      );
      const stacked = await narrow.evaluate<Geometry>(geometry);
      expect((stacked.map as Box).bottom).toBeLessThanOrEqual((stacked.lanes as Box).top);
    },
    TIMEOUT_MS
  );

  it(
    'fits the activity page to 1440 by 900, the side column unscrolled, the map as tall as the charts beside it and the tab strip above the fold',
    async () => {
      const ride = ACTIVITIES.find((a) => a.sport.gps) as DemoActivity;
      const fit = await visit(await phoneScript('demo'), undefined, { width: 1440, height: 900 });
      await fit.until(CONNECTED);
      await fit.evaluate(`location.hash = '#/activity/${ride.id}'`);
      await fit.until(
        `document.querySelector('#activity-map') !== null && document.querySelector('#activity-page [role=tablist]') !== null`
      );
      const read = `(() => {
        const side = document.querySelector('#activity-side');
        const tabs = document.querySelector('#activity-page [role=tablist]');
        const map = document.querySelector('#activity-map').getBoundingClientRect();
        const main = document.querySelector('#activity-main').getBoundingClientRect();
        return {
          sideScrolls: side.scrollHeight > side.clientHeight,
          tabsTop: tabs.getBoundingClientRect().top,
          mapHeight: map.height,
          mainHeight: main.height,
        };
      })()`;
      type Fit = {
        sideScrolls: boolean;
        tabsTop: number;
        mapHeight: number;
        mainHeight: number;
      };
      const first = await fit.evaluate<Fit>(read);
      expect(first.sideScrolls).toBe(false);
      expect(first.tabsTop).toBeLessThan(900);
      expect(Math.abs(first.mapHeight - first.mainHeight)).toBeLessThan(2);
    },
    TIMEOUT_MS
  );

  it(
    'steps from an activity to the next older and newer in the feed by link and by j and k',
    async () => {
      const feedOrder = [...ACTIVITIES].reverse();
      const [newer, middle, older] = feedOrder.slice(10, 13) as DemoActivity[];
      const connect = await visit(await phoneScript('demo'));
      await connect.until(CONNECTED);
      await connect.evaluate(`location.hash = '#/activity/${middle.id}'`);
      await connect.until(`${text('#topbar h1')} === ${JSON.stringify(middle.name)}`);
      const hrefs = `[...document.querySelectorAll('#activity-header [data-kit=detail-steps] a')].map((a) => a.getAttribute('href'))`;
      await connect.until(`${hrefs}.length === 2`);
      expect(
        await connect.evaluate<string[]>(
          `[...document.querySelectorAll('#activity-header [data-kit=detail-steps] a')].map((a) => a.textContent)`
        )
      ).toEqual(['Older', 'Newer']);
      expect(await connect.evaluate<string[]>(hrefs)).toEqual([
        `#/activity/${encodeURIComponent(older.id)}`,
        `#/activity/${encodeURIComponent(newer.id)}`,
      ]);

      const press = (key: string) =>
        connect.evaluate(
          `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }))`
        );
      await press('j');
      await connect.until(
        `location.hash === ${JSON.stringify(`#/activity/${encodeURIComponent(older.id)}`)}`
      );
      await connect.until(
        `${hrefs}[1] === ${JSON.stringify(`#/activity/${encodeURIComponent(middle.id)}`)}`
      );
      await press('k');
      await connect.until(
        `location.hash === ${JSON.stringify(`#/activity/${encodeURIComponent(middle.id)}`)}`
      );
    },
    TIMEOUT_MS
  );

  it(
    'opens an activity with no track with the empty state in the map’s place and the figures beside the header',
    async () => {
      const swim = ACTIVITIES.find(
        (a) => !a.sport.gps && a.sport.family === 'water'
      ) as DemoActivity;
      const connect = await visit(
        demoScript({
          browserFingerprint: BROWSER,
          phoneFingerprint: PHONE,
          phoneProof: await proof(SECRET, 'phone', BROWSER, PHONE),
        })
      );
      await connect.until(CONNECTED);
      await connect.evaluate(`location.hash = '#/activity/${swim.id}'`);
      await connect.until(`document.querySelector('#activity-no-track') !== null`);
      expect(await connect.evaluate(`document.querySelector('#activity-map')`)).toBeNull();
      expect(await connect.evaluate(text('#activity-no-track'))).toBe(
        'This activity has no GPS track.'
      );
      expect(
        await connect.evaluate(`document.querySelector('#activity-columns').dataset.map`)
      ).toBe('none');
      await connect.until(
        `document.querySelector('#activity-header a[href^="https://intervals.icu/activities/"]') !== null`
      );
      expect(
        await connect.evaluate(
          `[...document.querySelectorAll('#activity-header button')].map((b) => b.textContent)`
        )
      ).not.toContain('Export GPX');
    },
    TIMEOUT_MS
  );

  vaultIt(
    'shows the phone settings, profile and linked devices in the settings panes, with no control',
    async () => {
      const connect = await visit(
        await scriptFor({
          methods: [
            'link.hello',
            'feed.page',
            'settings.get',
            'settings.profile',
            'status.linkedDevices',
            'status.connections',
          ],
          results: {
            'feed.page': FEED_PAGE,
            'settings.get': {
              values: [
                { key: 'veloq-unit-preference', value: 'imperial' },
                { key: 'veloq-theme-preference', value: null },
              ],
              refused: [],
            },
            'settings.profile': { name: 'Sam', measurementPreference: 'meters', weightKg: 70 },
            'status.linkedDevices': {
              devices: [
                {
                  id: '1',
                  name: 'Laptop',
                  kind: 'browser',
                  scope: ['read'],
                  createdAt: 1,
                  lastSeenAt: null,
                  expiresAt: null,
                  connectedSince: null,
                },
                {
                  id: '2',
                  name: 'Desk',
                  kind: 'browser',
                  scope: ['read'],
                  createdAt: 1,
                  lastSeenAt: null,
                  expiresAt: null,
                  connectedSince: 2,
                },
              ],
              thisBrowser: '2',
            },
            'status.connections': { connections: [] },
          },
        })
      );
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);
      await connect.evaluate(`location.hash = '#/settings/display-settings'`);
      await connect.until(`document.querySelector('#setting-veloq-unit-preference') !== null`);
      expect(
        await connect.evaluate<string[]>(
          `[document.querySelector('#setting-veloq-theme-preference').value, document.querySelector('#setting-veloq-unit-preference').value]`
        )
      ).toEqual(['system', 'imperial']);

      await connect.evaluate(`location.hash = '#/settings/linked-devices'`);
      await connect.until(`document.querySelectorAll('#device-table tbody tr').length === 2`);
      expect(
        await connect.evaluate<string[]>(
          `[...document.querySelectorAll('#device-table tbody tr')].map((tr) => tr.querySelector('td').textContent)`
        )
      ).toEqual(['Desk (this browser)', 'Laptop']);

      await connect.evaluate(`location.hash = '#/settings/profile-settings'`);
      await connect.until(`document.querySelector('#settings-profile tbody td') !== null`);
      expect(await connect.evaluate(text('#settings-profile tbody td'))).toBe('Sam');
      expect(
        await connect.evaluate(
          `document.querySelectorAll('#settings-profile input, #settings-profile button, #settings-profile select').length`
        )
      ).toBe(0);
      expect(await accountPhone(connect)).toBe('Your phone');
      expect(await connect.evaluate(`document.getElementById('later')`)).toBeNull();
    },
    TIMEOUT_MS
  );

  vaultIt(
    'draws the strength tab for its period and opens a recording from the recordings list',
    async () => {
      const recording = {
        id: 'rec/1',
        name: 'Morning spin',
        activityType: 'Ride',
        startTime: Date.UTC(2026, 2, 2, 7, 30),
        durationSeconds: 3_600,
        distanceMeters: 30_000,
        elevationGain: 210,
        avgHeartrate: null,
        uploadStatus: 'pending',
        lastError: null,
        notes: null,
      };
      const strength = demoResults()['strength.screen'];
      const connect = await visit(
        await scriptFor({
          methods: [
            'link.hello',
            'feed.page',
            'strength.screen',
            'recordings.list',
            'recordings.get',
          ],
          results: {
            'feed.page': FEED_PAGE,
            'strength.screen': {
              ...strength,
              owedCount: 2,
              summary: {
                ...strength.summary,
                muscleVolumes: [
                  {
                    ...strength.summary.muscleVolumes[0],
                    slug: 'upper-back',
                    weightedSets: 4.5,
                    totalReps: 40,
                    volumeKg: 812.4,
                    volume: 812.4,
                    exerciseNames: ['Row'],
                  },
                ],
              },
              weekly: [],
              exercises: [],
            },
            'recordings.list': { recordings: [recording] },
            'recordings.get': { recording },
          },
        })
      );
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);

      await connect.evaluate(`location.hash = '#/strength?range=last30Days'`);
      await connect.until(`document.querySelector('#strength-muscles tbody tr') !== null`);
      expect(
        await connect.evaluate<string[]>(
          `[...document.querySelectorAll('#strength-muscles tbody td')].map((td) => td.textContent)`
        )
      ).toEqual(['Upper back', '4.5', '40', '812']);
      expect(await connect.evaluate(text('#strength-owed'))).toBe(
        '2 strength activities have no sets on your phone yet.'
      );
      const asked = await connect.evaluate<{ method: string; params: { periodDays?: number } }[]>(
        'window.__fake.channel.sent'
      );
      expect(
        asked.filter((ask) => ask.method === 'strength.screen').map((ask) => ask.params.periodDays)
      ).toEqual([30]);

      await connect.evaluate(`location.hash = '#/recordings'`);
      await connect.until(`document.querySelector('#recordings-list a') !== null`);
      await connect.evaluate(`document.querySelector('#recordings-list a').click()`);
      await connect.until(`${text('#topbar h1')} === 'Morning spin'`);
      const facts = await connect.evaluate<string[][]>(
        `[...document.querySelectorAll('#recording-stats [data-kit=stat-tile]')].map((tile) => [tile.querySelector('[data-part="label"]').textContent, tile.querySelector('[data-part="value"]').textContent])`
      );
      expect(facts).toContainEqual(['Distance', '30.0 km']);
      const status = await connect.evaluate<string>(
        `document.querySelector('#recording-status').textContent`
      );
      expect(status).toContain('Waiting to upload');
    },
    TIMEOUT_MS
  );

  vaultIt(
    'draws the recording track on a framed map under its figures, both in view at 1920',
    async () => {
      const [ride] = demoResults()['recordings.list'].recordings;
      const geometry = `(() => {
        const box = (selector) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        };
        return {
          map: box('#recording-map'),
          canvas: box('#recording-map .maplibregl-canvas'),
          stats: box('#recording-stats'),
          tiles: document.querySelectorAll('#recording-stats [data-kit=stat-tile]').length,
          height: innerHeight,
        };
      })()`;
      type Box = {
        left: number;
        right: number;
        top: number;
        bottom: number;
        width: number;
        height: number;
      };
      type Layout = {
        map: Box;
        canvas: Box | null;
        stats: Box;
        tiles: number;
        height: number;
      };

      const connect = await visit(
        await scriptFor({
          results: {
            ...demoResults(),
            'recordings.get': {
              recording: { ...ride, engineActivityId: 'engine-ride-1' },
            },
            'geo.track': { text: RECORDING_TRACK },
            'geo.activityOverlay': { text: EMPTY_OVERLAY },
          },
        }),
        undefined,
        { width: 1920, height: 1080 }
      );
      await connect.until(CONNECTED);
      await connect.evaluate(`location.hash = '#/recording/recording-1'`);
      const layout = await connect.until<Layout>(
        `(() => { const layout = ${geometry}; return layout.canvas === null ? null : layout; })()`
      );

      expect(layout.canvas).not.toBeNull();
      const canvas = layout.canvas as Box;
      expect(canvas.width).toBeGreaterThan(0);
      expect(canvas.height).toBeGreaterThan(0);
      expect(canvas.width).toBeGreaterThanOrEqual(layout.map.width - 4);
      expect(layout.stats.bottom).toBeLessThanOrEqual(layout.map.top);
      expect(layout.map.bottom).toBeLessThanOrEqual(layout.height);
      expect(layout.tiles).toBe(4);
    },
    TIMEOUT_MS
  );

  vaultIt(
    'draws the fitness panels the phone answers and asks the range panels again for a new range',
    async () => {
      const screen = demoResults()['fitness.screen'];
      const figures = { count: 4, totalDuration: 7_200, totalDistance: 50_000, totalTss: 120 };
      const connect = await visit(
        await scriptFor({
          results: {
            ...demoResults(),
            'feed.page': FEED_PAGE,
            'fitness.screen': {
              ...screen,
              seasonYear: {
                ...screen.seasonYear,
                currentStats: { ...figures, totalDuration: 36_000, totalDistance: 400_000 },
                previousStats: figures,
              },
            },
            'fitness.wellness': { ...WELLNESS, coverage: 'notFetched' },
          },
        })
      );
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);
      await connect.evaluate(`location.hash = '#/fitness'`);
      await connect.until(`document.querySelector('#fitness-year dt') !== null`);
      expect(
        await connect.evaluate<string[][]>(
          `[...document.querySelectorAll('#fitness-year > div')].map((figure) => [figure.querySelector('dt').textContent, figure.querySelector('dd.figure').textContent])`
        )
      ).toEqual([
        ['Time', '10 h 00 min'],
        ['Distance', '400.0 km'],
        ['Load', '120'],
      ]);
      await connect.until(`document.querySelectorAll('#panel-wellness-chart path').length > 0`);
      expect(await connect.evaluate(text('#panel-wellness-chart [data-kit=state] strong'))).toBe(
        'Wellness for this range has not been downloaded on the phone.'
      );
      expect(await connect.evaluate(text('#panel-wellness-chart [data-kit=state] p'))).toBe(
        'This range was never requested, so an empty chart would not mean there is no data.'
      );

      const wellnessAsks = () =>
        connect.evaluate<number>(
          `window.__fake.channel.sent.filter((ask) => ask.method === 'fitness.wellness').length`
        );
      expect(await wellnessAsks()).toBe(1);
      await connect.evaluate(`location.hash = '#/fitness?range=last12Months'`);
      await connect.until(
        `window.__fake.channel.sent.filter((ask) => ask.method === 'fitness.wellness').length === 2`
      );
    },
    TIMEOUT_MS
  );

  vaultIt(
    'keeps an older phone connected and shows its strength screen as unsupported in place',
    async () => {
      const connect = await visit(await phoneScript('old'), 'en-GB');
      await connect.until(CONNECTED);
      await connect.evaluate(`location.hash = '#/insights?type=strength'`);
      await connect.until(
        `document.querySelector('#content [data-read-error="unsupported"]') !== null`
      );
      expect(await connect.evaluate(text('#content [data-read-error="unsupported"] strong'))).toBe(
        unsupportedWording('en-GB')
      );
      expect(await connect.evaluate(CONNECTED)).toBe(true);
      expect(await connect.evaluate(`document.getElementById('update')`)).toBeNull();
    },
    TIMEOUT_MS
  );

  it(
    'draws the map under the deployed policy, asks for each heatmap tile in view once and reports a hover over a line',
    async () => {
      const tile = greyPng().toString('base64');
      const connect = await visit(
        await scriptFor({
          methods: ['link.hello', 'feed.page', 'heatmap.tile', 'geo.routeLines'],
          results: {
            'feed.page': FEED_PAGE,
            'geo.routeLines': { text: ROUTE_LINES },
          },
          tiles: { '2/1/1': tile, '2/2/1': tile },
        })
      );
      await connect.until(CONNECTED);
      await connect.evaluate(`location.hash = '#/map'`);
      await connect.until(`document.querySelector('#map-screen .maplibregl-canvas') !== null`);

      const view = await connect.evaluate<{ width: number; height: number }>(
        `(() => { const r = document.querySelector('.map-canvas').getBoundingClientRect(); return { width: r.width, height: r.height }; })()`
      );
      // Zoom 2 of 512 px tiles is a 2048 px world centred on the map's middle.
      const columns = [
        Math.floor((1024 - view.width / 2) / 512),
        Math.floor((1024 + view.width / 2) / 512),
      ];
      const rows = [
        Math.floor((1024 - view.height / 2) / 512),
        Math.floor((1024 + view.height / 2) / 512),
      ];
      const covered: string[] = [];
      for (let x = columns[0] as number; x <= (columns[1] as number); x++) {
        for (let y = rows[0] as number; y <= (rows[1] as number); y++) covered.push(`2/${x}/${y}`);
      }
      const asked = () =>
        connect.evaluate<string[]>(
          `window.__fake.channel.sent.filter((s) => s.method === 'heatmap.tile').map((s) => s.params.z + '/' + s.params.x + '/' + s.params.y + '/' + s.params.base)`
        );
      await connect.until(
        `window.__fake.channel.sent.filter((s) => s.method === 'heatmap.tile').length >= ${covered.length}`
      );
      const tiles = await asked();
      expect(new Set(tiles).size).toBe(tiles.length);
      expect([...tiles].sort()).toEqual(covered.map((key) => `${key}/light`).sort());

      await connect.until(
        `(() => {
          const canvas = document.querySelector('.maplibregl-canvas');
          const r = canvas.getBoundingClientRect();
          canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
          return document.getElementById('map-hover').textContent === 'Route 1';
        })()`
      );
      await connect.evaluate(
        `document.querySelector('.maplibregl-canvas').dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 2, clientY: 2 }))`
      );
      await connect.until(`document.getElementById('map-hover').textContent === ''`);
    },
    TIMEOUT_MS
  );

  it(
    'selects a row into the address, opens its panel and restores the selection and the viewport after a reload',
    async () => {
      // Reduced motion: a framing move lands at once, so the address holds the camera it framed.
      const connect = await visit(await phoneScript('demo'), undefined, {
        width: 1280,
        height: 800,
        reducedMotion: true,
      });
      await connect.until(CONNECTED);
      await connect.evaluate(`location.hash = '#/map'`);
      await connect.until(`document.querySelectorAll('#map-list tbody tr').length > 1`);
      expect(await connect.evaluate(`document.getElementById('map-selection')`)).toBeNull();

      await connect.evaluate(
        `document.querySelector('#map-stage .map-cluster [data-action="fit"]').click()`
      );
      await connect.until(`location.hash.includes('view=')`);
      const row = await connect.evaluate<{ key: string; name: string }>(
        `(() => { const tr = document.querySelector('#map-list tbody tr'); return { key: tr.id.replace('map-activities-row-', ''), name: tr.querySelector('td[data-clip]').textContent }; })()`
      );
      const framed = /view=([^&]+)/.exec(await connect.evaluate<string>('location.hash'))?.[1];
      await connect.evaluate(`document.querySelector('#map-list tbody tr').click()`);
      await connect.until(`document.getElementById('map-selection') !== null`);
      expect(await connect.evaluate('location.hash')).toContain(
        `selected=${encodeURIComponent(`activity:${row.key}`)}`
      );
      expect(await connect.evaluate(text('#map-selection .panel-title'))).toBe(row.name);
      // The selection frames the map, and the camera it lands on is written to the address.
      const view = await connect.until<string>(
        `(() => { const v = /view=([^&]+)/.exec(location.hash)?.[1]; return v !== undefined && v !== ${JSON.stringify(framed)} ? v : ''; })()`
      );

      await connect.evaluate(
        `window.__beforeReload = true; setTimeout(() => location.reload(), 0)`
      );
      await connect.until(
        `(() => { try { return window.__beforeReload === undefined && document.getElementById('map-selection') !== null; } catch { return false; } })()`,
        20_000
      );
      expect(await connect.evaluate(text('#map-selection .panel-title'))).toBe(row.name);
      await connect.until(`location.hash.includes('selected=')`);
      await connect.until(`document.querySelector('#map-screen .maplibregl-canvas') !== null`);
      // The camera the address held is where the map opens, and it does not rewrite the address on arrival.
      await connect.until(
        `(() => { const v = /view=([^&]+)/.exec(location.hash)?.[1]; return v === ${JSON.stringify(view)}; })()`
      );

      await connect.evaluate(
        `document.querySelector('#map-selection .selection-card-close').click()`
      );
      await connect.until(`document.getElementById('map-selection') === null`);
      expect(await connect.evaluate('location.hash')).not.toContain('selected=');
      expect(await connect.evaluate('location.hash')).toContain('view=');
    },
    TIMEOUT_MS
  );

  it(
    'fills the page with the map, folds the panel to a chip and back, narrows the list from the timeline and keeps all three over a reload',
    async () => {
      const connect = await browser.open(await phoneScript('demo'), undefined, {
        width: 1600,
        height: 1000,
      });
      open.push(connect);
      await connect.until(CONNECTED);
      await connect.evaluate(`location.hash = '#/map'`);
      await connect.until(`document.querySelectorAll('#map-list tbody tr').length > 1`);
      await connect.until(`document.querySelector('.map-canvas') !== null`);
      // The chip's last word is "Up to date" once the copy has taken every record; dragging
      // while it still does is as slow as the machine is busy.
      await connect.until(`window.__fake.statuses.at(-1) === 'Up to date'`, 120_000);

      const boxes = await connect.evaluate<{
        canvas: number[];
        content: number[];
        rail: number;
        rem: number;
      }>(
        `(() => {
          const box = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
          return {
            canvas: box(document.querySelector('.map-canvas')),
            content: box(document.getElementById('content')),
            rail: document.getElementById('rail').getBoundingClientRect().width,
            rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
          };
        })()`
      );
      const [canvasLeft, canvasTop, canvasWidth, canvasHeight] = boxes.canvas as [
        number,
        number,
        number,
        number,
      ];
      const [contentLeft, contentTop, contentWidth, contentHeight] = boxes.content as [
        number,
        number,
        number,
        number,
      ];
      // The map's sidebar starts folded to the rail, 3.5rem wide, and the root size is fluid.
      expect(boxes.rail).toBeCloseTo(3.5 * boxes.rem, 1);
      const panel = await connect.evaluate<{
        left: number;
        top: number;
        width: number;
        height: number;
      }>(
        `(() => { const r = document.getElementById('map-list').getBoundingClientRect(); const c = document.getElementById('content').getBoundingClientRect(); return { left: r.left - c.left, top: r.top - c.top, width: r.width, height: r.height }; })()`
      );
      // The list is the first pane of a split beside the map: flush to the pane's left edge at its
      // full height, with the map taking the rest of the width to the right edge.
      expect(panel).toEqual({ left: 0, top: 0, width: panel.width, height: contentHeight });
      expect(panel.width).toBeCloseTo(LIST_PANE_REM.width * boxes.rem, 0);
      expect(canvasTop).toBe(contentTop);
      expect(canvasHeight).toBe(contentHeight);
      expect(canvasLeft).toBeGreaterThanOrEqual(contentLeft + panel.width);
      expect(canvasLeft + canvasWidth).toBe(contentLeft + contentWidth);

      await connect.evaluate(`document.getElementById('map-panel-fold').click()`);
      await connect.until(`document.getElementById('map-list') === null`);
      expect(await connect.evaluate('location.hash')).toContain('panel=closed');
      const chip = await connect.evaluate<{ visible: string; name: string }>(
        `(() => { const chip = document.getElementById('map-chip'); return { visible: chip.firstChild.textContent.trim(), name: chip.getAttribute('aria-label') ?? chip.textContent }; })()`
      );
      expect(chip.visible).not.toBe('');
      expect(chip.name).toContain(chip.visible);
      await connect.evaluate(`document.getElementById('map-chip').click()`);
      await connect.until(`document.getElementById('map-list') !== null`);
      expect(await connect.evaluate('location.hash')).not.toContain('panel=');

      const rows = () =>
        connect.evaluate<number>(`document.querySelectorAll('#map-list tbody tr').length`);
      const before = await rows();
      const thumb = (name: string) =>
        `document.querySelector('#map-timeline [role=slider][aria-label="${name}"]')`;
      await connect.evaluate(`(() => {
        const handle = ${thumb('From')};
        handle.focus();
        const half = Math.ceil(Number(handle.getAttribute('aria-valuemax')) / 2);
        for (let at = Number(handle.getAttribute('aria-valuenow')); at < half; at += 1) {
          handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        }
      })()`);
      await connect.until(`location.hash.includes('since=')`);
      await connect.until(`document.querySelectorAll('#map-list tbody tr').length < ${before}`);
      const after = await rows();

      await connect.evaluate(`document.querySelector('#map-list tbody tr').click()`);
      await connect.until(`document.getElementById('map-selection') !== null`);
      // The selection opens beside the list, which stays in its pane.
      expect(await connect.evaluate(`document.getElementById('map-list') !== null`)).toBe(true);
      await connect.evaluate(
        `document.querySelector('#map-selection .selection-card-close').click()`
      );
      await connect.until(`document.getElementById('map-list') !== null`);
      await connect.evaluate(`document.querySelector('#map-list tbody tr').click()`);
      await connect.until(`document.getElementById('map-selection') !== null`);
      await connect.evaluate(`document.getElementById('map-panel-fold').click()`);
      await connect.until(`location.hash.includes('panel=closed')`);

      await connect.evaluate(
        `window.__beforeReload = true; setTimeout(() => location.reload(), 0)`
      );
      await connect.until(
        `(() => { try { return window.__beforeReload === undefined && document.getElementById('map-chip') !== null; } catch { return false; } })()`,
        20_000
      );
      expect(await connect.evaluate('location.hash')).toContain('selected=');
      expect(await connect.evaluate('location.hash')).toContain('since=');
      await connect.evaluate(`document.getElementById('map-chip').click()`);
      await connect.until(`document.getElementById('map-selection') !== null`);
      await connect.evaluate(
        `document.querySelector('#map-selection .selection-card-close').click()`
      );
      await connect.until(`document.querySelectorAll('#map-list tbody tr').length === ${after}`);

      // The thumbs share one track and are the kit's. Each is the pointer's target at its
      // centre, and where the two share a day the pointer on either side reaches the thumb on
      // that side, and a drag from there moves that thumb.
      const centre = (name: string) =>
        connect.evaluate<Point>(`(() => {
          const r = ${thumb(name)}.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
      const under = (at: Point) =>
        connect.evaluate<string | null>(
          `document.elementFromPoint(${at.x}, ${at.y})?.getAttribute('aria-label') ?? null`
        );
      const valueOf = (name: string) =>
        connect.evaluate<number>(`Number(${thumb(name)}.getAttribute('aria-valuenow'))`);
      const sameDay = `${thumb('From')}.getAttribute('aria-valuenow') === ${thumb('To')}.getAttribute('aria-valuenow')`;

      for (const name of ['From', 'To']) {
        expect(await under(await centre(name))).toBe(name);
      }

      // A drag onto the other thumb lands a day either side of it by the pixel it ends on, so the
      // keys bring To onto From's day.
      await connect.evaluate(`${thumb('To')}.focus()`);
      for (;;) {
        const [from, to] = [await valueOf('From'), await valueOf('To')];
        if (to <= from) break;
        await connect.evaluate(
          `${thumb('To')}.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))`
        );
        await connect.until(`Number(${thumb('To')}.getAttribute('aria-valuenow')) < ${to}`);
      }
      await connect.until(sameDay);
      const shared = await centre('From');
      const sharedDay = await valueOf('From');
      await connect.drag(shared, { x: shared.x - 40, y: shared.y });
      await connect.until(`Number(${thumb('From')}.getAttribute('aria-valuenow')) < ${sharedDay}`);
      expect(await valueOf('To')).toBe(sharedDay);
    },
    SYNC_TIMEOUT_MS
  );

  it(
    'answers a read again from what it holds, and asks the phone again once the library changed',
    async () => {
      const base = await scriptFor();
      const connect = await visit({
        ...base,
        results: {
          ...base.results,
          'sync.changes': {
            epoch: 'demo',
            revision: 1,
            reset: false,
            domains: ['activities'],
            changed: {},
            gone: {},
          },
        },
      });
      const asks = (method: string) =>
        connect.evaluate<number>(
          `window.__fake.channel.sent.filter((ask) => ask.method === ${JSON.stringify(method)}).length`
        );
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);
      await connect.evaluate(FEED_ACTIVATE_FIRST_ROW);
      await connect.until(`document.querySelector('#detail-pane .preview .facts dt') !== null`);
      expect(await asks('feed.page')).toBe(1);
      expect(await asks('activity.preview')).toBe(1);
      // The first pass keeps the copy's place, which the pass after a change asks the phone from.
      await connect.until(
        `window.__fake.channel.sent.some((ask) => ask.method === 'sync.changes') &&
          new Promise((done) => {
            const open = indexedDB.open('veloq-connect-copy', 1);
            open.onsuccess = () => {
              const count = open.result.transaction('answers').objectStore('answers').count();
              count.onsuccess = () => done(count.result > 0);
            };
          })`
      );

      await connect.evaluate(`(() => {
        const body = new TextEncoder().encode(JSON.stringify({ event: 'changed', generation: 2 }));
        const frame = new Uint8Array(10 + body.length);
        const view = new DataView(frame.buffer);
        view.setUint8(0, 1);
        view.setUint8(1, 2);
        view.setUint32(2, 0);
        view.setUint32(6, 0);
        frame.set(body, 10);
        window.__fake.channel.onmessage({ data: frame.buffer });
      })()`);
      await connect.until(
        `window.__fake.channel.sent.filter((ask) => ask.method === 'feed.page').length === 2`
      );
      await connect.until(
        `window.__fake.channel.sent.filter((ask) => ask.method === 'activity.preview').length === 2`
      );
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);
    },
    TIMEOUT_MS
  );

  it(
    'acts at once on the phone saying why it leaves: waiting when it goes away, pairing afresh when removed',
    async () => {
      const connect = await visit(await scriptFor());
      const farewell = (reason: string) =>
        connect.evaluate(`(() => {
          const body = new TextEncoder().encode(JSON.stringify({ event: 'farewell', reason: ${JSON.stringify(reason)} }));
          const frame = new Uint8Array(10 + body.length);
          const view = new DataView(frame.buffer);
          view.setUint8(0, 1);
          view.setUint8(1, 2);
          frame.set(body, 10);
          window.__fake.channel.onmessage({ data: frame.buffer });
        })()`);
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);
      await farewell('background');
      await connect.until(`${text('#status')} === 'Waiting for your phone'`);

      await connect.until(CONNECTED, 15_000);
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);
      // The page invites afresh at once and the stand-in phone takes the new code straight
      // away, so the notice is on screen for less than a poll. A record of every notice the
      // page drew is read instead.
      await connect.evaluate(`(() => {
        window.__notices = [];
        const note = () => {
          const shown = document.querySelector('#pair-notice')?.textContent;
          if (shown && !window.__notices.includes(shown)) window.__notices.push(shown);
        };
        new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true });
        note();
      })()`);
      await farewell('removed');
      await connect.until(
        `window.__notices.includes('This browser was removed on the phone. Scan a new code to link it again.')`
      );
    },
    TIMEOUT_MS
  );

  it(
    'keeps the feed rows dimmed when the channel closes, and connects again',
    async () => {
      const connect = await visit(await scriptFor());
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);

      await connect.evaluate('window.__fake.channel.close()');
      await connect.until(`${text('#status')} === 'Waiting for your phone'`);
      expect(await connect.evaluate(text('#link-banner strong'))).toBe('Waiting for your phone');
      expect(
        await connect.evaluate(`document.querySelectorAll('#feed-scroll tbody tr').length`)
      ).toBe(2);
      expect(
        await connect.evaluate(
          `document.querySelector('.page-body')?.hasAttribute('inert') === true && document.getElementById('library') !== null`
        )
      ).toBe(true);

      await connect.until(CONNECTED, 15_000);
      await connect.until(`document.querySelectorAll('#feed-scroll tbody tr').length === 2`);
    },
    TIMEOUT_MS
  );

  it(
    'refuses a kept phone that answers with another fingerprint and pairs afresh with the notice',
    async () => {
      // The page refuses and pairs afresh at once, so the notice is on screen for less than a
      // poll. A record of every notice it drew, kept across the reload, is read instead.
      const connect = await browser.open(await scriptFor(), undefined, undefined, {
        before: `(() => {
          const note = () => {
            const shown = document.querySelector('#pair-notice')?.textContent;
            if (!shown) return;
            const seen = JSON.parse(sessionStorage.getItem('__notices') ?? '[]');
            if (!seen.includes(shown)) sessionStorage.setItem('__notices', JSON.stringify([...seen, shown]));
          };
          new MutationObserver(note).observe(document, { childList: true, subtree: true, characterData: true });
        })()`,
      });
      open.push(connect);
      await connect.until(CONNECTED);
      await connect.until(
        `new Promise((done) => {
          const open = indexedDB.open('veloq-connect', 1);
          open.onsuccess = () => {
            const get = open.result.transaction('keys').objectStore('keys').get('phone');
            get.onsuccess = () => done(get.result !== undefined);
          };
        })`
      );
      await connect.evaluate(
        `localStorage.setItem('__fakeLinkedFingerprint', ${JSON.stringify(OTHER_PHONE)})`
      );
      await connect.evaluate('location.reload()');
      await connect.until(
        `JSON.parse(sessionStorage.getItem('__notices') ?? '[]').includes('The phone refused this browser. Link it again with a new code.')`
      );
      expect(await connect.evaluate(text('h2'))).toBe('Link this browser');
      expect(await connect.evaluate(`document.getElementById('forget')`)).toBeNull();
    },
    TIMEOUT_MS
  );
});
