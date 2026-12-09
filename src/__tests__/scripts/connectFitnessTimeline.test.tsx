/**
 * Scenario: the fitness page's timeline lanes, its calendar, its Thresholds card and its tiles.
 *
 * Expected behaviour: lanes given dates as times label their x axis with calendar months, as the
 * fitness chart does; the calendar is one drawing of at most 53 week columns with an intensity
 * legend, however many years the days span; Thresholds is a table with a header row; each tile
 * carries its change against a week earlier.
 */

import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { Calendar } from '../../../web/connect/charts/Calendar';
import { Chart } from '../../../web/connect/charts/Chart';
import { Lanes } from '../../../web/connect/charts/Lanes';
import { FitnessPane, ThresholdsPanel, Tiles } from '../../../web/connect/pages/FitnessPane';
import { createWithKit as create } from '../__shared__/connectKit';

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

describe('lanes on a time axis', () => {
  it('labels the x axis with months when the samples are dates', async () => {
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
    expect(labels.filter((text) => /^\d+ (Jan|Feb|Mar|Apr)$/.test(text)).length).toBeGreaterThan(3);
  });
});

describe('the calendar', () => {
  const days = Array.from({ length: 800 }, (_, i) => ({
    date: day('2024-06-01', i),
    intensity: i % 5,
  }));

  it('is one drawing of at most 53 week columns, and carries an intensity legend', async () => {
    const root = await mount(
      <Calendar
        days={days}
        dayText={(d) => d}
        label="Calendar"
        empty="none"
        legend={{ less: 'Less', more: 'More' }}
        width={900}
      />
    );
    const drawings = hosts(root, 'svg');
    expect(drawings).toHaveLength(1);
    const cells = hosts(root, 'rect').filter((r) => String(r.props.className).startsWith('day'));
    expect(new Set(cells.map((cell) => cell.props.x)).size).toBeLessThanOrEqual(53);
    expect(cells.length).toBeGreaterThan(300);
    const swatches = hosts(root, 'rect').filter((r) =>
      String(r.props.className).startsWith('legend-swatch')
    );
    expect(swatches).toHaveLength(5);
    expect(hosts(root, 'text').map(textOf)).toEqual(expect.arrayContaining(['Less', 'More']));
  });
});

describe('thresholds', () => {
  it('is a table with a header row', async () => {
    const screen = {
      cyclingFtpSetting: 250,
      ftpTrend: { latestFtp: 262 },
      runningLthr: 168,
      sportMix: { rides: 4, runs: 2, swims: 1 },
    } as never;
    const root = await mount(<ThresholdsPanel data={screen} />);
    expect(hosts(root, 'table')).toHaveLength(1);
    expect(hosts(root, 'th').length).toBeGreaterThanOrEqual(2);
    expect(hosts(root, 'tbody')[0] ? hosts(hosts(root, 'tbody')[0]!, 'tr').length : 0).toBe(6);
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
    const data = { days, form: days.map((d) => d.ctl - d.atl), formAsPercent: false } as never;
    const root = await mount(<Tiles data={data} />);
    const text =
      hosts(root, 'span').map(textOf).join('|') + hosts(root, 'div').map(textOf).join('|');
    expect(text).toContain('+7.0');
    expect(text).toContain('+14.0');
  });
});

describe('picking a day', () => {
  const dot = (activityId: string, startDateLocal: string, name: string) => ({
    activityId,
    startDateLocal,
    name,
    sportType: 'Ride',
    family: 'ride',
    load: 50,
    movingTime: 3600,
    distance: 30000,
  });
  const screen = {
    heatmap: [{ date: '2026-05-02', activityCount: 2, intensity: 2 }],
    loadDots: [
      dot('a1', '2026-05-02T07:00:00', 'Morning ride'),
      dot('a2', '2026-05-02T17:00:00', 'Evening ride'),
    ],
    loadTrend: null,
    months: [],
    weeklyHours: [],
  };
  const panels = {
    screen: { data: screen, loading: false, refreshing: false, error: null },
  } as never;
  const choices = {
    period: { kind: 'preset', id: 'last90Days' },
    sport: 'Ride',
    open: null,
  } as never;

  it('lists every activity of the day on the calendar tab, each linked to its page', async () => {
    (globalThis as { window?: unknown }).window = {
      location: { hash: '#/fitness?tab=calendar', assign: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout,
      clearTimeout,
    };
    let chosen: { open: string | null } | null = null;
    const route = { path: ['fitness'], query: [['tab', 'calendar']] } as never;
    const root = await mount(
      <FitnessPane
        panels={panels}
        route={route}
        choices={choices}
        onChoose={(next) => {
          chosen = next as never;
        }}
      />
    );
    const cell = hosts(root, 'rect').find((r) => String(r.props.className).startsWith('day'));
    expect(cell).toBeDefined();
    await act(async () => {
      const target = hosts(root, 'rect').find(
        (r) =>
          r.props.onClick &&
          r.props.className?.startsWith?.('day') &&
          /2026-05-02/.test(JSON.stringify(r.props))
      );
      (target ?? cell)!.props.onClick();
    });
    expect(chosen).toMatchObject({ open: 'a1,a2' });
    const opened = await mount(
      <FitnessPane
        panels={panels}
        route={route}
        choices={{ ...(choices as object), open: 'a1,a2' } as never}
        onChoose={() => {}}
      />
    );
    const links = hosts(opened, 'a').map((a) => String(a.props.href));
    expect(links).toEqual(expect.arrayContaining(['#/activity/a1', '#/activity/a2']));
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
