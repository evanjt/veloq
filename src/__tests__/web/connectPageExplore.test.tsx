/**
 * Scenario: the Explore page over a phone that answers `fitness.activities`.
 *
 * Expected behaviour: a point sits at the answer's two values, an activity with no value for
 * either figure draws no point and is counted, the line is the answer's, a box over three points
 * lists three rows, Escape clears, and twelve selected offer Open in Activities while Compare
 * names its limit.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { setUnitSystem } from '../../../web/connect/format';
import { ExplorePage, figureText } from '../../../web/connect/pages/Explore';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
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

jest.mock('../../../web/connect/ObjectPreview', () => ({
  Preview: ({ id }: { id: string }) => `preview:${id}`,
}));

const NAN = Number.NaN;

const floats = (values: number[]): string => {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, at) => view.setFloat64(at * 8, value, true));
  return btoa(String.fromCharCode(...bytes));
};

type Row = { id: string; distance: number; load: number };

const answerOf = (rows: Row[]) => {
  const blank = floats(rows.map(() => NAN));
  return {
    ids: rows.map((r) => r.id),
    names: rows.map((r) => `Ride ${r.id}`),
    startDateLocal: rows.map((_, at) => `2026-03-${String(1 + at).padStart(2, '0')}T07:00:00`),
    sports: rows.map(() => 'Ride'),
    families: rows.map(() => 'ride'),
    distance: floats(rows.map((r) => r.distance)),
    movingTime: floats(rows.map(() => 3600)),
    climb: blank,
    load: floats(rows.map((r) => r.load)),
    averageHeartRate: blank,
    maxHeartRate: blank,
    averagePower: blank,
    normalisedPower: blank,
    intensity: blank,
    efficiencyFactor: blank,
    decoupling: blank,
    averageSpeed: blank,
    calories: blank,
    matchedCount: rows.length,
    trend: { slope: 0.002, intercept: 10, spread: 5, rows: rows.length },
  };
};

const results = demoResults() as unknown as Record<string, unknown>;
let rows: Row[] = [];

const handler = (method: string) => {
  if (method === 'fitness.activities') return answerOf(rows);
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

beforeEach(() => {
  const location = { assign: () => undefined, hash: '#/explore' };
  (globalThis as { location?: unknown }).location = location;
  (globalThis as { window?: unknown }).window = {
    innerWidth: 1280,
    location,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { document?: unknown }).document = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
});
afterEach(() => {
  delete (globalThis as { location?: unknown }).location;
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
});

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(hash = '#/explore') {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <ExplorePage
          route={parse(hash)}
          session={{} as Session}
          snapshot={{ libraryChanges: 0 } as Snapshot}
        />
      ),
      { createNodeMock: () => ({}) }
    );
  });
  await settle();
  return { root, stand };
}

const dots = (root: ReactTestRenderer) =>
  root.root.findAll((n) => n.type === 'circle' && String(n.props.className).startsWith('mark-dot'));
const svg = (root: ReactTestRenderer) => root.root.findByProps({ viewBox: '0 0 720 380' });
const rowsShown = (root: ReactTestRenderer) =>
  root.root.findAll((n) => n.type === 'tr' && n.props['data-id'] !== undefined);
const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

const pointer = (x: number, y: number, shiftKey = false) => ({
  clientX: x,
  clientY: y,
  shiftKey,
  target: {},
  currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 380 }) },
});

async function drag(
  root: ReactTestRenderer,
  from: [number, number],
  to: [number, number],
  shift = false
) {
  await act(async () => {
    svg(root).props.onPointerDown(pointer(from[0], from[1], shift));
  });
  await act(async () => {
    svg(root).props.onPointerMove(pointer(to[0], to[1], shift));
  });
  await act(async () => {
    svg(root).props.onPointerUp(pointer(to[0], to[1], shift));
  });
}

const spread = (n: number): Row[] =>
  Array.from({ length: n }, (_, at) => ({
    id: `act-${at}`,
    distance: 10_000 + at * 8_000,
    load: 20 + at * 9,
  }));

describe('the Explore axis of intensity', () => {
  /**
   * Scenario: an activity's intensity is a percentage of threshold, 81.4 for 81 per cent, and the
   * axis ticks and the table cells both write it through `figureText`.
   *
   * Expected behaviour: the axis writes the whole percentage with its unit, as the feed does.
   */

  it('writes intensity as a whole percentage with its unit', () => {
    expect(figureText('intensity', 81.4)).toBe('81%');
  });
});

