/**
 * Scenario: the Periods page over a phone that answers `fitness.periods` and the panels' reads.
 *
 * Expected behaviour: a row prints the answer's change and mark, a row whose trend the answer
 * leaves out prints no mark, a range not fully on the phone prints its reason once and no marks,
 * a sport present in one range only has a row with one figure, and the default second range is
 * the period before the first. The volume and zones tables name their A and B columns, period B's
 * curve is dashed and the curves' figures can be shown as a table, and the legend's words carry no
 * series colour.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { PeriodsPage } from '../../../web/connect/pages/Periods';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { listShortcuts } from '../../../web/connect/shortcuts';
import { fakePhone } from '../__shared__/connectPhone';
import { demoResults } from '../__shared__/connectDemoLibrary';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const totals = (count: number, duration = 0) => ({
  count,
  duration,
  distance: 0,
  climb: 0,
  load: 0,
  loadlessCount: 0,
});
const none = { count: null, duration: null, distance: null, climb: null, load: null };

const periods = (over: Record<string, unknown> = {}) => ({
  total: {
    current: totals(4, 7200),
    previous: totals(3, 3600),
    ...none,
    count: { glyph: '▲', percent: 33.3, change: 1 },
  },
  families: [
    { family: 'ride', current: totals(4, 7200), previous: totals(0), ...none },
    { family: 'run', current: totals(0), previous: totals(3, 3600), ...none },
  ],
  currentCoverage: 'loaded',
  previousCoverage: 'loaded',
  currentForm: null,
  previousForm: null,
  ...over,
});

const results = demoResults() as unknown as Record<string, unknown>;
let answer: Record<string, unknown> = periods();
// The demo phone holds one curve; the page draws two, so a test that needs both sets this.
let curveSet: Record<string, unknown> | null = null;

const curve = (watts: number[]) => ({
  power: { secs: [5, 60, 300, 1200], watts },
  pace: null,
  hr: null,
});
const twoCurves = () => ({
  curves: [curve([900, 500, 320, 260]), curve([880, 480, 300, 250])],
  checkpoints: [],
});

let zonesAnswer: Record<string, unknown> | null = null;

const handler = (method: string) => {
  if (method === 'fitness.periods') return answer;
  if (method === 'fitness.zones' && zonesAnswer) return zonesAnswer;
  if (method === 'fitness.curveSet' && curveSet) return curveSet;
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

type Listener = (event: KeyboardEvent) => void;
let keyListeners: Listener[] = [];
let stored: string | null = null;
const mounted: ReactTestRenderer[] = [];

beforeEach(() => {
  keyListeners = [];
  stored = null;
  curveSet = null;
  zonesAnswer = null;
  const location = { assign: () => undefined, hash: '#/periods' };
  (globalThis as { location?: unknown }).location = location;
  (globalThis as { window?: unknown }).window = {
    innerWidth: 1280,
    location,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: () => stored,
    setItem: (_key: string, value: string) => {
      stored = value;
    },
  };
  (globalThis as { document?: unknown }).document = {
    addEventListener: (type: string, listener: Listener) => {
      if (type === 'keydown') keyListeners.push(listener);
    },
    removeEventListener: (type: string, listener: Listener) => {
      if (type === 'keydown') keyListeners = keyListeners.filter((kept) => kept !== listener);
    },
  };
});
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  delete (globalThis as { location?: unknown }).location;
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

/** Presses a key on the document, as the page's listener hears it. */
function press(key: string) {
  const state = { defaultPrevented: false };
  const event = {
    key,
    target: {},
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    get defaultPrevented() {
      return state.defaultPrevented;
    },
    preventDefault: () => {
      state.defaultPrevented = true;
    },
  } as unknown as KeyboardEvent;
  act(() => {
    for (const listener of [...keyListeners]) listener(event);
  });
}

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(hash = '#/periods?from=2026-03-01&to=2026-03-31') {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <PeriodsPage
          route={parse(hash)}
          session={{} as Session}
          snapshot={{ libraryChanges: 0 } as Snapshot}
        />
      ),
      { createNodeMock: () => ({}) }
    );
  });
  await settle();
  mounted.push(root);
  return { root, stand };
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');
const row = (root: ReactTestRenderer, scope: string, metric: string) =>
  root.root.findByProps({ 'data-scope': scope }).findByProps({ 'data-metric': metric });
