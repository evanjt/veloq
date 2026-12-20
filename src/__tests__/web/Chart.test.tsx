import {
  act,
  type ReactTestInstance,
  type ReactTestRenderer,
  create as createConnectPageFitnessForm,
  create as createConnectPageRouteDetail,
} from 'react-test-renderer';
import { ActivityPage } from '../../../web/connect/pages/ActivityPage';
import { Chart } from '../../../web/connect/charts/Chart';
import { Curve } from '../../../web/connect/charts/Curve';
import { factsOfDetail } from '../../../web/connect/activity';
import { Histogram } from '../../../web/connect/charts/Histogram';
import { widerRange } from '../../../web/connect/fitness';
import { ValueGrid } from '../../../web/connect/charts/Axes';
import { Lanes } from '../../../web/connect/charts/Lanes';
import { Sparkline } from '../../../web/connect/charts/Sparkline';
import {
  TEXT_PX,
  chartMargins,
  estimateWidth,
  plotBox,
  sparkPoints,
  tooltipLeft,
} from '../../../web/connect/charts/scale';
import type { ChartData } from '../../../web/connect/chart';
import type { FfiActivityRecord, Methods } from '../../../web/connect/schema';
import { createWithKit as create, withKit, textContent } from '../__shared__/connectKit';
import { installHashWindow } from '../__shared__/connectHashWindow';
import { dayTextOf } from '../../../web/connect/format';
import { LoadDots, Tiles, WellnessPanel } from '../../../web/connect/pages/FitnessPane';
import { RoutesMap } from '../../../web/connect/map/RoutesMap';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import type { Route } from '../../../web/connect/router';
import { saveBytes, saveText } from '../../../web/connect/download';
import { DataTable, ToastProvider } from '../../../web/connect/ui';
import { demoScript } from '../__shared__/connectDemoLibrary';
import { answerAsk } from '../__shared__/connectPhoneShim';
import { fakePhone } from '../__shared__/connectPhone';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, options?: object) =>
            options ? `${key} ${JSON.stringify(options)}` : key,
          i18n: { language: 'en-GB' },
        }),
      }),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, values?: { count?: number }) =>
            values?.count === undefined ? key : `${key}:${values.count}`,
          i18n: { language: 'en' },
        }),
      }),
    ],
    1
  )
);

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

jest.mock('@mantine/notifications', () =>
  require('../__shared__/moduleVariants').variants(
    '@mantine/notifications',
    [
      () => jest.requireActual('@mantine/notifications'),
      () => ({
        ...jest.requireActual('@mantine/notifications'),
        ...require('../__shared__/connectNotificationsStandIn'),
      }),
    ],
    1
  )
);

jest.mock('../../../web/connect/download', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../web/connect/download',
    [
      () => jest.requireActual('../../../web/connect/download'),
      () => ({
        saveText: jest.fn(),
        saveBytes: jest.fn(),
      }),
    ],
    1
  )
);

const RECORD = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:00:00',
} as unknown as FfiActivityRecord;

const SAMPLES = 600;

const wave = (base: number, amplitude: number) =>
  Array.from({ length: SAMPLES }, (_, i) => base + amplitude * Math.sin(i / 25));

const DATA: ChartData = {
  time: Array.from({ length: SAMPLES }, (_, i) => i * 6),
  distance: Array.from({ length: SAMPLES }, (_, i) => i * 41.5),
  series: {
    altitude: wave(420, 60),
    heartrate: wave(140, 20),
    watts: wave(210, 90),
    velocity: wave(8, 2),
    wbal: wave(14_000, 6_000),
    grade: wave(0, 5),
    gap: wave(5, 1),
  },
};

const LANE_KEYS = ['altitude', 'heartrate', 'watts', 'velocity', 'gap', 'grade', 'wbal'];

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount(element: React.ReactElement, width?: number) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element, {
      createNodeMock: () => ({
        getBoundingClientRect: () => ({ width: width ?? 640, left: 0 }),
      }),
    });
  });
  return root;
}

const hosts = (from: ReactTestRenderer | ReactTestInstance, type: string) =>
  ('root' in from ? from.root : from).findAll((node) => node.type === type);

const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const num = (value: unknown) => Number(value);

function extent(node: ReactTestInstance) {
  const text = textOf(node);
  const w = estimateWidth(text);
  const x = num(node.props.x);
  const anchor = node.props.textAnchor;
  const left = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
  return { text, left, right: left + w, y: num(node.props.y) };
}

const page = (onRange?: (range: unknown) => void) => (
  <ActivityPage
    id="ride-3"
    record={RECORD}
    detail={undefined}
    data={DATA}
    {...(onRange ? { onRange } : {})}
  />
);

async function mountWithEveryLane() {
  const root = await mount(page());
  const off = hosts(root, 'button').filter(
    (b) => b.props['data-kit'] === 'chip' && b.props['aria-pressed'] === false
  );
  for (const chip of off) {
    await act(async () => {
      chip.props.onClick();
    });
  }
  return root;
}

const LOAD_TREND = { slope: 1e-9, intercept: -1_700_000_000_000 * 1e-9 + 60, spread: 5 };

const LINE = { ascent: 1.066, descent: 0.3 };

function lineBox(node: ReactTestInstance) {
  const { text, left, right, y } = extent(node);
  const dy =
    typeof node.props.dy === 'string' && node.props.dy.endsWith('em')
      ? Number.parseFloat(node.props.dy)
      : 0;
  const baseline = y + dy * TEXT_PX;
  return {
    text,
    left,
    right,
    top: baseline - LINE.ascent * TEXT_PX,
    bottom: baseline + LINE.descent * TEXT_PX,
  };
}

function meeting(texts: ReactTestInstance[]): string[] {
  const boxes = texts.map(lineBox);
  return boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => `${a.text} / ${b.text}`)
  );
}

const pointerEvent = (clientX: number) => ({
  clientX,
  button: 0,
  pointerId: 1,
  currentTarget: {
    getBoundingClientRect: () => ({ left: 0 }),
    setPointerCapture: () => undefined,
  },
});

const plotOf = (root: ReactTestRenderer) =>
  hosts(root, 'svg').find((s) => s.props.role === 'group' && s.props['aria-label'])!;

const tipOf = (root: ReactTestRenderer) =>
  hosts(root, 'div').find((d) => d.props.className === 'chart-tooltip');

const resetOf = (root: ReactTestRenderer) =>
  hosts(root, 'button').find((b) => textOf(b) === 'connectPage.chart.reset');

type Wellness = Methods['fitness.wellness']['result'];

type Screen = Methods['fitness.screen']['result'];

const day = (date: string, ctl: number | null, atl: number | null) => ({
  date,
  ctl,
  atl,
  rampRate: null,
  hrv: null,
  restingHr: null,
  weight: null,
  sleepSecs: null,
  sleepScore: null,
  soreness: null,
  fatigue: null,
  stress: null,
  mood: null,
  motivation: null,
  sportLoad: [],
  source: null,
  loadSource: null,
  hrvSource: null,
  restingHrSource: null,
  weightSource: null,
  sleepSource: null,
  bodySource: null,
  hrvMethod: null,
  loadComputed: false,
  steps: null,
  stepsSource: null,
  vo2max: null,
  vo2maxSource: null,
  bodyFat: null,
  garmin: null,
});

const PERCENT_WELLNESS: Wellness = {
  days: [day('2026-03-01', 80, 60), day('2026-03-02', 100, 70), day('2026-03-03', 0, 10)],
  coverage: 'loaded',
  form: [25, 30, null],
  formZone: ['fresh', 'transition', null],
  formText: ['+25%', '+30%', null],
  tsbText: ['+20', '+30', null],
  fitnessText: ['80', '100', '0'],
  fatigueText: ['60', '70', '10'],
  formAsPercent: true,
  formZoneEdges: [-20, -5, 10, 30],
};

function mountConnectPageFitnessForm(element: React.ReactElement) {
  let root!: ReturnType<typeof createConnectPageFitnessForm>;
  act(() => {
    root = createConnectPageFitnessForm(withKit(element));
  });
  return root;
}

const chartOf = (element: React.ReactElement) =>
  mountConnectPageFitnessForm(element).root.findByType(Chart).props;

const textOfConnectPageFitnessForm = (element: React.ReactElement) =>
  JSON.stringify(mountConnectPageFitnessForm(element).toJSON());

const DAY = 86_400;

const SCRIPT = demoScript({
  browserFingerprint: 'a',
  phoneProof: 'b',
  phoneFingerprint: 'c',
});

const ATTEMPTS = {
  best: { activityId: 'p2' },
  performances: [
    {
      activityId: 'p1',
      name: 'Mon',
      date: 1_700_000_000,
      speed: 4,
      movingTime: 700,
    },
    {
      activityId: 'p2',
      name: 'Tue',
      date: 1_700_000_000 + DAY,
      speed: 5,
      movingTime: 600,
    },
    {
      activityId: 'p3',
      name: 'Wed',
      date: 1_700_000_000 + 2 * DAY,
      speed: 4.5,
      movingTime: 650,
    },
    {
      activityId: 'p4',
      name: 'Thu',
      date: 1_700_000_000 + 3 * DAY,
      speed: 4.2,
      movingTime: 680,
    },
  ],
  histograms: {
    forward: { startSecs: 600, binWidthSecs: 30, counts: [1, 1, 2] },
    reverse: null,
  },
};

const PERFORMANCE = {
  chartData: {
    points: ATTEMPTS.performances.map((p) => ({
      activityId: p.activityId,
      activityName: p.name,
      activityDate: p.date,
      speed: p.speed,
      sectionTime: p.movingTime,
      isBest: p.activityId === 'p2',
    })),
  },
  histograms: ATTEMPTS.histograms,
  trendCurves: { forwardTime: null },
  recordProgression: { forward: [], reverse: [] },
  curves: null,
};