describe('the Explore axis of climb', () => {
  /**
   * Scenario: climb is held in metres, and the axis and the table write it through `figureText`
   * beside distances in the athlete's units. An imperial athlete reads distance in miles, so climb
   * must read in feet with its unit, as the Volume page writes it.
   *
   * Expected behaviour: climb is written in the unit the athlete reads, with that unit named.
   */

  afterEach(() => setUnitSystem('metric'));

  it('writes climb in feet for an imperial athlete', () => {
    setUnitSystem('imperial');
    expect(figureText('climb', 366)).toBe('1,201 ft');
  });

  it('writes climb in metres with its unit for a metric athlete', () => {
    setUnitSystem('metric');
    expect(figureText('climb', 366)).toBe('366 m');
  });
});

describe('Explore page', () => {
  it('asks for the pair and draws a point per activity with both figures', async () => {
    rows = [
      { id: 'a', distance: 10_000, load: 40 },
      { id: 'b', distance: NAN, load: 50 },
      { id: 'c', distance: 30_000, load: NAN },
      { id: 'd', distance: 50_000, load: 120 },
    ];
    const { root, stand } = await mount();
    expect(stand.callsOf('fitness.activities')[0]?.params).toMatchObject({
      pair: { x: 'distance', y: 'load' },
      sportFamilies: [],
    });
    expect(dots(root)).toHaveLength(2);
    expect(rowsShown(root).map((r) => r.props['data-id'])).toEqual(['a', 'd']);
    const note = root.root.findAll((n) => n.props['data-note'] === 'no-pair');
    expect(textOf(note[0]!)).toContain('"n":2');
  });

  it('draws the engine line and band, and none with the date as x', async () => {
    rows = spread(5);
    const { root } = await mount();
    expect(root.root.findAll((n) => n.props.className === 'trend-line')).toHaveLength(1);
    const dated = await mount('#/explore?x=date');
    expect(dated.root.root.findAll((n) => n.props.className === 'trend-line')).toHaveLength(0);
    expect(dots(dated.root)).toHaveLength(5);
  });

  it('lists three rows for a box over three points, and Escape clears', async () => {
    rows = spread(6);
    const { root } = await mount();
    const [a, , c] = dots(root).map((d) => [d.props.cx as number, d.props.cy as number]);
    await drag(root, [a![0] - 6, a![1] + 40], [c![0] + 6, c![1] - 40]);
    expect(dots(root).filter((d) => String(d.props.className).includes('picked'))).toHaveLength(3);
    expect(rowsShown(root)).toHaveLength(3);
    const area = root.root.findByProps({ className: 'explore-body' });
    await act(async () => {
      area.props.onKeyDown({ key: 'Escape' });
    });
    expect(rowsShown(root)).toHaveLength(6);
  });

  it('adds to the selection with shift and offers Compare for two to ten', async () => {
    rows = spread(6);
    const { root } = await mount();
    const at = dots(root).map((d) => [d.props.cx as number, d.props.cy as number]);
    await drag(root, [at[0]![0] - 6, at[0]![1] + 6], [at[1]![0] + 6, at[1]![1] - 6]);
    await drag(root, [at[4]![0] - 6, at[4]![1] + 6], [at[5]![0] + 6, at[5]![1] - 6], true);
    expect(rowsShown(root)).toHaveLength(4);
    const links = root.root.findAllByType('a').map((n) => n.props.href as string);
    expect(links.some((href) => href.startsWith('#/compare?ids='))).toBe(true);
    expect(links.some((href) => href.startsWith('#/activities?ids='))).toBe(true);
  });

  it('opens the preview on a click', async () => {
    rows = spread(3);
    const { root } = await mount();
    await act(async () => {
      dots(root)[1]!.props.onClick();
    });
    expect(textOf(root.root.findByProps({ id: 'explore-preview' }))).toContain('preview:act-1');
  });

  it('is one tab stop whose label holds both figures', async () => {
    rows = spread(3);
    const { root } = await mount();
    const circles = dots(root);
    const stops = circles.filter((d) => d.props.tabIndex === 0);
    expect(stops).toHaveLength(1);
    const label = String(stops[0]!.props['aria-label']);
    expect(label).toContain('Ride act-0');
    expect(label).toContain(figureText('distance', 10_000));
    expect(label).toContain(figureText('load', 20));
  });

  it('selects by Space, steps by arrow keys and offers Compare', async () => {
    rows = spread(3);
    const { root } = await mount();
    const key = async (index: number, name: string) => {
      const event = { key: name, preventDefault: () => undefined };
      await act(async () => {
        dots(root)[index]!.props.onKeyDown(event);
      });
    };
    await key(0, ' ');
    await key(0, 'ArrowRight');
    expect(dots(root).find((d) => d.props.tabIndex === 0)!.props['data-id']).toBe('act-1');
    await key(1, ' ');
    const links = root.root.findAllByType('a').map((n) => n.props.href as string);
    expect(links.some((href) => href.startsWith('#/compare?ids='))).toBe(true);
    await key(1, ' ');
    expect(dots(root).filter((d) => String(d.props.className).includes('picked'))).toHaveLength(1);
  });
});
