/**
 * Scenario: the Curves page over a phone that answers `fitness.curveSet` for three windows, the
 * last of which holds no curve.
 *
 * Expected behaviour: the readout at five minutes lists each window's figure from the answer, the
 * table marks the row's best where the answer flags it and prints the answer's change text, and
 * the empty window keeps its legend row with the empty note.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { CurvesPage } from '../../../web/connect/pages/Curves';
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

const effort = (value: number | null, id: string | null) => ({
  kind: 'duration',
  checkpoint: 300,
  value,
  time: null,
  activityId: id,
  wattsPerKg: null,
  wkgActivityId: null,
  activity: null,
  paceMetricText: null,
  paceImperialText: null,
});

const power = (secs: number[], watts: number[], ids: string[]) => ({
  sport: 'Ride',
  secs,
  watts,
  wattsPerKg: null,
  activityIds: ids,
  wkgActivityIds: null,
  weight: null,
  models: [],
  activities: {},
});

const answer = {
  curves: [
    {
      power: power([60, 300, 1200], [420, 330, 280], ['a1', 'a2', 'a3']),
      pace: null,
      hr: null,
    },
    {
      power: power([60, 300, 1200], [400, 350, 270], ['b1', 'b2', 'b3']),
      pace: null,
      hr: null,
    },
    { power: null, pace: null, hr: null },
  ],
  checkpoints: [
    {
      kind: 'duration',
      checkpoint: 300,
      windows: [
        {
          effort: effort(330, 'a2'),
          change: null,
          changeText: null,
          best: false,
        },
        {
          effort: effort(350, 'b2'),
          change: 20,
          changeText: { metricText: '+20 W', imperialText: '+20 W' },
          best: true,
        },
        {
          effort: effort(null, null),
          change: null,
          changeText: null,
          best: false,
        },
      ],
    },
  ],
};

const results = demoResults() as unknown as Record<string, unknown>;
const handler = (method: string) => {
  if (method === 'fitness.curveSet') return answer;
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

beforeEach(() => {
  const location = { assign: () => undefined, hash: '#/curves' };
  (globalThis as { location?: unknown }).location = location;
  (globalThis as { window?: unknown }).window = {
    innerWidth: 1440,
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

async function mount(hash = '#/curves?range=last30Days&w=prior,y2025') {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <CurvesPage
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

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

describe('the Curves page', () => {
  it('asks once for all three windows', async () => {
    const { stand } = await mount();
    const calls = stand.callsOf('fitness.curveSet');
    expect(calls).toHaveLength(1);
    const ask = calls[0]?.params as { windows: { days: number }[] };
    expect(ask.windows).toHaveLength(3);
  });

  it('lists each window at five minutes when the crosshair steps there', async () => {
    const { root } = await mount();
    const svg = root.root.findByProps({ role: 'group' });
    await act(async () => {
      svg.props.onKeyDown({
        key: 'ArrowRight',
        preventDefault: () => undefined,
      });
    });
    await act(async () => {
      svg.props.onKeyDown({
        key: 'ArrowRight',
        preventDefault: () => undefined,
      });
    });
    const items = root.root
      .findAll((n) => n.type === 'li' && n.props.className === undefined)
      .filter((n) => n.parent?.props.className === 'curves-readout');
    expect(items.map((n) => textOf(n))).toEqual([
      expect.stringContaining('330'),
      expect.stringContaining('350'),
      expect.stringContaining('–'),
    ]);
  });

  it('marks the best of the row and prints the change text the answer words', async () => {
    const { root } = await mount();
    const cells = root.root.findAll((n) => n.type === 'td' && n.props['data-window']);
    expect(cells.map((n) => n.props['data-best'] ?? false)).toEqual([false, true, false]);
    expect(textOf(cells[1] as ReactTestInstance)).toContain('+20 W');
    expect(textOf(cells[0] as ReactTestInstance)).toContain('330 W');
  });

  it('keeps the legend row of a window the answer returns empty, with its note', async () => {
    const { root } = await mount();
    const rows = root.root.findAll((n) => n.type === 'li' && n.props['data-window'] !== undefined);
    const empty = rows.filter((n) => n.props['data-empty']);
    expect(empty).toHaveLength(1);
    expect(textOf(empty[0] as ReactTestInstance)).toContain('connectPage.curves.emptyWindow');
  });

  it('opens the activity behind a table cell in the side panel', async () => {
    const { root } = await mount();
    const cell = root.root.findAll((n) => n.type === 'td' && n.props['data-window'])[1];
    await act(async () => {
      cell?.props.onClick();
    });
    expect(textOf(root.root)).toContain('preview:b2');
  });
});
