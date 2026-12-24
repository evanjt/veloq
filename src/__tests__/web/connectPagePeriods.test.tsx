/**
 * Scenario: the Periods page over a phone that answers `fitness.periods` and the panels' reads.
 *
 * Expected behaviour: a row prints the answer's change and mark, a row whose trend the answer
 * leaves out prints no mark, a range not fully on the phone prints its reason once and no marks,
 * a sport present in one range only has a row with one figure, and the default second range is
 * the period before the first.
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

const handler = (method: string) => {
  if (method === 'fitness.periods') return answer;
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
});