const WRITES = new Set([
  'route.excludeActivity',
  'route.includeActivity',
  'route.rename',
  'route.setReference',
  'route.resetReference',
]);

function fakeSession(
  refuse?: string,
  performance: unknown = PERFORMANCE,
  methods?: readonly string[]
) {
  const writes: [string, { activityId: string; id?: string }][] = [];
  const phone = fakePhone((method, params) => {
    if (WRITES.has(method)) {
      if (refuse) throw new Error(refuse);
      writes.push([method, params as { activityId: string; id?: string }]);
      return { ok: true };
    }
    switch (method) {
      case 'routes.screen':
        return {
          groups: [],
          filteredGroupCount: 0,
          hasMoreGroups: false,
          sections: [],
          filteredSectionCount: 0,
          hasMoreSections: false,
        };
      case 'route.detail':
        return {
          group: { customName: 'Loop', activityIds: ['p1', 'p2', 'p3', 'p4'] },
          distanceMeters: 1000,
          elevationGainMeters: 10,
          excludedAttempts: [
            {
              activityId: 'x9',
              name: 'Sunday spin',
              date: 1_700_000_000 - DAY,
              movingTime: 1234,
            },
          ],
        };
      case 'route.attempts':
        return ATTEMPTS;
      case 'route.performance':
        return performance;
      case 'export.routeGpx':
      case 'export.routeFit': {
        const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
        if (answer.error !== undefined) throw new Error(answer.error);
        return answer.result;
      }
      default:
        throw new Error(`unexpected read ${method}`);
    }
  }, methods);
  return { phone, writes };
}

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mountConnectPageRouteDetail(node: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = createConnectPageRouteDetail(node);
  });
  await settle();
  return root;
}

const route: Route = { screen: 'route', id: 'r1', query: [] };

const pageConnectPageRouteDetail = (session: ReturnType<typeof fakeSession>) =>
  session.phone.wrap(
    <ToastProvider dismissLabel="dismiss">
      <RoutesPage route={route} />
    </ToastProvider>
  );

const rowOf = (root: ReactTestRenderer, id: string): ReactTestInstance =>
  root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] === id)[0] as never;

const click = (row: ReactTestInstance, modifier: 'ctrl' | 'none') =>
  act(async () => {
    row.props.onClick({
      shiftKey: false,
      ctrlKey: modifier === 'ctrl',
      metaKey: false,
      stopPropagation: () => undefined,
    });
  });

const buttonLabelled = (root: ReactTestRenderer, key: string) =>
  root.root.findAll(
    (node) => node.type === 'button' && node.findAll((n) => n.children.includes(key)).length > 0
  )[0] as ReactTestInstance;

const headerTrigger = (root: ReactTestRenderer, label: string) =>
  root.root
    .findAllByProps({ id: 'route-header' })[0]!
    .findAll(
      (node) =>
        node.type === 'button' &&
        node.props['aria-haspopup'] === 'menu' &&
        textContent(node) === label
    )[0]!;

const routeMenuTrigger = (root: ReactTestRenderer) =>
  headerTrigger(root, 'connectPage.activity.more');

const exportMenuTrigger = (root: ReactTestRenderer) =>
  headerTrigger(root, 'connectPage.exportMenu.label');

async function chooseFromMenu(
  root: ReactTestRenderer,
  label: string,
  trigger: (root: ReactTestRenderer) => ReactTestInstance = routeMenuTrigger
) {
  await act(async () => trigger(root).props.onClick());
  const item = root.root.findAll(
    (node) =>
      node.type === 'button' && node.props.role === 'menuitem' && textContent(node) === label
  )[0];
  if (!item) throw new Error(`no menu item ${label}`);
  await act(async () => item.props.onClick());
  await settle();
}

const toasts = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'div' && node.props['data-kit'] === 'toast');

async function selectTwoAndExclude(root: ReactTestRenderer) {
  await click(rowOf(root, 'p3'), 'none');
  await click(rowOf(root, 'p4'), 'ctrl');
  await act(async () => {
    buttonLabelled(root, 'connectPage.routes.excludeSelected').props.onClick();
  });
  await settle();
}

const WITHOUT_ROUTE_COURSES = {
  includes: (method: string) => !method.startsWith('export.route'),
} as unknown as readonly string[];

const DEMO_ROUTE: Route = { screen: 'route', id: 'route-0', query: [] };

afterAll(settleVariants);