const cells = (node: ReactTestInstance) =>
  node.findAll((n) => n.type === 'td').map((cell) => textOf(cell));
const menuOpen = (root: ReactTestRenderer, range: 'a' | 'b') =>
  root.root
    .findByProps({ 'data-range': range })
    .findAll((n) => n.props['aria-haspopup'] === 'menu')[0]?.props['aria-expanded'];
const shortcutKeys = () => listShortcuts().map((shortcut) => shortcut.keys.join(' '));
const columnHeads = (table: ReactTestInstance) =>
  table.findAll((n) => n.type === 'th' && n.props.scope === 'col').map((cell) => textOf(cell));

describe('Periods page', () => {
  it('asks for the March window and the 31 days before it', async () => {
    answer = periods();
    const { stand } = await mount();
    expect(stand.callsOf('fitness.periods')[0]?.params).toEqual({
      current: {
        startTs: Date.UTC(2026, 2, 1) / 1000,
        endTs: Date.UTC(2026, 2, 31, 23, 59, 59) / 1000,
      },
      previous: {
        startTs: Date.UTC(2026, 0, 29) / 1000,
        endTs: Date.UTC(2026, 1, 28, 23, 59, 59) / 1000,
      },
      sportFamilies: [],
    });
  });

  it('prints the answer`s change and mark, and none where the trend is left out', async () => {
    answer = periods();
    const { root } = await mount();
    expect(cells(row(root, 'total', 'count'))).toEqual(['4', '3', '▲ 33%']);
    expect(cells(row(root, 'total', 'duration'))[2]).toBe('');
  });

  it('says once why a range not fully on the phone carries no marks', async () => {
    answer = periods({ previousCoverage: 'notFetched' });
    const { root } = await mount();
    expect(root.root.findAll((n) => n.props['data-note'] === 'partial')).toHaveLength(1);
    expect(cells(row(root, 'total', 'count'))[2]).toBe('');
  });

  it('gives a sport present in one range only a row with one figure', async () => {
    answer = periods();
    const { root } = await mount();
    expect(cells(row(root, 'ride', 'count')).slice(0, 2)).toEqual(['4', '–']);
    expect(cells(row(root, 'run', 'count')).slice(0, 2)).toEqual(['–', '3']);
  });

  it('asks for nothing and says why when A is all time', async () => {
    const { root, stand } = await mount('#/periods?range=allTime');
    expect(stand.callsOf('fitness.periods')).toHaveLength(0);
    expect(textOf(root.root)).toContain('connectPage.periods.noSecond');
  });

  it('does not open the B menu on the b key while A is all time', async () => {
    const { root } = await mount('#/periods?range=allTime');
    press('b');
    expect(menuOpen(root, 'b')).toBe(false);
  });

  it('lists the a, b and x keys in the key sheet', async () => {
    answer = periods();
    await mount();
    expect(shortcutKeys()).toEqual(expect.arrayContaining(['a', 'b', 'x']));
  });

  it('lists none of the page keys in the key sheet with single-key shortcuts off', async () => {
    answer = periods();
    stored = 'off';
    await mount();
    expect(shortcutKeys()).not.toContain('a');
    expect(shortcutKeys()).not.toContain('b');
    expect(shortcutKeys()).not.toContain('x');
  });

  it('opens no menu on a key with single-key shortcuts off', async () => {
    answer = periods();
    stored = 'off';
    const { root } = await mount();
    press('a');
    expect(menuOpen(root, 'a')).toBe(false);
  });

  it('names the A and B columns of the volume and zones tables', async () => {
    answer = periods();
    const { root } = await mount();
    const tables = root.root.findAll(
      (n) => n.type === 'table' && n.props.className === 'periods-pairs'
    );
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(columnHeads(table)).toEqual(['', 'connectPage.periods.a', 'connectPage.periods.b']);
    }
  });

  it('draws period B dashed, so the two curves differ by more than colour', async () => {
    answer = periods();
    curveSet = twoCurves();
    const { root } = await mount();
    const a = root.root.findByProps({ 'data-curve': 'a' });
    const b = root.root.findByProps({ 'data-curve': 'b' });
    expect(a.props.strokeDasharray).toBeUndefined();
    expect(b.props.strokeDasharray).toBeTruthy();
  });

  it('offers the curves as a table with A and B columns', async () => {
    answer = periods();
    curveSet = twoCurves();
    const { root } = await mount();
    const panel = () => root.root.findByProps({ 'data-panel': 'curves' });
    expect(panel().findAll((n) => n.type === 'table')).toHaveLength(0);
    const offer = panel().findAll(
      (n) => typeof n.props.onClick === 'function' && textOf(n) === 'connectPage.chart.viewTable'
    )[0];
    expect(offer).toBeDefined();
    await act(async () => {
      offer?.props.onClick();
    });
    const table = panel().findAll((n) => n.type === 'table')[0];
    expect(table).toBeDefined();
    expect(textOf(table as ReactTestInstance)).toContain('connectPage.periods.a');
    expect(textOf(table as ReactTestInstance)).toContain('connectPage.periods.b');
  });

  it('colours only the legend swatches, never the words', async () => {
    answer = periods();
    const { root } = await mount();
    const legend = root.root.findAll(
      (n) => n.type === 'p' && n.props.className === 'periods-legend'
    )[0];
    expect(legend).toBeDefined();
    const coloured = legend?.findAll((n) => n.props.style?.color !== undefined) ?? [];
    expect(coloured.map((n) => textOf(n).trim())).toEqual(['■', '■']);
  });

  it('asks for running and heart rate on a phone holding only runs, and draws the rows', async () => {
    answer = periods({
      families: [{ family: 'run', current: totals(4, 7200), previous: totals(3, 3600), ...none }],
    });
    zonesAnswer = {
      names: ['Z1', 'Z2'],
      shares: [60, 40],
    };
    curveSet = {
      curves: [
        {
          power: null,
          pace: { distances: [400, 1000], times: [90, 260], activityIds: [] },
          hr: null,
        },
        {
          power: null,
          pace: { distances: [400, 1000], times: [95, 270], activityIds: [] },
          hr: null,
        },
      ],
      checkpoints: [],
    };
    const { root, stand } = await mount();
    expect(stand.callsOf('fitness.zones')[0]?.params).toMatchObject({
      sportType: 'Run',
      zoneType: 'hr',
    });
    expect(stand.callsOf('fitness.curveSet')[0]?.params).toMatchObject({
      kind: 'pace',
      sport: 'Run',
    });
    const zones = root.root.findByProps({ 'data-panel': 'zones' });
    expect(textOf(zones)).not.toContain('connectPage.periods.zonesEmpty');
    expect(textOf(zones)).toContain('Z1');
    expect(root.root.findByProps({ 'data-curve': 'a' }).props.d).toContain('M');
  });

  it('starts on the sport with the most time across both ranges, and an address choice wins', async () => {
    answer = periods({
      families: [
        { family: 'ride', current: totals(1, 600), previous: totals(0), ...none },
        { family: 'run', current: totals(4, 7200), previous: totals(3, 3600), ...none },
      ],
    });
    const first = await mount();
    expect(first.stand.callsOf('fitness.zones')[0]?.params).toMatchObject({ sportType: 'Run' });
    const second = await mount('#/periods?from=2026-03-01&to=2026-03-31&sport=Ride');
    expect(second.stand.callsOf('fitness.zones')[0]?.params).toMatchObject({
      sportType: 'Ride',
      zoneType: 'power',
    });
  });
});
