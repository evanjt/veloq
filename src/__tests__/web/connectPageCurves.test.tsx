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

const heartCurve = (secs: number[], bpm: number[], ids: string[], owed: number) => ({
  sport: 'Ride',
  secs,
  bpm,
  activityIds: ids,
  activities: {},
  startDate: null,
  endDate: null,
  days: 30,
  owed,
  computedAt: 0,
  source: 'veloq',
});

const heartAnswer = {
  curves: [
    {
      power: null,
      pace: null,
      hr: heartCurve([60, 300, 1200], [182, 165, 151], ['h1', 'h2', 'h3'], 0),
    },
    {
      power: null,
      pace: null,
      hr: heartCurve([300, 1200], [170, 158], ['h4', 'h5'], 40),
    },
  ],
  checkpoints: [
    {
      kind: 'duration',
      checkpoint: 300,
      windows: [
        {
          effort: effort(165, 'h2'),
          change: null,
          changeText: null,
          best: false,
        },
        {
          effort: effort(170, 'h4'),
          change: 5,
          changeText: { metricText: '+5 bpm', imperialText: '+5 bpm' },
          best: true,
        },
      ],
    },
  ],
};

const results = demoResults() as unknown as Record<string, unknown>;
const handlerOf = (reply: unknown) => (method: string) => {
  if (method === 'fitness.curveSet') return reply;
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

async function mount(
  hash = '#/curves?range=last30Days&w=prior,y2025',
  { reply = answer, methods }: { reply?: unknown; methods?: readonly string[] } = {}
) {
  const stand = fakePhone(handlerOf(reply), methods);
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

/** The phone's method list without `fitness.hrCurve`, and with it. */
const WITHOUT_HR = ['fitness.curveSet', 'fitness.powerCurve', 'fitness.paceCurve'];
const WITH_HR = [...WITHOUT_HR, 'fitness.hrCurve'];

/** Everything the rendered page holds as text and labels, for finding a control by its words. */
const shown = (root: ReactTestRenderer): string => JSON.stringify(root.toJSON());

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

  it('offers heart rate in the kind switch only when the phone lists fitness.hrCurve', async () => {
    const without = await mount('#/curves', { methods: WITHOUT_HR });
    expect(shown(without.root)).toContain('connectPage.compare.curve.power');
    expect(shown(without.root)).toContain('connectPage.compare.curve.pace');
    expect(shown(without.root)).not.toContain('connectPage.compare.curve.hr');
    without.root.unmount();
    const withIt = await mount('#/curves', { methods: WITH_HR });
    expect(shown(withIt.root)).toContain('connectPage.compare.curve.hr');
  });

  it('asks power for an address naming heart rate when the phone does not list it', async () => {
    const { stand } = await mount('#/curves?kind=hr', { methods: WITHOUT_HR });
    const ask = stand.callsOf('fitness.curveSet')[0]?.params as { kind: string };
    expect(ask.kind).toBe('power');
  });

  it('prints the count still owed in the legend row of a window that has activities owed', async () => {
    const { root } = await mount('#/curves?kind=hr&range=last30Days&w=prior', {
      reply: heartAnswer,
    });
    const row = (token: string) =>
      root.root.findAll(
        (n) => n.type === 'li' && n.props['data-window'] === token
      )[0] as ReactTestInstance;
    expect(textOf(row('prior'))).toContain('connectPage.curves.owed:{"count":40}');
    expect(textOf(row('scope'))).not.toContain('connectPage.curves.owed');
  });

  it('prints a pace checkpoint time with its seconds', async () => {
    const paced = {
      curves: [
        {
          power: null,
          pace: {
            sport: 'Run',
            distances: [400, 1000],
            times: [85, 230],
            activityIds: ['p1', 'p2'],
            activities: {},
          },
          hr: null,
        },
      ],
      checkpoints: [
        {
          kind: 'distance',
          checkpoint: 400,
          windows: [
            {
              effort: { ...effort(null, 'p1'), kind: 'distance', checkpoint: 400, time: 85 },
              change: null,
              changeText: null,
              best: true,
            },
          ],
        },
      ],
    };
    const { root } = await mount('#/curves?kind=pace&range=last30Days&w=prior', { reply: paced });
    const cells = root.root.findAll((n) => n.type === 'td' && n.props['data-window']);
    expect(textOf(cells[0] as ReactTestInstance)).toContain('1:25');
  });

  it('labels each checkpoint row with its own unit, so 5 s is not 0:00', async () => {
    const row = (checkpoint: number) => ({
      kind: 'duration',
      checkpoint,
      windows: [
        { effort: effort(330, 'a2'), change: null, changeText: null, best: false },
        { effort: effort(350, 'b2'), change: null, changeText: null, best: false },
        { effort: effort(null, null), change: null, changeText: null, best: false },
      ],
    });
    const spread = { ...answer, checkpoints: [5, 15, 30, 300].map(row) };
    const { root } = await mount('#/curves?range=last30Days&w=prior,y2025', { reply: spread });
    const headings = root.root
      .findAll((n) => n.type === 'th' && n.props.scope === 'row')
      .map((n) => textOf(n));
    expect(headings).toEqual(['5 s', '15 s', '30 s', '5 min']);
  });

  it('prints heart rate figures in beats per minute', async () => {
    const { root } = await mount('#/curves?kind=hr&range=last30Days&w=prior', {
      reply: heartAnswer,
    });
    const cells = root.root.findAll((n) => n.type === 'td' && n.props['data-window']);
    expect(textOf(cells[0] as ReactTestInstance)).toContain('165 bpm');
    expect(textOf(cells[1] as ReactTestInstance)).toContain('170 bpm');
  });
});