describe('connectPageChartKit', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@mantine/core', 0);
    useVariant('@mantine/notifications', 0);
    useVariant('../../../web/connect/download', 0);
  });

  /**
   * Scenario: the activity page stacks every recorded stream in a lane on one x
   * axis, and the fitness page draws dated scatters, calendars and curves, in
   * cards of any width.
   *
   * Expected behaviour: the drawing takes the width its element measures and its
   * text is 12 px; every axis label and title lies inside the drawing at 320 and
   * 1600 px; a lane is drawn for each stream with samples, W'bal and grade among
   * them; one crosshair runs through every lane and the readout names each lane;
   * a brush reports the sample indexes it covers and a reset reports null; a
   * scatter by date spaces its dots by days and draws a trend.
   */

  installHashWindow();

  /** Where a text node's glyphs lie: its left and right edges in the drawing. */

  describe.each([320, 1600])('the activity page lanes at %i px', (width) => {
    vaultIt(
      'draws at the measured width with 12 px text and keeps every label inside',
      async () => {
        const root = await mount(page(), width);
        const [svg] = hosts(root, 'svg').filter(
          (s) => s.props.role === 'group' && s.props['aria-label']
        );
        expect(svg).toBeDefined();
        expect(num(svg!.props.width)).toBe(width);
        expect(num(svg!.props.fontSize)).toBe(12);
        const height = num(svg!.props.height);
        const texts = hosts(svg!, 'text');
        expect(texts.length).toBeGreaterThan(LANE_KEYS.length * 2);
        for (const node of texts) {
          const { text, left, right, y } = extent(node);
          expect({ text, inside: left >= 0 && right <= width }).toEqual({ text, inside: true });
          expect({ text, below: y >= 0 && y <= height }).toEqual({ text, below: true });
        }
      }
    );
  });

  describe('lanes without a controlled crosshair', () => {
    it('keeps its own crosshair when the page passes no position', async () => {
      const root = await mount(
        <Lanes
          xs={[0, 1, 2, 3]}
          xKind="number"
          xFormat={(i) => `day ${i}`}
          xTitle="Day"
          lanes={[
            {
              key: 'hrv',
              name: 'HRV',
              unit: 'ms',
              colour: 'var(--chart-a)',
              values: [50, 52, 48, 55],
            },
          ]}
          label="Wellness"
          none="–"
          width={640}
        />
      );
      const [svg] = hosts(root, 'svg').filter((s) => s.props.role === 'group');
      await act(async () => {
        svg!.props.onPointerMove({
          clientX: 300,
          currentTarget: { getBoundingClientRect: () => ({ left: 0 }) },
        });
      });
      expect(hosts(root, 'line').filter((l) => l.props.className === 'crosshair')).toHaveLength(1);
    });
  });

  describe('lanes without a controlled crosshair', () => {
    it('keeps its own crosshair when the page passes no position', async () => {
      const root = await mount(
        <Lanes
          xs={[0, 1, 2, 3]}
          xKind="number"
          xFormat={(i) => `day ${i}`}
          xTitle="Day"
          lanes={[
            {
              key: 'hrv',
              name: 'HRV',
              unit: 'ms',
              colour: 'var(--chart-a)',
              values: [50, 52, 48, 55],
            },
          ]}
          label="Wellness"
          none="–"
          width={640}
        />
      );
      const [svg] = hosts(root, 'svg').filter((s) => s.props.role === 'group');
      await act(async () => {
        svg!.props.onPointerMove({
          clientX: 300,
          currentTarget: { getBoundingClientRect: () => ({ left: 0 }) },
        });
      });
      expect(hosts(root, 'line').filter((l) => l.props.className === 'crosshair')).toHaveLength(1);
    });
  });

  /** The page with every stream's chip pressed on, since a first view opens four lanes. */

  describe('the activity page lanes', () => {
    it('opens on the first four lanes and leaves the rest to their chips', async () => {
      const root = await mount(page());
      const lanes = hosts(root, 'g').filter((g) => g.props['data-lane']);
      expect(lanes.map((g) => g.props['data-lane'])).toEqual(LANE_KEYS.slice(0, 4));
    });

    it('draws a lane for each stream with samples, W balance and grade included, each titled with its unit', async () => {
      const root = await mountWithEveryLane();
      const lanes = hosts(root, 'g').filter((g) => g.props['data-lane']);
      expect(lanes.map((g) => g.props['data-lane'])).toEqual(LANE_KEYS);
      const titles = hosts(root, 'text')
        .filter((n) => n.props.className === 'title')
        .map(textOf);
      expect(titles).toEqual(
        expect.arrayContaining([
          'connectPage.chart.power (W)',
          'connectPage.chart.heartRate (bpm)',
          'connectPage.chart.wbal (kJ)',
          'connectPage.chart.grade (%)',
        ])
      );
    });

    it('runs one crosshair through every lane and reads every lane out', async () => {
      const root = await mountWithEveryLane();
      const [svg] = hosts(root, 'svg').filter(
        (s) => s.props.role === 'group' && s.props['aria-label']
      );
      await act(async () => {
        svg!.props.onPointerMove({
          clientX: 300,
          currentTarget: { getBoundingClientRect: () => ({ left: 0 }) },
        });
      });
      expect(hosts(root, 'line').filter((l) => l.props.className === 'crosshair')).toHaveLength(1);
      expect(
        hosts(root, 'circle').filter((c) => c.props.className === 'crosshair-dot')
      ).toHaveLength(LANE_KEYS.length);
      const readout = textOf(hosts(root, 'p').find((p) => p.props.className === 'readout')!);
      // The tooling project holds no locale resources, so the readout carries each lane's key.
      for (const name of ['elevation', 'heartRate', 'power', 'speed', 'grade', 'wbal']) {
        expect(readout).toContain(`connectPage.chart.${name}`);
      }
      const xs = new Set(
        hosts(root, 'circle')
          .filter((c) => c.props.className === 'crosshair-dot')
          .map((c) => c.props.cx)
      );
      expect(xs.size).toBe(1);
    });

    it('reports the samples a brush covers, zooms every lane to them and reports null on reset', async () => {
      const ranges: unknown[] = [];
      const root = await mount(page((range) => ranges.push(range)));
      const [svg] = hosts(root, 'svg').filter(
        (s) => s.props.role === 'group' && s.props['aria-label']
      );
      const target = { getBoundingClientRect: () => ({ left: 0 }) };
      const event = (clientX: number) => ({
        clientX,
        button: 0,
        pointerId: 1,
        currentTarget: { ...target, setPointerCapture: () => undefined },
      });
      await act(async () => svg!.props.onPointerDown(event(200)));
      await act(async () => svg!.props.onPointerMove(event(320)));
      await act(async () => svg!.props.onPointerUp(event(320)));
      expect(ranges).toHaveLength(1);
      const range = ranges[0] as { from: number; to: number };
      expect(range.from).toBeGreaterThan(0);
      expect(range.to).toBeGreaterThan(range.from);
      expect(range.to).toBeLessThan(SAMPLES - 1);
      const reset = hosts(root, 'button').find((b) => textOf(b) === 'connectPage.chart.reset');
      expect(reset).toBeDefined();
      await act(async () => reset!.props.onClick());
      expect(ranges).toEqual([range, null]);
      expect(
        hosts(root, 'button').find((b) => textOf(b) === 'connectPage.chart.reset')
      ).toBeUndefined();
    });

    it('treats a click without a drag as no brush', async () => {
      const ranges: unknown[] = [];
      const root = await mount(page((range) => ranges.push(range)));
      const [svg] = hosts(root, 'svg').filter(
        (s) => s.props.role === 'group' && s.props['aria-label']
      );
      const event = (clientX: number) => ({
        clientX,
        button: 0,
        pointerId: 1,
        currentTarget: {
          getBoundingClientRect: () => ({ left: 0 }),
          setPointerCapture: () => undefined,
        },
      });
      await act(async () => svg!.props.onPointerDown(event(250)));
      await act(async () => svg!.props.onPointerUp(event(251)));
      expect(ranges).toEqual([]);
    });
  });

  /** A line over a date axis in milliseconds, as the engine's read gives it. */

  describe('a scatter by date', () => {
    const DAYS = ['2026-01-01', '2026-01-02', '2026-03-01', '2026-03-02'];
    const element = (width: number) => (
      <Chart
        kind="scatter"
        categories={DAYS}
        x={{ values: DAYS.map((day) => Date.parse(day)), kind: 'time' }}
        series={[{ name: 'Ride', colour: 'var(--sport-ride)', values: [40, 55, 70, 90] }]}
        format={(v) => String(Math.round(v))}
        xTitle="Date"
        yTitle="Load (load)"
        label="Activities by load"
        empty="none"
        none="–"
        trend={LOAD_TREND}
        width={width}
      />
    );

    it('spaces dots by the days between them and draws a trend band', async () => {
      const root = await mount(element(600));
      const dots = hosts(root, 'circle').filter((c) => c.props.className?.startsWith('mark-dot'));
      expect(dots).toHaveLength(4);
      const cx = dots.map((d) => num(d.props.cx));
      const first = cx[1]! - cx[0]!;
      const gap = cx[2]! - cx[1]!;
      // Jan 2 to Mar 1 is 58 days against 1 day from Jan 1 to Jan 2.
      expect(gap / first).toBeCloseTo(58, 0);
      expect(hosts(root, 'path').some((p) => p.props.className === 'trend-band')).toBe(true);
      expect(hosts(root, 'line').some((l) => l.props.className === 'trend-line')).toBe(true);
    });

    it('draws a step line that holds each value until the next date and runs on to the last', async () => {
      const stepped = (
        <Chart
          kind="scatter"
          categories={DAYS}
          x={{ values: DAYS.map((day) => Date.parse(day)), kind: 'time' }}
          series={[{ name: 'Ride', colour: 'var(--sport-ride)', values: [90, 70, 55, 40] }]}
          steps={{
            name: 'Record',
            colour: 'var(--sport-run)',
            points: [
              [Date.parse(DAYS[0]!), 90],
              [Date.parse(DAYS[2]!), 55],
            ],
          }}
          format={(v) => String(Math.round(v))}
          label="Activities by load"
          empty="none"
          none="–"
          width={600}
        />
      );
      const root = await mount(stepped);
      const path = hosts(root, 'path').find((p) =>
        String(p.props.className).includes('mark-steps')
      );
      // Move to the first step, hold across to the second date, drop to its value, hold to the end.
      expect(String(path?.props.d)).toMatch(/^M[\d.]+ [\d.]+H[\d.]+V[\d.]+H[\d.]+$/);
      const legend = hosts(root, 'button').flatMap((button) =>
        button
          .findAll(() => true)
          .flatMap((node) => node.children.filter((child) => typeof child === 'string'))
      );
      expect(legend).toContain('Record');
      const none = await mount(
        <Chart
          kind="scatter"
          categories={DAYS}
          x={{ values: DAYS.map((day) => Date.parse(day)), kind: 'time' }}
          series={[{ name: 'Ride', colour: 'var(--sport-ride)', values: [90, 70, 55, 40] }]}
          steps={{ name: 'Record', colour: 'var(--sport-run)', points: [] }}
          format={(v) => String(Math.round(v))}
          label="Activities by load"
          empty="none"
          none="–"
          width={600}
        />
      );
      expect(
        hosts(none, 'path').some((p) => String(p.props.className).includes('mark-steps'))
      ).toBe(false);
    });

    it.each([320, 1600])('keeps every label inside a drawing %i px wide', async (width) => {
      const root = await mount(element(width));
      for (const node of hosts(root, 'text')) {
        const { text, left, right } = extent(node);
        expect({ text, inside: left >= 0 && right <= width }).toEqual({ text, inside: true });
      }
    });

    it('shows the readout of the dot under the pointer', async () => {
      const root = await mount(element(600));
      const [svg] = hosts(root, 'svg').filter(
        (s) => s.props.role === 'group' && s.props['aria-label']
      );
      await act(async () => {
        svg!.props.onPointerMove({
          clientX: 590,
          currentTarget: { getBoundingClientRect: () => ({ left: 0 }) },
        });
      });
      expect(textOf(hosts(root, 'p').find((p) => p.props.className === 'readout')!)).toContain(
        '90'
      );
    });
  });

  describe('the other kinds', () => {
    it.each([320, 1600])('draws a curve whose labels fit %i px', async (width) => {
      const root = await mount(
        <Curve
          xs={[1, 5, 30, 60, 300, 1200, 3600]}
          ys={[1200, 900, 600, 480, 330, 270, 230]}
          xTicks={[1, 5, 15, 30, 60, 300, 1200, 3600]}
          xFormat={(s) => `${s} s`}
          yFormat={(w) => String(w)}
          xTitle="Duration"
          yTitle="Power (W)"
          colour="var(--colour-stream-power)"
          label="Power curve"
          empty="none"
          readout={(x, y) => `${x} s ${y} W`}
          width={width}
        />
      );
      const texts = hosts(root, 'text');
      expect(texts.length).toBeGreaterThan(4);
      for (const node of texts) {
        const { text, left, right } = extent(node);
        expect({ text, inside: left >= 0 && right <= width }).toEqual({ text, inside: true });
      }
    });

    it('draws a histogram bar per bin, and says so when empty', async () => {
      const histogram = await mount(
        <Histogram
          values={[1, 2, 2, 3, 3, 3, 8]}
          bins={4}
          format={String}
          count={String}
          binText={(a, b, n) => `${a}–${b}: ${n}`}
          xTitle="Load"
          yTitle="Activities"
          colour="var(--colour-chart-series)"
          label="Distribution"
          empty="none"
          width={400}
        />
      );
      expect(hosts(histogram, 'rect').filter((r) => r.props.className === 'mark-bar')).toHaveLength(
        4
      );

      const empty = await mount(
        <Histogram
          values={[]}
          bins={4}
          format={String}
          count={String}
          binText={(a, b, n) => `${a}–${b}: ${n}`}
          xTitle="Load"
          yTitle="Activities"
          colour="var(--colour-chart-series)"
          label="Distribution"
          empty="No days"
          width={400}
        />
      );
      expect(
        textOf(
          empty.root.findAll(
            (node) => typeof node.type === 'string' && node.props['data-kit'] === 'state'
          )[0]!
        )
      ).toBe('No days');
    });
  });

  describe('an empty chart', () => {
    const note = (onSelect: () => void) => ({
      detail: 'Nothing was recorded in this range.',
      action: { label: 'Widen the range', onSelect },
    });
    const status = (root: ReactTestRenderer) =>
      root.root.findAll(
        (node) => typeof node.type === 'string' && node.props.role === 'status'
      )[0]!;
    const widenWith = async (draw: (emptyNote: ReturnType<typeof note>) => React.ReactElement) => {
      const onSelect = jest.fn();
      const root = await mount(draw(note(onSelect)));
      const state = status(root);
      expect(state.findAllByType('p')).toHaveLength(1);
      const buttons = state.findAllByType('button');
      expect(buttons).toHaveLength(1);
      await act(async () => buttons[0]!.props.onClick());
      expect(onSelect).toHaveBeenCalledTimes(1);
    };

    it('names its cause and offers the range action on a histogram', async () => {
      await widenWith((emptyNote) => (
        <Histogram
          values={[]}
          bins={4}
          format={String}
          count={String}
          binText={(a, b, n) => `${a}–${b}: ${n}`}
          xTitle="Load"
          yTitle="Activities"
          colour="var(--colour-chart-series)"
          label="Distribution"
          empty="none"
          emptyNote={emptyNote}
          width={400}
        />
      ));
    });

    it('names its cause and offers the range action on a curve', async () => {
      await widenWith((emptyNote) => (
        <Curve
          xs={[]}
          ys={[]}
          label="Curve"
          colour="var(--colour-chart-series)"
          readout={(x, y) => `${x} s ${y} W`}
          empty="none"
          emptyNote={emptyNote}
          xFormat={String}
          yFormat={String}
          xTicks={[1]}
          xTitle="x"
          yTitle="y"
          width={400}
        />
      ));
    });

    it('names its cause and offers the range action on a chart', async () => {
      await widenWith((emptyNote) => (
        <Chart
          kind="line"
          categories={[]}
          series={[]}
          format={String}
          label="Chart"
          empty="none"
          none="-"
          emptyNote={emptyNote}
          width={400}
        />
      ));
    });

    it('offers no button without an action', async () => {
      const root = await mount(
        <Histogram
          values={[]}
          bins={4}
          format={String}
          count={String}
          binText={(a, b, n) => `${a}–${b}: ${n}`}
          xTitle="Load"
          yTitle="Activities"
          colour="var(--colour-chart-series)"
          label="Distribution"
          empty="No days"
          width={400}
        />
      );
      expect(status(root).findAllByType('button')).toHaveLength(0);
    });
  });

  describe('widerRange', () => {
    it('steps to the next longer range and stops at the longest', () => {
      expect(widerRange(42)).toBe(90);
      expect(widerRange(180)).toBe(365);
      expect(widerRange(365)).toBeNull();
      expect(widerRange(7)).toBe(42);
    });
  });

  describe('the hover tooltip', () => {
    it.each([320, 1600])('stays inside the plot at either end at %i px', (width) => {
      const box = { left: 40, right: width - 12 };
      for (const x of [box.left, (box.left + box.right) / 2, box.right]) {
        const left = tooltipLeft(x, 140, box.left, box.right);
        expect(left).toBeGreaterThanOrEqual(box.left);
        expect(left + 140).toBeLessThanOrEqual(box.right);
      }
    });

    vaultIt(
      'sits beside the crosshair, right of it when there is room and left of it when not',
      () => {
        expect(tooltipLeft(100, 140, 40, 600)).toBeGreaterThan(100);
        expect(tooltipLeft(590, 140, 40, 600) + 140).toBeLessThanOrEqual(590);
      }
    );

    it('is drawn beside the crosshair with the readout, and gone when the pointer leaves', async () => {
      const days = ['2026-01-01', '2026-01-02', '2026-03-01', '2026-03-02'];
      const root = await mount(
        <Chart
          kind="scatter"
          categories={days}
          x={{ values: days.map((day) => Date.parse(day)), kind: 'time' }}
          series={[{ name: 'Ride', colour: 'var(--sport-ride)', values: [40, 55, 70, 90] }]}
          format={(v) => String(Math.round(v))}
          label="Activities by load"
          empty="none"
          none="–"
          width={600}
        />
      );
      const tip = () => hosts(root, 'div').find((d) => d.props.className === 'chart-tooltip');
      expect(tip()).toBeUndefined();
      const [svg] = hosts(root, 'svg').filter(
        (s) => s.props.role === 'group' && s.props['aria-label']
      );
      await act(async () => {
        svg!.props.onPointerMove({
          clientX: 590,
          currentTarget: { getBoundingClientRect: () => ({ left: 0 }) },
        });
      });
      expect(textOf(tip()!)).toContain('90');
      await act(async () => svg!.props.onPointerLeave());
      expect(tip()).toBeUndefined();
    });
  });

  describe('a brush on the lanes', () => {
    const original = (globalThis as { window?: unknown }).window;
    beforeEach(() => {
      (globalThis as { window?: unknown }).window = {
        location: { hash: '#/activity/ride-3', assign: () => undefined },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    });
    afterEach(() => {
      (globalThis as { window?: unknown }).window = original;
    });

    it('keeps the sections whose portion meets the brushed samples and restores them on reset', async () => {
      const sections = [
        { id: 's1', name: 'Early climb', portion: { from: 0, to: 5 } },
        { id: 's2', name: 'Lake straight', portion: { from: 100, to: 400 } },
        { id: 's3', name: 'Unplaced' },
      ];
      const root = await mount(
        <ActivityPage
          id="ride-3"
          record={RECORD}
          detail={undefined}
          data={DATA}
          facts={{ sections }}
        />
      );
      const names = () =>
        hosts(root, 'a')
          .map(textOf)
          .filter((n) => ['Early climb', 'Lake straight', 'Unplaced'].includes(n));
      expect(names()).toHaveLength(3);
      const [svg] = hosts(root, 'svg').filter(
        (s) => s.props.role === 'group' && s.props['aria-label']
      );
      const event = (clientX: number) => ({
        clientX,
        button: 0,
        pointerId: 1,
        currentTarget: {
          getBoundingClientRect: () => ({ left: 0 }),
          setPointerCapture: () => undefined,
        },
      });
      await act(async () => svg!.props.onPointerDown(event(300)));
      await act(async () => svg!.props.onPointerMove(event(420)));
      await act(async () => svg!.props.onPointerUp(event(420)));
      expect(names()).toEqual(['Lake straight']);
      const reset = hosts(root, 'button').find((b) => textOf(b) === 'connectPage.chart.reset');
      await act(async () => reset!.props.onClick());
      expect(names()).toHaveLength(3);
    });
  });

  describe('the laps follow a brush on the lanes', () => {
    const original = (globalThis as { window?: unknown }).window;
    beforeEach(() => {
      (globalThis as { window?: unknown }).window = {
        location: { hash: '#/activity/ride-3', assign: () => undefined },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    });
    afterEach(() => {
      (globalThis as { window?: unknown }).window = original;
    });

    const brushEvent = (clientX: number) => ({
      clientX,
      button: 0,
      pointerId: 1,
      currentTarget: {
        getBoundingClientRect: () => ({ left: 0 }),
        setPointerCapture: () => undefined,
      },
    });

    it("carries each lap's sample range from the engine read", () => {
      const lap = (id: number, startIndex: number, endIndex: number) => ({
        id,
        kind: 'work',
        zone: null,
        startTime: null,
        endTime: null,
        startIndex,
        endIndex,
        averageWatts: null,
        averageHeartrate: null,
        averageSpeed: null,
        movingTime: 60,
        distance: 1000,
        label: `Lap ${id}`,
      });
      const facts = factsOfDetail(
        { intervals: { intervals: [lap(1, 0, 5), lap(2, 100, 400)] } } as never,
        undefined,
        'ride-3'
      );
      expect(facts.intervals?.map((row) => row.portion)).toEqual([
        { from: 0, to: 5 },
        { from: 100, to: 400 },
      ]);
    });

    it('keeps every lap listed through a brush, since a chosen lap is what sets the range', async () => {
      const intervals = [
        { name: 'Opening lap', time: '1:00', distance: '1 km', portion: { from: 0, to: 5 } },
        { name: 'Middle lap', time: '2:00', distance: '2 km', portion: { from: 100, to: 400 } },
      ];
      const root = await mount(
        <ActivityPage
          id="ride-3"
          record={RECORD}
          detail={undefined}
          data={DATA}
          facts={{ intervals }}
        />
      );
      const shown = () =>
        ['Opening lap', 'Middle lap'].filter(
          (name) =>
            root.root.findAll((n) => typeof n.type === 'string' && textOf(n) === name).length > 0
        );
      expect(shown()).toHaveLength(2);
      const [svg] = hosts(root, 'svg').filter(
        (s) => s.props.role === 'group' && s.props['aria-label']
      );
      await act(async () => svg!.props.onPointerDown(brushEvent(300)));
      await act(async () => svg!.props.onPointerMove(brushEvent(420)));
      await act(async () => svg!.props.onPointerUp(brushEvent(420)));
      expect(shown()).toHaveLength(2);
      const reset = hosts(root, 'button').find((b) => textOf(b) === 'connectPage.chart.reset');
      await act(async () => reset!.props.onClick());
      expect(shown()).toHaveLength(2);
    });
  });

  describe('a lane title', () => {
    vaultIt(
      'is written above its plot at the top left, in a strip the plot above does not reach',
      async () => {
        const root = await mount(page());
        const titles = hosts(root, 'text')
          .filter((n) => n.props.className === 'title' && n.props.textAnchor === 'start')
          .map((t) => ({ x: num(t.props.x), y: num(t.props.y) }));
        const lanes = hosts(root, 'rect')
          .filter((r) => r.props.className === 'plot')
          .map((r) => ({ x: num(r.props.x), y: num(r.props.y), height: num(r.props.height) }));
        expect(lanes.length).toBeGreaterThan(1);
        expect(titles).toHaveLength(lanes.length);
        lanes.forEach((box, at) => {
          const title = titles[at]!;
          expect(title.x).toBeGreaterThan(box.x);
          expect(title.y).toBeLessThan(box.y);
          const above = lanes[at - 1];
          const strip = title.y - 13;
          expect(strip).toBeGreaterThanOrEqual(above ? above.y + above.height : 0);
        });
      }
    );
  });

  describe('the lanes tooltip', () => {
    it('appears beside the shared crosshair with the readout and is gone when the pointer leaves', async () => {
      const root = await mount(page());
      const tip = () => hosts(root, 'div').find((d) => d.props.className === 'chart-tooltip');
      expect(tip()).toBeUndefined();
      const [svg] = hosts(root, 'svg').filter(
        (s) => s.props.role === 'group' && s.props['aria-label']
      );
      await act(async () => {
        svg!.props.onPointerMove({
          clientX: 300,
          currentTarget: { getBoundingClientRect: () => ({ left: 0 }) },
        });
      });
      const crosshair = hosts(root, 'line').find((l) => l.props.className === 'crosshair')!;
      const text = textOf(tip()!);
      expect(text).toContain('connectPage.chart.power');
      expect(num(tip()!.props.style.left)).toBeGreaterThan(num(crosshair.props.x1));
      await act(async () => svg!.props.onPointerLeave());
      expect(tip()).toBeUndefined();
    });
  });

  // A text's box is its font's line box: the ascent and descent Manrope declares,
  // 1.066 and 0.3 em. Every glyph lies inside it, so boxes that do not meet cannot
  // have ink that touches.

  /** Each pair of texts whose line boxes meet. */

  describe('the axis titles', () => {
    vaultIt('keep the y title clear of the top value label', async () => {
      const axis = { low: 0, high: 600, ticks: [0, 200, 400, 600] };
      const box = plotBox(
        640,
        200,
        chartMargins({ yLabels: ['600'], measure: estimateWidth, yTitle: true })
      );
      const root = await mount(
        <svg>
          <ValueGrid
            axis={axis}
            box={box}
            format={String}
            title="Elevation (m)"
            width={640}
            measure={estimateWidth}
          />
        </svg>,
        640
      );
      expect(hosts(root, 'text').length).toBeGreaterThan(3);
      expect(meeting(hosts(root, 'text'))).toEqual([]);
    });

    const DAYS = ['2026-01-01', '2026-01-02', '2026-03-01', '2026-03-02'];
    const drawings: [string, React.ReactElement][] = [
      [
        'lanes',
        <Lanes
          key="lanes"
          xs={[0, 1000, 2000, 3000, 4000]}
          xKind="number"
          xFormat={(m) => `${m / 1000} km`}
          xTitle="Distance"
          lanes={[
            {
              key: 'hr',
              name: 'Heart rate',
              unit: 'bpm',
              colour: 'var(--stream-heartrate)',
              values: [120, 135, 150, 142, 128],
            },
            {
              key: 'ele',
              name: 'Elevation',
              unit: 'm',
              colour: 'var(--stream-altitude)',
              values: [600, 640, 580, 520, 560],
            },
          ]}
          at={null}
          onAt={() => undefined}
          label="Two lanes"
          none="–"
          width={640}
        />,
      ],
      [
        'scatter',
        <Chart
          key="scatter"
          kind="scatter"
          categories={DAYS}
          x={{ values: DAYS.map((day) => Date.parse(day)), kind: 'time' }}
          series={[{ name: 'Ride', colour: 'var(--sport-ride)', values: [40, 55, 70, 90] }]}
          format={(v) => String(Math.round(v))}
          xTitle="Date"
          yTitle="Load (load)"
          label="Activities by load"
          empty="none"
          none="–"
          trend={LOAD_TREND}
          width={640}
        />,
      ],
      [
        'curve',
        <Curve
          key="curve"
          xs={[1, 5, 30, 60, 300, 1200, 3600]}
          ys={[1200, 900, 600, 480, 330, 270, 230]}
          xTicks={[1, 5, 15, 30, 60, 300, 1200, 3600]}
          xFormat={(s) => `${s} s`}
          yFormat={(w) => String(w)}
          xTitle="Duration"
          yTitle="Power (W)"
          colour="var(--colour-stream-power)"
          label="Power curve"
          empty="none"
          readout={(x, y) => `${x} s ${y} W`}
          width={640}
        />,
      ],
      [
        'histogram',
        <Histogram
          key="histogram"
          values={[1, 2, 2, 3, 3, 3, 8]}
          bins={4}
          format={String}
          count={String}
          binText={(a, b, n) => `${a}–${b}: ${n}`}
          xTitle="Load"
          yTitle="Activities"
          colour="var(--colour-chart-series)"
          label="Distribution"
          empty="none"
          width={640}
        />,
      ],
    ];

    it.each(drawings)(
      'keep every text in the %s drawing clear of the others',
      async (_, element) => {
        const root = await mount(element, 640);
        expect(hosts(root, 'text').length).toBeGreaterThan(4);
        expect(meeting(hosts(root, 'text'))).toEqual([]);
      }
    );
  });

  describe('Chart bands and tick labels', () => {
    const base = {
      kind: 'line' as const,
      categories: ['a', 'b', 'c'],
      series: [{ name: 'Form', colour: 'red', values: [-35, 0, 20] }],
      format: (v: number) => String(v),
      label: 'Form',
      empty: 'empty',
      none: 'none',
      width: 600,
    };
    const draw = (extra: object) => {
      let r!: ReactTestRenderer;
      act(() => {
        r = create(<Chart {...base} {...extra} />);
      });
      return r;
    };

    vaultIt('draws one rect per band behind the marks, each named for assistive technology', () => {
      const r = draw({
        bands: [
          { name: 'Optimal', colour: 'green', from: -30, to: -10 },
          { name: 'Fresh', colour: 'blue', from: 5, to: 25 },
        ],
      });
      const rects = r.root.findAll((n) => n.type === 'rect' && n.props.className === 'form-band');
      expect(rects.map((n) => n.props['data-band'])).toEqual(['Optimal', 'Fresh']);
    });

    it('draws no band rect without bands', () => {
      const r = draw({});
      expect(r.root.findAll((n) => n.props.className === 'form-band')).toEqual([]);
    });

    vaultIt('labels a bar axis only where its tick label is given', () => {
      const r = draw({
        kind: 'bar',
        categories: ['2026-01-30', '2026-01-31', '2026-02-01'],
        series: [{ name: 'Load', colour: 'red', values: [1, 2, 3] }],
        tickLabels: ['Jan', null, 'Feb'],
      });
      const texts = r.root
        .findAll((n) => n.type === 'text' && n.parent?.props.className === 'axis x-axis')
        .map((n) => n.children.join(''));
      expect(texts).toEqual(['Jan', 'Feb']);
    });
  });

  describe('a curve with a band through its points', () => {
    const DAY_MS = 86_400_000;
    const TIMES = [0, 1, 3, 6].map((day) => Date.parse('2026-01-01') + day * DAY_MS);
    const VALUES = [60, 58, 70, 52];
    const BAND = TIMES.map((time, i) => ({
      time,
      value: VALUES[i]!,
      lower: VALUES[i]! - 5,
      upper: VALUES[i]! + 5,
    }));
    const element = (curveBand?: { points: typeof BAND }) => (
      <Chart
        kind="scatter"
        categories={TIMES.map((time) => String(time))}
        x={{ values: TIMES, kind: 'time' }}
        series={[{ name: 'Ride', colour: 'var(--sport-ride)', values: VALUES }]}
        {...(curveBand ? { curveBand } : {})}
        format={(v) => String(Math.round(v))}
        label="Attempts over time"
        empty="none"
        none="–"
        width={600}
      />
    );
    const coordinates = (d: string) =>
      [...d.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

    it('draws the curve through each point and the band either side, with no least-squares line', async () => {
      const root = await mount(element({ points: BAND }));
      const dots = hosts(root, 'circle').filter((c) =>
        String(c.props.className).startsWith('mark-dot')
      );
      const curve = hosts(root, 'path').find((p) => p.props.className === 'curve-line');
      const band = hosts(root, 'path').find((p) => p.props.className === 'curve-band');
      expect(curve).toBeDefined();
      expect(band).toBeDefined();
      expect(hosts(root, 'line').some((l) => l.props.className === 'trend-line')).toBe(false);

      const line = coordinates(String(curve!.props.d));
      expect(line).toHaveLength(TIMES.length);
      line.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(num(dots[i]!.props.cx), 3);
        expect(y).toBeCloseTo(num(dots[i]!.props.cy), 3);
      });

      const edge = coordinates(String(band!.props.d));
      const n = TIMES.length;
      expect(edge).toHaveLength(2 * n);
      edge.slice(0, n).forEach(([, y], i) => expect(y).toBeLessThan(num(dots[i]!.props.cy)));
      edge
        .slice(n)
        .forEach(([, y], j) => expect(y).toBeGreaterThan(num(dots[n - 1 - j]!.props.cy)));
    });

    it('draws no curve or band without points', async () => {
      const root = await mount(element());
      expect(hosts(root, 'path').some((p) => p.props.className === 'curve-line')).toBe(false);
      expect(hosts(root, 'path').some((p) => p.props.className === 'curve-band')).toBe(false);
    });
  });

  describe('the curve tooltip and brush', () => {
    const curve = () => (
      <Curve
        xs={[1, 5, 30, 60, 300, 1200, 3600]}
        ys={[1200, 900, 600, 480, 330, 270, 230]}
        xTicks={[1, 5, 15, 30, 60, 300, 1200, 3600]}
        xFormat={(s) => `${s} s`}
        yFormat={(w) => String(w)}
        xTitle="Duration"
        yTitle="Power (W)"
        colour="var(--colour-stream-power)"
        label="Power curve"
        empty="none"
        readout={(x, y) => `${x} s ${y} W`}
        width={600}
      />
    );
    const lineOf = (root: ReactTestRenderer) =>
      hosts(root, 'path').find((p) => p.props.className === 'mark-line')!.props.d;

    it('shows the sample under the pointer in a tooltip beside the crosshair, gone on leave', async () => {
      const root = await mount(curve());
      expect(tipOf(root)).toBeUndefined();
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(590)));
      expect(textOf(tipOf(root)!)).toBe('3600 s 230 W');
      await act(async () => plotOf(root).props.onPointerLeave());
      expect(tipOf(root)).toBeUndefined();
    });

    it('draws no zoom buttons or hint line, and steps the zoom with + and -', async () => {
      const root = await mount(curve());
      const press = (key: string) =>
        act(async () =>
          plotOf(root).props.onKeyDown({
            key,
            shiftKey: false,
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            preventDefault: () => undefined,
          })
        );
      const before = lineOf(root);
      const buttons = () => hosts(root, 'button').map((b) => textOf(b));
      expect(buttons()).not.toContain('connectPage.chart.zoomIn');
      expect(buttons()).not.toContain('connectPage.chart.zoomOut');
      expect(hosts(root, 'span').filter((n) => n.props.className === 'chart-hint')).toHaveLength(0);
      expect(resetOf(root)).toBeUndefined();
      await press('+');
      expect(lineOf(root)).not.toBe(before);
      expect(resetOf(root)).toBeDefined();
      await press('-');
      expect(lineOf(root)).toBe(before);
      expect(resetOf(root)).toBeUndefined();
      await press('+');
      await press('+');
      await press('0');
      expect(lineOf(root)).toBe(before);
    });

    it('zooms to the samples a brush covers and restores every sample on reset', async () => {
      const root = await mount(curve());
      const before = lineOf(root);
      await act(async () => plotOf(root).props.onPointerDown(pointerEvent(60)));
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(330)));
      await act(async () => plotOf(root).props.onPointerUp(pointerEvent(330)));
      expect(resetOf(root)).toBeDefined();
      expect(lineOf(root)).not.toBe(before);
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(590)));
      expect(textOf(tipOf(root)!)).not.toBe('3600 s 230 W');
      await act(async () => resetOf(root)!.props.onClick());
      expect(resetOf(root)).toBeUndefined();
      expect(lineOf(root)).toBe(before);
    });

    it('treats a click without a drag as no brush', async () => {
      const root = await mount(curve());
      await act(async () => plotOf(root).props.onPointerDown(pointerEvent(250)));
      await act(async () => plotOf(root).props.onPointerUp(pointerEvent(251)));
      expect(resetOf(root)).toBeUndefined();
    });
  });

  describe('the histogram tooltip and brush', () => {
    const histogram = () => (
      <Histogram
        values={[1, 2, 2, 3, 3, 3, 8, 9, 10, 10]}
        bins={4}
        format={String}
        count={String}
        binText={(a, b, n) => `${a}–${b}: ${n}`}
        xTitle="Load"
        yTitle="Activities"
        colour="var(--chart-a)"
        label="Distribution"
        empty="none"
        width={400}
      />
    );

    it('shows the bin under the pointer in a tooltip, gone on leave', async () => {
      const root = await mount(histogram());
      expect(tipOf(root)).toBeUndefined();
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(60)));
      expect(textOf(tipOf(root)!)).toBe('1–3.25: 6');
      await act(async () => plotOf(root).props.onPointerLeave());
      expect(tipOf(root)).toBeUndefined();
    });

    it('bins again over the brushed range and restores the full range on reset', async () => {
      const root = await mount(histogram());
      await act(async () => plotOf(root).props.onPointerDown(pointerEvent(60)));
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(200)));
      await act(async () => plotOf(root).props.onPointerUp(pointerEvent(200)));
      expect(resetOf(root)).toBeDefined();
      const bars = hosts(root, 'rect').filter((r) => r.props.className === 'mark-bar');
      expect(bars).toHaveLength(4);
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(60)));
      expect(textOf(tipOf(root)!)).not.toBe('1–3.25: 6');
      await act(async () => resetOf(root)!.props.onClick());
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(60)));
      expect(textOf(tipOf(root)!)).toBe('1–3.25: 6');
    });
  });

  describe('a histogram of bins the caller already has', () => {
    const given = [
      { low: 600, high: 630, count: 2 },
      { low: 630, high: 660, count: 0 },
      { low: 660, high: 690, count: 5 },
    ];
    const drawn = () => (
      <Histogram
        binned={given}
        format={String}
        count={String}
        binText={(a, b, n) => `${a}–${b}: ${n}`}
        xTitle="Time"
        yTitle="Laps"
        colour="var(--chart-a)"
        label="Spread"
        empty="none"
        width={400}
      />
    );
    const barsOf = (root: ReactTestRenderer) =>
      hosts(root, 'rect').filter((r) => r.props.className === 'mark-bar');

    it('draws one bar per bin it was given, including an empty one', async () => {
      const root = await mount(drawn());
      expect(barsOf(root)).toHaveLength(3);
    });

    it('writes the bin under the pointer with the bin text', async () => {
      const root = await mount(drawn());
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(60)));
      expect(textOf(tipOf(root)!)).toBe('600–630: 2');
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(390)));
      expect(textOf(tipOf(root)!)).toBe('660–690: 5');
    });

    it('keeps its bins when a range is dragged across it, with nothing to zoom', async () => {
      const root = await mount(drawn());
      await act(async () => plotOf(root).props.onPointerDown(pointerEvent(60)));
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(200)));
      await act(async () => plotOf(root).props.onPointerUp(pointerEvent(200)));
      expect(resetOf(root)).toBeUndefined();
      expect(barsOf(root)).toHaveLength(3);
      await act(async () => plotOf(root).props.onPointerMove(pointerEvent(60)));
      expect(textOf(tipOf(root)!)).toBe('600–630: 2');
    });

    it('says so when it was given no bins', async () => {
      const root = await mount(
        <Histogram
          binned={[]}
          format={String}
          count={String}
          binText={() => ''}
          xTitle="Time"
          yTitle="Laps"
          colour="var(--chart-a)"
          label="Spread"
          empty="No laps"
          width={400}
        />
      );
      expect(barsOf(root)).toHaveLength(0);
      expect(
        textOf(
          root.root.findAll(
            (node) => typeof node.type === 'string' && node.props['data-kit'] === 'state'
          )[0]!
        )
      ).toBe('No laps');
    });
  });

  describe('sparkPoints', () => {
    vaultIt('puts the low at the bottom and the high at the top, inside the inset', () => {
      expect(sparkPoints([0, 5, 10], 100, 20, { low: 0, high: 10 }, 2)).toEqual([
        { x: 2, y: 18 },
        { x: 50, y: 10 },
        { x: 98, y: 2 },
      ]);
    });

    it('draws one value mid-width and a flat range mid-height rather than dividing by zero', () => {
      expect(sparkPoints([7], 100, 20, { low: 7, high: 7 }, 2)).toEqual([{ x: 50, y: 10 }]);
      expect(sparkPoints([3, 3], 100, 20, { low: 3, high: 3 }, 2).map((p) => p.y)).toEqual([
        10, 10,
      ]);
    });
  });

  describe('the sparkline', () => {
    const spark = (width: number) => (
      <Sparkline
        className="trend"
        lines={[
          { values: [0, 4, 8], className: 'received' },
          { values: [0, 1, 2], className: 'sent' },
        ]}
        range="zero"
        height={24}
        width={width}
        label="Traffic"
      />
    );

    it.each([96, 240, 1600])(
      'is drawn at its measured width of %i px, never stretched',
      async (width) => {
        const root = await mount(spark(width));
        const [svg] = hosts(root, 'svg');
        expect(num(svg!.props.width)).toBe(width);
        expect(svg!.props.viewBox).toBe(`0 0 ${width} 24`);
        expect(svg!.props.preserveAspectRatio).toBeUndefined();
        const points = hosts(root, 'polyline').map((p) => p.props.points as string);
        expect(points).toHaveLength(2);
        expect(
          points[0]!
            .split(' ')
            .at(-1)!
            .startsWith(`${width - 2}`)
        ).toBe(true);
      }
    );

    it('draws the lines on one scale so they compare', async () => {
      const root = await mount(spark(240));
      const [received, sent] = hosts(root, 'polyline').map((p) =>
        (p.props.points as string).split(' ').map((pair) => Number(pair.split(',')[1]))
      );
      expect(received![2]).toBe(2);
      expect(sent![2]).toBeGreaterThan(received![2]!);
    });

    it('marks one point of a line', async () => {
      const root = await mount(
        <Sparkline
          lines={[{ values: [3, 9, 5] }]}
          range="fit"
          height={20}
          width={100}
          marker={{ line: 0, index: 2 }}
        />
      );
      const [dot] = hosts(root, 'circle');
      expect(num(dot!.props.cx)).toBe(98);
      expect(num(dot!.props.cy)).toBeGreaterThan(2);
    });

    it('keeps a line that is zero throughout flat at the bottom', async () => {
      const root = await mount(
        <Sparkline lines={[{ values: [0, 0, 0] }]} range="zero" height={48} width={100} />
      );
      expect(hosts(root, 'polyline')[0]!.props.points).toBe('2.0,46.0 50.0,46.0 98.0,46.0');
    });

    it('draws nothing for a line of fewer than two values', async () => {
      const root = await mount(
        <Sparkline lines={[{ values: [4] }]} range="fit" height={20} width={100} />
      );
      expect(hosts(root, 'polyline')[0]!.props.points).toBe('');
    });
  });
});

