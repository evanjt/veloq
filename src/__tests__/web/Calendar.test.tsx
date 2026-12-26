import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { Chart } from '../../../web/connect/charts/Chart';
import { Tiles } from '../../../web/connect/pages/FitnessPane';
import { createWithKit as create } from '../__shared__/connectKit';
import { Curve } from '../../../web/connect/charts/Curve';
import { Histogram } from '../../../web/connect/charts/Histogram';
import { FillWeek } from '../../../web/connect/pages/CalendarLines';
import { FitnessPage } from '../../../web/connect/pages/Dashboard';
import { parse } from '../../../web/connect/router';
import { ReadError } from '../../../web/connect/query';
import type { Session, Snapshot } from '../../../web/connect/session';
import { Reading, ReadNotice } from '../../../web/connect/shell/StatePanes';
import { fakePhone } from '../__shared__/connectPhone';
import { demoScript } from '../__shared__/connectDemoLibrary';
import { answerAsk } from '../__shared__/connectPhoneShim';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
      }),
    ],
    1
  )
);

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount(element: React.ReactElement, width = 900) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element, {
      createNodeMock: () => ({ getBoundingClientRect: () => ({ width, left: 0 }) }),
    });
  });
  return root;
}

const hosts = (from: ReactTestRenderer | ReactTestInstance, type: string) =>
  ('root' in from ? from.root : from).findAll((node) => node.type === type);

const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const day = (start: string, n: number) =>
  new Date(Date.parse(start) + n * 86_400_000).toISOString().slice(0, 10);

async function mountConnectPageReadStates(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element);
  });
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
  return root;
}

const classes = (node: ReactTestInstance) => String(node.props.className ?? '').split(' ');

const withKit = (root: ReactTestRenderer, part: string) =>
  root.root.findAll((node) => typeof node.type === 'string' && node.props['data-kit'] === part);

const withRole = (root: ReactTestRenderer, role: string) =>
  root.root.findAll((node) => typeof node.type === 'string' && node.props.role === role);

const bareLines = (root: ReactTestRenderer) =>
  root.root.findAll(
    (node) =>
      node.type === 'p' && (classes(node).includes('notice') || classes(node).includes('empty'))
  );

const failedReads = (root: ReactTestRenderer) =>
  root.root.findAll(
    (node) => typeof node.type === 'string' && node.props['data-read-error'] === 'failed'
  );

const retries = (root: ReactTestRenderer) => root.root.findAllByType('button');

afterAll(settleVariants);

describe('connectFitnessTimeline', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
  });

  describe('tiles', () => {
    it('carry the change against the same figure a week earlier', async () => {
      const days = Array.from({ length: 10 }, (_, i) => ({
        date: day('2026-05-01', i),
        ctl: 50 + i,
        atl: 60 + 2 * i,
        rampRate: 1,
      }));
      const data = {
        days,
        form: days.map((d) => d.ctl - d.atl),
        formZone: days.map(() => 'greyZone'),
        formAsPercent: false,
      } as never;
      const root = await mount(<Tiles data={data} />);
      const text =
        hosts(root, 'span').map(textOf).join('|') + hosts(root, 'div').map(textOf).join('|');
      expect(text).toContain('+7.0');
      expect(text).toContain('+14.0');
    });
  });

  describe('the chart keyboard', () => {
    it('picks the crosshair index on Enter', async () => {
      const picked: number[] = [];
      const root = await mount(
        <Chart
          kind="bar"
          categories={['a', 'b', 'c']}
          series={[{ name: 's', colour: 'red', values: [1, 2, 3] }]}
          format={String}
          label="Bars"
          empty="none"
          none="none"
          onPick={(i) => picked.push(i)}
        />
      );
      const svg = hosts(root, 'svg').find((s) => s.props.role === 'group')!;
      await act(async () => {
        svg.props.onKeyDown({ key: 'ArrowRight', preventDefault() {} });
      });
      await act(async () => {
        hosts(root, 'svg')
          .find((s) => s.props.role === 'group')!
          .props.onKeyDown({ key: 'Enter', preventDefault() {} });
      });
      expect(picked).toEqual([0]);
    });
  });
});

describe('the week fill', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
  });

  const week = '2026-06-08';
  const older = '2026-05-18';
  const preview = (fromWeek: string) => ({
    fromWeek,
    fromEnd: day(fromWeek, 6),
    fromActivities: false,
    lines: [],
    weeks: [
      { week: '2026-06-01', planned: 2, done: 0, received: 0 },
      { week: older, planned: 1, done: 3, received: 0 },
    ],
  });

  const settle = async (root: ReactTestRenderer) => {
    for (let at = 0; at < 6; at += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    return root;
  };

  it('previews the week chosen from the list, not only last week', async () => {
    const phone = fakePhone((method, params) =>
      method === 'calendar.weekFillPreview'
        ? preview((params as { fromWeek: string }).fromWeek)
        : {}
    );
    const root = await mount(phone.wrap(<FillWeek week={week} />));
    await act(async () => {
      hosts(root, 'button')[0]!.props.onClick();
    });
    await settle(root);
    await act(async () => {
      hosts(root, 'select')[0]!.props.onChange({ currentTarget: { value: older } });
    });
    await settle(root);
    const asked = phone.callsOf('calendar.weekFillPreview').map((c) => c.params);
    expect(asked.at(-1)).toEqual(expect.objectContaining({ week, fromWeek: older }));
  });
});

