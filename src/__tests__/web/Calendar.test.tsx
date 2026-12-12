import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { Chart } from '../../../web/connect/charts/Chart';
import { Lanes } from '../../../web/connect/charts/Lanes';
import { Tiles } from '../../../web/connect/pages/FitnessPane';
import { createWithKit as create } from '../__shared__/connectKit';
import { Curve } from '../../../web/connect/charts/Curve';
import { Histogram } from '../../../web/connect/charts/Histogram';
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

  /**
   * Scenario: the fitness page's timeline lanes and its tiles.
   *
   * Expected behaviour: lanes given dates as times label their x axis with calendar months, as the
   * fitness chart does; each tile carries its change against a week earlier.
   */

  describe('lanes on a time axis', () => {
    vaultIt('labels the x axis with months when the samples are dates', async () => {
      const xs = Array.from({ length: 120 }, (_, i) => Date.parse(day('2026-01-01', i)));
      const root = await mount(
        <Lanes
          xs={xs}
          xKind="time"
          xFormat={(value) => new Date(value).toISOString().slice(0, 10)}
          xTitle="Date"
          lanes={[
            {
              key: 'hrv',
              name: 'HRV',
              unit: 'ms',
              colour: 'var(--chart-a)',
              values: xs.map((_, i) => 50 + (i % 7)),
            },
          ]}
          label="Lanes"
          none="none"
          width={900}
        />
      );
      const labels = hosts(root, 'text').map(textOf);
      expect(labels.filter((text) => /^\d+ (Jan|Feb|Mar|Apr)$/.test(text)).length).toBeGreaterThan(
        3
      );
    });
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

    vaultIt('is an update notice, not an alert, when the phone lacks the method', async () => {
      const root = await mountConnectPageReadStates(
        <ReadNotice error={new ReadError('unsupported', 'x')} subject="Fitness" onRetry={() => 0} />
      );
      expect(withRole(root, 'alert')).toHaveLength(0);
      expect(withKit(root, 'state')).toHaveLength(1);
      expect(
        root.root.findAll((node) => node.props['data-read-error'] === 'unsupported')
      ).not.toHaveLength(0);
      expect(bareLines(root)).toHaveLength(0);
    });
  });

  describe('a read through Reading', () => {
    const answer = () => <span id="answer">here</span>;

    vaultIt('is a skeleton while it is on its way', async () => {
      const root = await mountConnectPageReadStates(
        <Reading
          subject="connectPage.read.subject.fitness"
          read={{
            data: undefined,
            error: null,
            loading: true,
            refreshing: false,
            retry: () => undefined,
          }}
        >
          {answer}
        </Reading>
      );
      expect(withKit(root, 'skeleton')).toHaveLength(1);
      expect(bareLines(root)).toHaveLength(0);
    });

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

  describe('a read through Reading, by shape', () => {
    const loading = {
      data: undefined,
      error: null,
      loading: true,
      refreshing: false,
      retry: () => undefined,
    };
    const withShape = (root: ReactTestRenderer, shape: string) =>
      root.root.findAll(
        (node) => typeof node.type === 'string' && node.props['data-skeleton-part'] === shape
      );

    vaultIt('draws rows with cells when the shape is rows', async () => {
      const root = await mountConnectPageReadStates(
        <Reading subject="connectPage.read.subject.fitness" read={loading} shape="rows">
          {() => null}
        </Reading>
      );
      const rows = withShape(root, 'row');
      expect(rows.length).toBeGreaterThan(1);
      for (const row of rows) expect(row.children.length).toBeGreaterThan(1);
    });

    vaultIt('draws one chart-sized block when the shape is chart', async () => {
      const root = await mountConnectPageReadStates(
        <Reading subject="connectPage.read.subject.fitness" read={loading} shape="chart">
          {() => null}
        </Reading>
      );
      expect(withShape(root, 'chart')).toHaveLength(1);
      expect(withShape(root, 'row')).toHaveLength(0);
    });

    vaultIt('draws a grid of cards when the shape is cards', async () => {
      const root = await mountConnectPageReadStates(
        <Reading subject="connectPage.read.subject.fitness" read={loading} shape="cards">
          {() => null}
        </Reading>
      );
      expect(withShape(root, 'card').length).toBeGreaterThan(1);
    });

    vaultIt('keeps bare lines when no shape is given', async () => {
      const root = await mountConnectPageReadStates(
        <Reading subject="connectPage.read.subject.fitness" read={loading}>
          {() => null}
        </Reading>
      );
      expect(withShape(root, 'row')).toHaveLength(0);
      expect(withShape(root, 'chart')).toHaveLength(0);
      expect(withShape(root, 'card')).toHaveLength(0);
    });
  });

  describe('a read held on screen and read again', () => {
    const held = (refreshing: boolean) => ({
      data: 1,
      error: null,
      loading: false,
      refreshing,
      retry: () => undefined,
    });
    const wrapper = (root: ReactTestRenderer) =>
      root.root.findAll(
        (node) => typeof node.type === 'string' && classes(node).includes('reading')
      );
    const progress = (root: ReactTestRenderer) => root.root.findAllByType('progress');

    vaultIt('marks the wrapper busy and shows a progress cue while refreshing', async () => {
      const root = await mountConnectPageReadStates(
        <Reading subject="connectPage.read.subject.fitness" read={held(true)}>
          {() => <span id="answer">here</span>}
        </Reading>
      );
      expect(wrapper(root)[0]!.props['aria-busy']).toBe('true');
      expect(progress(root)).toHaveLength(1);
      expect(root.root.findAll((node) => node.props.id === 'answer')).toHaveLength(1);
    });

    vaultIt('is neither busy nor showing a cue when not refreshing', async () => {
      const root = await mountConnectPageReadStates(
        <Reading subject="connectPage.read.subject.fitness" read={held(false)}>
          {() => <span id="answer">here</span>}
        </Reading>
      );
      expect(wrapper(root)[0]!.props['aria-busy']).toBeUndefined();
      expect(progress(root)).toHaveLength(0);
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

    vaultIt('says so through the empty state in a bar chart', async () => {
      const root = await mountConnectPageReadStates(
        <Chart
          kind="bar"
          categories={[]}
          series={[]}
          format={String}
          label="b"
          empty="nothing"
          none="-"
        />
      );
      expect(withKit(root, 'state')).toHaveLength(1);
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

    vaultIt('draws the tiles when the demo library answers the whole shape', async () => {
      const phone = fakePhone(
        (method, params) => answerAsk(demo, method, params as Record<string, unknown>).result
      );
      const root = await mountConnectPageReadStates(
        phone.wrap(
          <FitnessPage session={{} as Session} snapshot={snapshot} route={parse('#/fitness')} />
        )
      );
      expect(idsOf(root)).toContain('fitness-tiles');
    });
  });
});