describe('connectPageFitnessForm', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@mantine/core', 0);
    useVariant('@mantine/notifications', 0);
    useVariant('../../../web/connect/download', 0);
  });

  /**
   * Scenario: an athlete who reads form as a share of fitness opens the fitness
   * page. The engine sends form per day in that unit, the zone
   * edges and the load line.
   *
   * Expected behaviour: the panes draw exactly what the read sends, with edges
   * the page does not hold, the percent unit on every form figure,
   * and no line of its own over the dots.
   */

  describe('the fitness chart', () => {
    it('plots the form the engine sends and bands it at the edges the engine sends', () => {
      const props = chartOf(<WellnessPanel data={PERCENT_WELLNESS} at={null} onAt={() => {}} />);

      expect(props.series[2].values).toEqual([25, 30, null]);
      expect(props.series[2].name).toBe('connectPage.facts.form (%)');
      expect(props.bands.map((b: { from: number; to: number }) => [b.from, b.to])).toEqual([
        [-1000, -20],
        [-20, -5],
        [-5, 10],
        [10, 30],
        [30, 1000],
      ]);
    });

    it('labels each day through the page day writer, never as an ISO date', () => {
      const props = chartOf(<WellnessPanel data={PERCENT_WELLNESS} at={null} onAt={() => {}} />);

      expect(props.categories).toEqual(PERCENT_WELLNESS.days.map((d) => dayTextOf(d.date)));
      expect(props.categories[0]).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    vaultIt('names the form line plainly when the athlete reads absolute form', () => {
      const absolute: Wellness = { ...PERCENT_WELLNESS, formAsPercent: false };
      const props = chartOf(<WellnessPanel data={absolute} at={null} onAt={() => {}} />);
      expect(props.series[2].name).toBe('connectPage.facts.form');
    });
  });

  describe('the fitness tiles', () => {
    const settled: Wellness = {
      ...PERCENT_WELLNESS,
      days: PERCENT_WELLNESS.days.slice(0, 2),
      form: [25, 30],
    };

    it('print the latest day as a percentage under the percentage unit', () => {
      const text = textOfConnectPageFitnessForm(<Tiles data={settled} />);
      expect(text).toContain('30.0%');
      expect(text).not.toContain('40.0');
    });

    vaultIt('print absolute form without a percent sign when the athlete reads it so', () => {
      const text = textOfConnectPageFitnessForm(
        <Tiles data={{ ...settled, formAsPercent: false }} />
      );
      expect(text).toContain('30.0');
      expect(text).not.toContain('30.0%');
    });

    vaultIt('print no form for a latest day that has none, rather than another unit', () => {
      const text = textOfConnectPageFitnessForm(<Tiles data={PERCENT_WELLNESS} />);
      expect(text).not.toContain('connectPage.facts.form');
    });
  });

  describe('the strip of activities by load', () => {
    const dots: Screen['loadDots'] = [
      {
        activityId: 'a',
        name: 'a',
        sportType: 'Ride',
        family: 'ride',
        startDateLocal: '2026-09-01T07:00:00',
        movingTime: 3600,
        distance: 0,
        load: 10,
      },
      {
        activityId: 'b',
        name: 'b',
        sportType: 'Ride',
        family: 'ride',
        startDateLocal: '2026-09-03T07:00:00',
        movingTime: 3600,
        distance: 0,
        load: 30,
      },
    ];

    it('draws the line the engine fitted, over the date axis', () => {
      const line = { originDay: '2026-09-01', slopePerDay: 10, intercept: 10, spread: 2 };

      const { trend } = chartOf(
        <LoadDots dots={dots} trend={line} open={null} onOpen={() => {}} />
      );

      const at = (when: string) => trend.intercept + trend.slope * Date.parse(when);
      expect(at('2026-09-03')).toBeCloseTo(30, 6);
      expect(trend.spread).toBe(2);
    });

    vaultIt('draws no line when the engine sent none, rather than fitting its own', () => {
      const { trend } = chartOf(
        <LoadDots dots={dots} trend={null} open={null} onOpen={() => {}} />
      );
      expect(trend).toBeNull();
    });
  });

  describe('the form tile', () => {
    it("carries the zone the engine sent for the latest day, not another day's", () => {
      const settled: Wellness = {
        ...PERCENT_WELLNESS,
        days: PERCENT_WELLNESS.days.slice(0, 2),
        form: [25, 30],
      };
      const text = textOfConnectPageFitnessForm(<Tiles data={settled} />);
      expect(text).toContain('formZones.transition');
      expect(text).not.toContain('formZones.fresh');
    });
  });
});