describe('connectPageReadStates', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a panel's read fails, is still on its way, is unsupported by the
   * phone, or answers with nothing to draw.
   *
   * Expected behaviour: each state is drawn by the shared state components. A
   * failed read is a status with a retry, a read on its way is a skeleton, an
   * unsupported method and an empty answer are status states, and none is drawn
   * as a bare notice or empty line.
   */

  describe('a read that failed', () => {
    it.each([
      ['timeout', 'connectPage.read.timeout'],
      ['failed', 'connectPage.read.failed'],
    ] as const)('is a status with a retry when it %s', async (kind, wording) => {
      const retry = jest.fn();
      const root = await mountConnectPageReadStates(
        <ReadNotice error={new ReadError(kind, 'x')} subject="Fitness" onRetry={retry} />
      );
      expect(withRole(root, 'status')).toHaveLength(1);
      expect(withRole(root, 'alert')).toHaveLength(0);
      expect(JSON.stringify(root.toJSON())).toContain(wording);
      expect(retries(root)).toHaveLength(1);
      act(() => retries(root)[0]!.props.onClick());
      expect(retry).toHaveBeenCalledTimes(1);
      expect(bareLines(root)).toHaveLength(0);
    });
  });

  describe('a read through Reading', () => {
    const answer = () => <span id="answer">here</span>;

    it('is a status with a retry when it failed with nothing held', async () => {
      const root = await mountConnectPageReadStates(
        <Reading
          subject="connectPage.read.subject.fitness"
          read={{
            data: undefined,
            error: new ReadError('failed', 'x'),
            loading: false,
            refreshing: false,
            retry: () => undefined,
          }}
        >
          {answer}
        </Reading>
      );
      expect(withRole(root, 'alert')).toHaveLength(0);
      expect(failedReads(root)).toHaveLength(1);
      expect(retries(root)).toHaveLength(1);
    });

    it('keeps the held answer beside the notice when a refresh failed', async () => {
      const root = await mountConnectPageReadStates(
        <Reading
          subject="connectPage.read.subject.fitness"
          read={{
            data: 1,
            error: new ReadError('failed', 'x'),
            loading: false,
            refreshing: false,
            retry: () => undefined,
          }}
        >
          {answer}
        </Reading>
      );
      expect(failedReads(root)).toHaveLength(1);
      expect(root.root.findAll((node) => node.props.id === 'answer')).toHaveLength(1);
    });
  });

  describe('a chart with nothing to draw', () => {
    it.each([
      [
        'a line chart',
        <Curve
          key="c"
          xs={[]}
          ys={[]}
          xTicks={[]}
          xFormat={String}
          yFormat={String}
          xTitle="x"
          yTitle="y"
          colour="red"
          empty="nothing"
          label="c"
          readout={String}
        />,
      ],
      [
        'a histogram',
        <Histogram
          key="h"
          values={[]}
          format={String}
          count={String}
          binText={String}
          xTitle="x"
          yTitle="y"
          colour="red"
          empty="nothing"
          label="h"
        />,
      ],
    ])('says so through the empty state in %s', async (_name, chart) => {
      const root = await mountConnectPageReadStates(chart);
      expect(withKit(root, 'state')).toHaveLength(1);
      expect(JSON.stringify(root.toJSON())).toContain('nothing');
      expect(bareLines(root)).toHaveLength(0);
    });
  });

  describe('the fitness page against a phone whose reads all fail', () => {
    beforeEach(() => {
      (globalThis as { window?: unknown }).window = {
        location: { hash: '#/fitness', assign: () => undefined },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    });
    afterEach(() => {
      delete (globalThis as { window?: unknown }).window;
    });

    it('draws a failed read with a retry for each panel and no bare line', async () => {
      const phone = fakePhone(() => {
        throw new Error('the phone did not answer');
      });
      const snapshot = {
        libraryChanges: 0,
        state: { name: 'connected', methods: [] },
      } as unknown as Snapshot;
      const root = await mountConnectPageReadStates(
        phone.wrap(
          <FitnessPage session={{} as Session} snapshot={snapshot} route={parse('#/fitness')} />
        )
      );
      expect(failedReads(root).length).toBeGreaterThan(0);
      expect(retries(root).length).toBeGreaterThan(0);
      expect(bareLines(root)).toHaveLength(0);
    });
  });

  describe('the fitness page against a phone whose wellness answer is missing a field', () => {
    const demo = demoScript({ browserFingerprint: 'b', phoneProof: 'p', phoneFingerprint: 'f' });
    const snapshot = {
      libraryChanges: 0,
      state: { name: 'connected', methods: [] },
    } as unknown as Snapshot;

    beforeEach(() => {
      (globalThis as { window?: unknown }).window = {
        location: { hash: '#/fitness', assign: () => undefined },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
      delete (globalThis as { window?: unknown }).window;
      jest.restoreAllMocks();
    });

    const idsOf = (root: ReactTestRenderer) =>
      root.root.findAll((node) => typeof node.type === 'string').map((node) => node.props.id);

    it('draws the failed state in the wellness panels and every other panel as usual', async () => {
      const phone = fakePhone((method, params) => {
        const answer = answerAsk(demo, method, params as Record<string, unknown>).result as Record<
          string,
          unknown
        >;
        if (method !== 'fitness.wellness') return answer;
        const { form: _form, ...without } = answer;
        return without;
      });
      const root = await mountConnectPageReadStates(
        phone.wrap(
          <FitnessPage session={{} as Session} snapshot={snapshot} route={parse('#/fitness')} />
        )
      );
      const ids = idsOf(root);
      expect(ids).toContain('panel-wellness-chart');
      expect(ids).toContain('panel-marks-dots');
      expect(failedReads(root).length).toBeGreaterThan(0);
      expect(
        root.root.findAll((node) => node.props['data-read-error'] === 'failed')
      ).not.toHaveLength(0);
    });
  });
});
