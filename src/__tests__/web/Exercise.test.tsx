import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ExercisePage } from '../../../web/connect/pages/Exercise';
import { parse } from '../../../web/connect/router';
import { textContent } from '../__shared__/connectKit';
import { fakePhone } from '../__shared__/connectPhone';
import { dayText, groupedNumber } from '../../../web/connect/format';
import type { PageProps } from '../../../web/connect/pages/types';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@mantine/core', () =>
  require('../__shared__/moduleVariants').variants(
    '@mantine/core',
    [
      () => jest.requireActual('@mantine/core'),
      () => require('../__shared__/connectKitModal').withInlineModal(),
    ],
    1
  )
);

const SESSION = {
  activityId: 'a1',
  activityName: 'Session one',
  date: 100,
  bestSet: { weight: 40, repetitions: 5 },
  estimatedOneRepMax: 50,
};

const phoneWith = (records: object) =>
  fakePhone((method) => {
    if (method === 'strength.exercise')
      return {
        weightSymbol: 'kg',
        exerciseCategory: 3,
        exerciseName: 'Goblet press',
        sessions: [SESSION],
        records,
      };
    return null;
  });

const phone = phoneWith({});

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount(held = phone) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      held.wrap(
        <ExercisePage
          session={null as never}
          snapshot={null as never}
          route={parse('#/exercise/3')}
        />
      )
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return root;
}

const demo = demoResults() as unknown as Record<string, unknown>;

const poundDetail = {
  weightSymbol: 'lb',
  exerciseCategory: 7,
  exerciseName: 'Bench press',
  sessions: [
    {
      activityId: 'a2',
      activityName: 'Push day',
      date: 1_700_086_400,
      bestSet: { weight: 164.2, repetitions: 8 },
      estimatedOneRepMax: 208,
    },
    {
      activityId: 'a1',
      activityName: 'Earlier push',
      date: 1_700_000_000,
      bestSet: { weight: 154.3, repetitions: 8 },
      estimatedOneRepMax: 195,
    },
  ],
  records: {
    bestSet: {
      activityId: 'a2',
      activityName: 'Push day',
      date: 1_700_086_400,
      bestSet: { weight: 164.2, repetitions: 8 },
      estimatedOneRepMax: 208,
    },
    oneRepMax: { activityId: 'a2', date: 1_700_086_400, value: 208 },
    bestVolume: { activityId: 'a2', date: 1_700_086_400, value: 4274.4 },
  },
};

const phoneConnectPageExerciseUnits = fakePhone((method) => {
  if (method === 'strength.exercise') return poundDetail;
  if (method === 'strength.screen')
    return { ...(demo['strength.screen'] as object), weightSymbol: 'lb' };
  throw new Error(`unexpected read ${method}`);
});

async function mountConnectPageExerciseUnits() {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  const props = {
    route: parse('#/exercise/7'),
    session: undefined,
    snapshot: undefined,
  } as unknown as PageProps;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(phoneConnectPageExerciseUnits.wrap(<ExercisePage {...props} />));
  });
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
  return root;
}

const textOf = (node: unknown): string => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (node === null || typeof node !== 'object') return '';
  const children = (node as { children?: unknown[] }).children ?? [];
  return children.map(textOf).join(' ');
};

afterAll(settleVariants);

describe('connectPageExercise', () => {
  beforeAll(() => {
    useVariant('@mantine/core', 0);
  });

  /**
   * Scenario: the page of one strength exercise with sessions on the phone.
   *
   * Expected behaviour: it opens with the shared detail header, whose More menu holds a Compare
   * item addressed to the exercise compare view; the name stays in the top bar and is not repeated
   * as a card title.
   */

  describe('the exercise page', () => {
    vaultIt(
      'has the detail header with a Compare item in More, and no card repeating the name',
      async () => {
        const root = await mount();
        const header = root.root.findAll((node) => node.props['data-kit'] === 'detail-header');
        expect(header.length).toBeGreaterThan(0);
        const more = root.root.findAll(
          (node) => node.type === 'button' && node.props['aria-haspopup'] === 'menu'
        )[0]!;
        await act(async () => more.props.onClick());
        const item = root.root.findAll(
          (node) =>
            node.props.role === 'menuitem' && textContent(node) === 'connectPage.compare.open'
        )[0]!;
        expect(item.props.href).toBe('#/compare?kind=exercises&ids=3');
        const titles = root.root
          .findAll((node) => node.type === 'h2' || node.type === 'h3')
          .map((node) => textContent(node));
        expect(titles).not.toContain('Goblet press');
        root.unmount();
      }
    );

    vaultIt(
      'states each record once, as a tile of the records strip, and not in the facts line',
      async () => {
        const root = await mount(
          phoneWith({
            bestSet: SESSION,
            oneRepMax: { value: 50, activityId: 'a1', date: 100 },
            bestVolume: { value: 200, activityId: 'a1', date: 100 },
          })
        );
        const strip = root.root.findByProps({ id: 'exercise-records', 'data-kit': 'stat-strip' });
        const labels = strip
          .findAll((node) => node.props['data-kit'] === 'stat-label')
          .map((node) => textContent(node));
        expect(labels).toEqual([
          'strength.bestSet',
          'strength.estimatedOneRepMax',
          'strength.bestVolume',
        ]);
        const facts = root.root
          .findAll((node) => node.props['data-kit'] === 'detail-header')
          .map((node) => textContent(node))
          .join(' ');
        expect(facts).not.toContain('strength.bestSet');
        root.unmount();
      }
    );
  });
});

describe('connectPageExerciseUnits', () => {
  beforeAll(() => {
    useVariant('@mantine/core', 1);
  });

  /**
   * Scenario: a pound athlete opens an exercise page on the desktop, linked to a phone whose engine
   * answers every weight in pounds with the symbol `lb`.
   *
   * Expected behaviour: the best set, the one-rep estimate, the records and the chart read the
   * engine's values with `lb`, and no `kg` appears anywhere on the page.
   */

  describe('the exercise page for a pound athlete', () => {
    it('prints the engine’s pound values with lb and never kg', async () => {
      const root = await mountConnectPageExerciseUnits();
      const text = textOf(root.toJSON());
      expect(text).toContain('164.2 lb');
      expect(text).toContain('208 lb');
      expect(text).toContain(`${groupedNumber(4274.4)} lb`);
      expect(text).not.toMatch(/\bkg\b/);
    });

    it('writes each session’s day in the page’s day format and never as an ISO string', async () => {
      const root = await mountConnectPageExerciseUnits();
      const text = textOf(root.toJSON());
      expect(text).toContain(dayText(1_700_086_400));
      expect(text).not.toContain('2023-11-15');
    });
  });
});