describe('connectPageRouteDetail', () => {
  beforeAll(() => {
    useVariant('react-i18next', 2);
    useVariant('@mantine/core', 1);
    useVariant('@mantine/notifications', 1);
    useVariant('../../../web/connect/download', 1);
  });

  /**
   * Scenario: a route's detail on the desktop page draws its attempts as a table with a gap to the
   * fastest and a rank, and as charts, and the athlete excludes several attempts at once.
   *
   * Expected behaviour: selecting two rows and pressing the bulk exclude sends one
   * `route.excludeActivity` per row and shows a single toast with an undo; the undo sends one
   * `route.includeActivity` per row and takes the toast away; a refused write shows the engine's
   * text and no toast; a dot picked on the over-time chart selects its row in the table; the
   * context menu on the attempts table sets the reference to the attempt it was opened on, or hands
   * the reference back, and with no row under the pointer offers no attempt to set.
   */

  beforeAll(() => {
    // The page writes the address when the selection changes.
    Object.defineProperty(globalThis, 'location', {
      value: { hash: '' },
      configurable: true,
    });
  });

  /** Chooses the item labelled `label` from the header's menu. */

  describe('naming the attempts', () => {
    const headersOf = (root: ReactTestRenderer) =>
      root.root.findAll((node) => node.type === 'th').map((node) => textContent(node));

    it("heads the attempts table with the activity's name and links each row to its activity", async () => {
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(fakeSession()));
      expect(headersOf(root)).toContain('connectPage.routes.name');
      const row = rowOf(root, 'p3');
      expect(textContent(row)).toContain('Wed');
      const links = row.findAll((node) => node.type === 'a').map((node) => node.props.href);
      expect(links).toContain('#/activity/p3');
      root.unmount();
    });

    vaultIt(
      'shows an excluded attempt by its name, date and time, linked to its activity, with no bare id',
      async () => {
        const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(fakeSession()));
        const excluded = root.root.findAll((node) => node.props['data-row'] === 'x9')[0]!;
        const cells = excluded
          .findAll((node) => node.type === 'td')
          .map((node) => textContent(node));
        expect(cells.some((text) => text.includes('Sunday spin'))).toBe(true);
        expect(cells.some((text) => text.includes('1234') || text.includes(':'))).toBe(true);
        expect(cells).not.toContain('x9');
        const links = excluded.findAll((node) => node.type === 'a').map((node) => node.props.href);
        expect(links).toContain('#/activity/x9');
        root.unmount();
      }
    );
  });

  describe('excluding attempts from a route', () => {
    it('sends one exclude per selected row and shows one toast, and its undo includes them again', async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      await selectTwoAndExclude(root);

      expect(session.writes.map(([method, params]) => [method, params.activityId]).sort()).toEqual([
        ['route.excludeActivity', 'p3'],
        ['route.excludeActivity', 'p4'],
      ]);
      expect(toasts(root)).toHaveLength(1);

      session.writes.length = 0;
      await act(async () => {
        buttonLabelled(root, 'connectPage.routes.undo').props.onClick();
      });
      await settle();
      expect(session.writes.map(([method, params]) => [method, params.activityId]).sort()).toEqual([
        ['route.includeActivity', 'p3'],
        ['route.includeActivity', 'p4'],
      ]);
      expect(toasts(root)).toHaveLength(0);
      root.unmount();
    });

    it('shows the engine refusal and no toast when the phone refuses', async () => {
      const session = fakeSession('that attempt is the reference');
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      await selectTwoAndExclude(root);
      const alerts = root.root.findAll((node) => node.props.role === 'alert');
      expect(alerts.map((node) => node.children.slice(-1))).toContainEqual([
        'that attempt is the reference',
      ]);
      expect(toasts(root)).toHaveLength(0);
      root.unmount();
    });
  });

  describe('the over-time chart', () => {
    it("draws the engine's forward trend band through the answered points, with no regression of its own", async () => {
      const trend = [0, 1, 2, 3].map((day) => ({
        time: 1_700_000_000 + day * DAY,
        value: 650 - day * 12,
        lower: 640 - day * 12,
        upper: 660 - day * 12,
      }));
      const session = fakeSession(undefined, {
        ...PERFORMANCE,
        trendCurves: { forwardTime: trend },
      });
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      const curves = root.root.findAll(
        (node) => node.type === 'path' && node.props.className === 'curve-line'
      );
      expect(curves).toHaveLength(1);
      expect(String(curves[0]!.props.d).match(/[ML]/g)).toHaveLength(trend.length);
      expect(
        root.root.findAll((node) => node.type === 'path' && node.props.className === 'curve-band')
      ).toHaveLength(1);
      expect(
        root.root.findAll((node) => node.type === 'line' && node.props.className === 'trend-line')
      ).toHaveLength(0);
      root.unmount();
    });
  });

  describe('the over-time chart and the map', () => {
    it('marks the attempts inside a brushed range on the map, and clears them when the zoom resets', async () => {
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(fakeSession()));
      const chart = () => root.root.findAllByType(Chart)[0]!;
      expect(root.root.findByType(RoutesMap).props.brushed).toEqual([]);
      await act(async () => chart().props.onRange({ from: 1, to: 2 }));
      expect(root.root.findByType(RoutesMap).props.brushed).toEqual(['p2', 'p3']);
      await act(async () => chart().props.onRange(null));
      expect(root.root.findByType(RoutesMap).props.brushed).toEqual([]);
      root.unmount();
    });

    it('draws each selected attempt as its own series, at its own date only', async () => {
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(fakeSession()));
      const series = () =>
        root.root.findAllByType(Chart)[0]!.props.series as {
          values: (number | null)[];
        }[];
      expect(series()).toHaveLength(1);
      await click(rowOf(root, 'p2'), 'none');
      await click(rowOf(root, 'p4'), 'ctrl');
      const drawn = series();
      expect(drawn).toHaveLength(3);
      expect(drawn[1]!.values.map((v) => v !== null)).toEqual([false, true, false, false]);
      expect(drawn[2]!.values.map((v) => v !== null)).toEqual([false, false, false, true]);
      root.unmount();
    });
  });

  describe('the attempts table', () => {
    it('gives each row its gap to the fastest and its rank', async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      const cells = (id: string) =>
        rowOf(root, id)
          .findAll((node) => node.type === 'td')
          .map((td) =>
            td.findAll((n) => typeof n.children[0] === 'string').map((n) => n.children[0])
          );
      const flat = (id: string) => cells(id).flat();
      expect(flat('p2')).toContain('1');
      expect(flat('p1')).toContain('4');
      root.unmount();
    });

    it('draws the spread view through Histogram from the bins the engine gave', async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(
        session.phone.wrap(
          <ToastProvider dismissLabel="dismiss">
            <RoutesPage route={{ ...route, query: [['view', 'spread']] }} />
          </ToastProvider>
        )
      );
      const drawn = root.root.findAllByType(Histogram);
      expect(drawn).toHaveLength(1);
      expect(drawn[0]?.props.binned).toEqual([
        { low: 600, high: 630, count: 1 },
        { low: 630, high: 660, count: 1 },
        { low: 660, high: 690, count: 2 },
      ]);
      root.unmount();
    });

    vaultIt(
      'writes the chosen chart view into the address and keeps the attempts table in view',
      async () => {
        const session = fakeSession();
        const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
        await act(async () => {
          buttonLabelled(root, 'connectPage.routes.viewDelta').props.onClick();
        });
        expect(globalThis.location.hash).toBe('#/route/r1?view=delta');
        expect(rowOf(root, 'p3')).toBeDefined();
        root.unmount();
      }
    );

    it('selects the row of a dot picked on the over-time chart', async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      const dots = root.root.findAll(
        (node) => node.type === 'circle' && String(node.props.className).startsWith('mark-dot')
      );
      expect(dots.length).toBeGreaterThanOrEqual(4);
      await act(async () => {
        dots[2]?.props.onClick();
      });
      await settle();
      expect(rowOf(root, 'p3').props['aria-selected']).toBe(true);
      expect(rowOf(root, 'p2').props['aria-selected']).toBe(false);
      root.unmount();
    });
  });

  describe('the attempts bulk bar', () => {
    it("leads with a Compare link whose address carries each attempt's elapsed time", async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      const table = root.root.findByProps({ tableId: 'route-attempts' });
      const actions = table.props.bulkActions as {
        key: string;
        min?: number;
        href?: (rows: unknown[]) => string | null;
      }[];
      expect(actions[0]?.key).toBe('compare');
      expect(actions[0]?.min).toBe(2);
      const rows = (table.props.rows as { activityId: string }[]).filter((row) =>
        ['p1', 'p3'].includes(row.activityId)
      );
      expect(actions[0]?.href?.(rows)).toBe('#/compare?ids=p3,p1&elapsed=650,700&from=route%3Ar1');
      root.unmount();
    });
  });

  describe('the attempts table row menu', () => {
    const attempts = (root: ReactTestRenderer) =>
      root.root.findAll(
        (node) => node.type === DataTable && node.props.tableId === 'route-attempts'
      )[0].props as {
        rowActions: (row: { activityId: string; date: number }) => {
          id: string;
          disabled?: boolean;
          href?: string;
          onSelect: () => void;
        }[];
        rows: { activityId: string; date: number }[];
      };
    const itemsFor = (root: ReactTestRenderer, activityId: string) => {
      const table = attempts(root);
      return table.rowActions(table.rows.find((row) => row.activityId === activityId) as never);
    };

    it('sets the reference to the attempt of the row', async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      await act(async () => {
        itemsFor(root, 'p3')
          .find((item) => item.id === 'setReference')
          ?.onSelect();
      });
      await settle();
      expect(session.writes).toEqual([['route.setReference', { id: 'r1', activityId: 'p3' }]]);
      root.unmount();
    });

    it('compares the attempt with the three before it, and leaves later ones out', async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      const item = itemsFor(root, 'p3').find((entry) => entry.id === 'compareLast');
      expect(item?.disabled).toBeFalsy();
      expect(item?.href).toBe('#/compare?ids=p3,p2,p1&elapsed=650,600,700&from=route%3Ar1');
      root.unmount();
    });

    vaultIt('opens the newest attempt first with the three before it', async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
      expect(itemsFor(root, 'p4').find((entry) => entry.id === 'compareLast')?.href).toBe(
        '#/compare?ids=p4,p3,p2,p1&elapsed=680,650,600,700&from=route%3Ar1'
      );
      root.unmount();
    });

    vaultIt(
      'offers no comparison for the oldest attempt, and hands the reference back',
      async () => {
        const session = fakeSession();
        const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(session));
        expect(itemsFor(root, 'p1').find((entry) => entry.id === 'compareLast')?.disabled).toBe(
          true
        );
        await act(async () => {
          itemsFor(root, 'p1')
            .find((item) => item.id === 'resetReference')
            ?.onSelect();
        });
        await settle();
        expect(session.writes).toEqual([['route.resetReference', { id: 'r1' }]]);
        root.unmount();
      }
    );
  });

  /** A phone listing every method but the route course exports, as one that has not yet had them. */

  /** A route of the demo library, whose course exports the demo answers by its id. */

  describe('the Manage panel without a reference attempt', () => {
    vaultIt('keeps Set as reference focusable and gives the reason it cannot act', async () => {
      const root = await mountConnectPageRouteDetail(pageConnectPageRouteDetail(fakeSession()));
      const header = root.root.find(
        (node) => (node.props as { menu?: { items: unknown[] } }).menu !== undefined
      );
      const items = (
        header.props as {
          menu: { groups: { manage: { id: string; onSelect: () => void }[] } };
        }
      ).menu.groups.manage;
      await act(async () => items.find((item) => item.id === 'manage')?.onSelect());
      await settle();
      const reasons = root.root
        .findAll((node) => typeof node.props.disabledReason === 'string')
        .map((node) => node.props.disabledReason);
      expect(reasons).toEqual(['connectPage.routes.setReferenceNeedsAttempt']);
      root.unmount();
    });
  });

  describe('the route header course exports', () => {
    beforeEach(() => {
      jest.mocked(saveText).mockClear();
      jest.mocked(saveBytes).mockClear();
    });

    const demoPage = (session: ReturnType<typeof fakeSession>) =>
      session.phone.wrap(
        <ToastProvider dismissLabel="dismiss">
          <RoutesPage route={DEMO_ROUTE} />
        </ToastProvider>
      );

    it('saves the GPX the phone answers as text, and the FIT as the bytes it is written in', async () => {
      const session = fakeSession();
      const root = await mountConnectPageRouteDetail(demoPage(session));
      await chooseFromMenu(root, 'connectPage.export.gpxTrack', exportMenuTrigger);
      expect(saveText).toHaveBeenCalledWith('route-0.gpx', 'application/gpx+xml', '<gpx/>');

      await chooseFromMenu(root, 'connectPage.export.fitCourse', exportMenuTrigger);
      expect(saveBytes).toHaveBeenCalledWith(
        'route-0.fit',
        'application/vnd.ant.fit',
        Uint8Array.from([0x46, 0x49, 0x54])
      );
      root.unmount();
    });

    vaultIt('leaves the route name to the top bar, off the header line', async () => {
      const root = await mountConnectPageRouteDetail(demoPage(fakeSession()));
      const header = root.root.findAllByProps({ id: 'route-header' })[0]!;
      const line = textContent(header.findAll((node) => node.type === 'p')[0]!);
      expect(line).not.toContain('Loop');
      expect(line).toContain('maps.activitiesCount');
      root.unmount();
    });

    vaultIt('keeps no export item in the More menu', async () => {
      const root = await mountConnectPageRouteDetail(demoPage(fakeSession()));
      await act(async () => routeMenuTrigger(root).props.onClick());
      const items = root.root
        .findAll((node) => node.type === 'button' && node.props.role === 'menuitem')
        .map((node) => textContent(node));
      expect(items).toContain('connectPage.activity.manage');
      expect(items.filter((label) => label.includes('export'))).toEqual([]);
      root.unmount();
    });

    vaultIt(
      'leaves both exports out, with a hint to update the phone, where the phone does not list them',
      async () => {
        const session = fakeSession(undefined, PERFORMANCE, WITHOUT_ROUTE_COURSES);
        const root = await mountConnectPageRouteDetail(demoPage(session));
        expect(exportMenuTrigger(root)).toBeUndefined();
        await act(async () => routeMenuTrigger(root).props.onClick());
        const labels = root.root
          .findAll((node) => node.type === 'button')
          .map((node) => textContent(node));
        expect(labels).not.toContain('connectPage.export.gpxTrack');
        expect(labels).not.toContain('connectPage.export.fitCourse');
        expect(
          root.root.findAll((node) =>
            node.children.includes('connectPage.routes.exportNeedsUpdate')
          )
        ).not.toHaveLength(0);
        expect(session.phone.callsOf('export.routeGpx')).toHaveLength(0);
        expect(rowOf(root, 'p2')).toBeDefined();
        root.unmount();
      }
    );
  });

  describe('the words on the route header', () => {
    const session = () => fakeSession();
    const demoPage = (s: ReturnType<typeof fakeSession>) =>
      s.phone.wrap(
        <ToastProvider dismissLabel="dismiss">
          <RoutesPage route={DEMO_ROUTE} />
        </ToastProvider>
      );
    const headerOf = (root: ReactTestRenderer) =>
      root.root.findAllByProps({ id: 'route-header' })[0]!;

    vaultIt('counts the route in activities and names the menu for a route', async () => {
      const root = await mountConnectPageRouteDetail(demoPage(session()));
      const header = headerOf(root);
      expect(textContent(header)).toContain('maps.activitiesCount:4');
      expect(textContent(header)).not.toContain('connectPage.routes.sortActivities');
      const labels = header
        .findAll((node) => node.props['aria-label'] !== undefined)
        .map((node) => node.props['aria-label']);
      expect(labels).toContain('connectPage.routes.actions');
      expect(labels).not.toContain('connectPage.activity.actions');
      root.unmount();
    });
  });
});
