/**
 * Scenario: the activity page opens a ride with a track, a recorded set of
 * streams and the engine's detail, and an activity with no GPS.
 *
 * Expected behaviour: the shared detail header names the date and time, the
 * sport and where the data came from, and carries the section cutter and the
 * link to intervals.icu, with the export and Manage in a menu; hovering a chart places the map's marker
 * at the same sample and hovering the track moves the chart's crosshair; a brush
 * on the charts is passed to the map and read out as averages; the stream chips
 * choose the lanes; the track is coloured by grade when asked; an activity with
 * no GPS shows an empty state in the map's place.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ActivityPage, type Position } from '../../../web/connect/pages/ActivityPage';
import type { DetailData } from '../../../web/connect/activity';
import type { ChartData } from '../../../web/connect/chart';
import type { FfiActivityRecord } from '../../../web/connect/schema';
import { km, paceText } from '../../../web/connect/format';
import { fakePhone } from '../__shared__/connectPhone';
import { installHashWindow } from '../__shared__/connectHashWindow';

installHashWindow();

beforeEach(() => {
  (globalThis as { location?: unknown }).location = (
    globalThis as { window: { location: unknown } }
  ).window.location;
});

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

type MapProps = {
  colourControl?: React.ReactNode;
  position: Position | null;
  onPosition: (position: Position | null) => void;
  range?: { from: number; to: number } | null;
  colour?: {
    stream: string;
    values: readonly number[];
    distance: readonly number[];
    zones?: readonly { zone: number; upper: number | null }[];
  } | null;
};

let mapProps: MapProps | null = null;

jest.mock('../../../web/connect/map/ActivityMap', () => ({
  ActivityMap: (props: MapProps) => {
    mapProps = props;
    return props.colourControl ?? null;
  },
}));

const RECORD = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:15:00',
  movingTime: 3_600,
  distance: 24_900,
  elevationGain: 420,
  avgHr: 141,
  avgPower: 212,
} as unknown as FfiActivityRecord;

const DETAIL = {
  hasGpsTrack: true,
  intervalsId: 'i4242',
  provenance: 'intervals',
  heatmapHidden: false,
} as unknown as DetailData;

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
    grade: wave(0, 5),
  },
};

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

const RANGE_ANSWER = {
  range: {
    samples: 101,
    elapsedSeconds: 600,
    movingSeconds: 590,
    distance: 4150,
    climb: 61,
    descent: 12,
    averageGrade: 1.5,
    averageHeartRate: 150,
    maxHeartRate: 171,
    averageWatts: 230,
    maxWatts: 777,
    normalisedPower: 251,
    averageSpeed: 7,
    pace: null,
    averageCadence: null,
  },
};

const phone = fakePhone((method) =>
  method === 'activity.range' ? RANGE_ANSWER : { text: '', heatmapHidden: false, ok: true }
);

async function mount(props: Partial<React.ComponentProps<typeof ActivityPage>> = {}) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  mapProps = null;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <ActivityPage
          id="ride-3"
          record={RECORD}
          detail={undefined}
          detailData={DETAIL}
          data={DATA}
          queries={phone.queries}
          {...props}
        />
      ),
      {
        createNodeMock: () => ({
          getBoundingClientRect: () => ({ width: 640, left: 0 }),
        }),
      }
    );
  });
  return root;
}

const hosts = (root: ReactTestRenderer | ReactTestInstance, type: string) =>
  ('root' in root ? root.root : root).findAll((node) => node.type === type);
const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');
const byId = (root: ReactTestRenderer, id: string) => root.root.findAllByProps({ id });

const lanesOf = (root: ReactTestRenderer) =>
  hosts(root, 'g')
    .filter((g) => g.props['data-lane'])
    .map((g) => g.props['data-lane']);

const chartSvg = (root: ReactTestRenderer) =>
  hosts(root, 'svg').find((svg) => svg.props.role === 'group' && svg.props['aria-label'])!;

/** The pixel at `fraction` of the way across the plot the lanes draw in. */
function pixelAt(root: ReactTestRenderer, fraction: number) {
  const rect = hosts(chartSvg(root), 'rect')[0]!;
  const left = Number(rect.props.x);
  return left + fraction * Number(rect.props.width);
}

const pointer = (clientX: number) => ({
  clientX,
  button: 0,
  pointerId: 1,
  currentTarget: {
    getBoundingClientRect: () => ({ left: 0 }),
    setPointerCapture: () => undefined,
  },
});

describe('the shared detail header', () => {
  vaultIt('names the date and time, the sport and where the data came from', async () => {
    const root = await mount();
    const header = byId(root, 'activity-header')[0]!;
    expect(textOf(byId(root, 'activity-when')[0]!)).toBe('2026-05-02 08:15 · Ride');
    expect(textOf(header)).toContain('connectPage.activity.provenance.intervals');
    expect(hosts(header, 'svg').some((svg) => svg.props['data-sport'] === 'ride')).toBe(true);
  });

  it('carries the section cutter as its action, the link to intervals.icu beside the provenance, and the export in its menu', async () => {
    const root = await mount();
    const header = byId(root, 'activity-header')[0]!;
    const labels = hosts(header, 'button').map(textOf);
    expect(labels).toContain('connectPage.activity.createSection');
    expect(labels).not.toContain('connectPage.export.gpxTrack');
    expect(labels).not.toContain('connectPage.export.gpxTrack');
    const link = hosts(header, 'a').find((a) =>
      textOf(a).startsWith('connectPage.activity.openOnIntervals')
    );
    expect(hosts(link!, 'span').map(textOf)).toContain(' connectPage.newTab');
    expect(link?.props.href).toBe('https://intervals.icu/activities/i4242');
    expect(link?.props.target).toBe('_blank');
    expect(link?.props.rel).toContain('noopener');
    expect(hosts(header, 'button').filter((b) => b.props['aria-haspopup'] === 'menu')).toHaveLength(
      2
    );
  });

  vaultIt('draws no Export menu for an activity with neither a track nor samples', async () => {
    const root = await mount({
      detailData: { ...DETAIL, hasGpsTrack: false, hasSamples: false } as DetailData,
    });
    const labels = hosts(byId(root, 'activity-header')[0]!, 'button').map(textOf);
    expect(labels).not.toContain('connectPage.exportMenu.label');
  });

  vaultIt(
    'offers no link to intervals.icu for an activity it holds no id there for, and no section cutter without a track',
    async () => {
      const root = await mount({
        detailData: {
          ...DETAIL,
          intervalsId: null,
          hasGpsTrack: false,
        } as DetailData,
      });
      const header = byId(root, 'activity-header')[0]!;
      expect(hosts(header, 'a').map(textOf)).not.toContain('connectPage.activity.openOnIntervals');
      expect(hosts(header, 'button').map(textOf)).not.toContain(
        'connectPage.activity.createSection'
      );
    }
  );
});

describe('the map and the charts', () => {
  it('places the marker at the sample under the chart pointer, and clears it when the pointer leaves', async () => {
    const root = await mount();
    expect(mapProps?.position).toBeNull();
    await act(async () => chartSvg(root).props.onPointerMove(pointer(pixelAt(root, 0.5))));
    const index = mapProps?.position?.index ?? -1;
    expect(index).toBeGreaterThanOrEqual(298);
    expect(index).toBeLessThanOrEqual(301);
    expect(mapProps?.position?.distance).toBe(DATA.distance[index]);
    expect(mapProps?.position?.time).toBe(DATA.time[index]);
    await act(async () => chartSvg(root).props.onPointerLeave());
    expect(mapProps?.position).toBeNull();
  });

  it('moves the crosshair to the sample under the track pointer and reads its distance and time', async () => {
    const root = await mount();
    await act(async () => mapProps?.onPosition({ index: 100, time: 0, distance: 0 }));
    const reading = textOf(byId(root, 'crosshair-reading')[0]!);
    expect(reading).toContain(km(DATA.distance[100]) as string);
    expect(hosts(root, 'line').some((line) => line.props.className === 'crosshair')).toBe(true);
    expect(mapProps?.position?.time).toBe(DATA.time[100]);
  });

  it("passes a brush to the map and shows the engine's figures for it, until the zoom is reset", async () => {
    const root = await mount();
    expect(byId(root, 'range-readout')).toHaveLength(0);
    await act(async () => chartSvg(root).props.onPointerDown(pointer(pixelAt(root, 0.25))));
    await act(async () => chartSvg(root).props.onPointerMove(pointer(pixelAt(root, 0.5))));
    await act(async () => chartSvg(root).props.onPointerUp(pointer(pixelAt(root, 0.5))));
    const range = mapProps?.range;
    expect(range).toBeTruthy();
    expect(range!.to).toBeGreaterThan(range!.from);
    expect(phone.callsOf('activity.range').pop()?.params).toEqual({
      id: 'ride-3',
      from: range!.from,
      to: range!.to,
    });
    const readout = textOf(byId(root, 'range-readout')[0]!);
    expect(readout).toContain('777 W');
    expect(readout).toContain('251 W');
    expect(readout).toContain('61 m');
    const reset = hosts(root, 'button').find((b) => textOf(b) === 'connectPage.chart.reset');
    await act(async () => reset!.props.onClick());
    expect(mapProps?.range).toBeNull();
    expect(byId(root, 'range-readout')).toHaveLength(0);
  });
});

describe('the stream chips', () => {
  const chip = (root: ReactTestRenderer, label: string) =>
    hosts(root, 'button').find(
      (b) => b.props['aria-pressed'] !== undefined && textOf(b).includes(label)
    )!;

  it('start with every recorded stream on, and drop a lane when its chip is turned off', async () => {
    const root = await mount();
    expect(lanesOf(root)).toEqual(['altitude', 'heartrate', 'watts', 'grade']);
    expect(chip(root, 'connectPage.chart.power').props['aria-pressed']).toBe(true);
    await act(async () => chip(root, 'connectPage.chart.power').props.onClick());
    expect(lanesOf(root)).toEqual(['altitude', 'heartrate', 'grade']);
    expect(chip(root, 'connectPage.chart.power').props['aria-pressed']).toBe(false);
    await act(async () => chip(root, 'connectPage.chart.power').props.onClick());
    expect(lanesOf(root)).toEqual(['altitude', 'heartrate', 'watts', 'grade']);
  });

  vaultIt('draw no chip for a stream the ride did not record', async () => {
    const root = await mount();
    const labels = hosts(root, 'button')
      .filter((b) => b.props['aria-pressed'] !== undefined)
      .map(textOf)
      .join('|');
    expect(labels).not.toContain('connectPage.chart.cadence');
  });
});

describe('colouring the track', () => {
  it('leaves the line plain until grade is chosen, then hands the map the grade and distance streams, and takes them back on None', async () => {
    const root = await mount();
    expect(mapProps?.colour ?? null).toBeNull();
    const choice = hosts(byId(root, 'activity-colour')[0]!, 'button').find((b) =>
      textOf(b).includes('connectPage.chart.grade')
    )!;
    await act(async () => choice.props.onClick());
    expect(mapProps?.colour?.stream).toBe('grade');
    expect(mapProps?.colour?.values).toHaveLength(SAMPLES);
    expect(mapProps?.colour?.distance).toBe(DATA.distance);
    await act(async () => hosts(byId(root, 'activity-colour')[0]!, 'button')[0]!.props.onClick());
    expect(mapProps?.colour ?? null).toBeNull();
  });

  const choose = async (root: ReactTestRenderer, label: string) => {
    const choice = hosts(byId(root, 'activity-colour')[0]!, 'button').find((b) =>
      textOf(b).includes(label)
    )!;
    await act(async () => choice.props.onClick());
  };

  it('colours by power and heart rate with the activity’s own zone bounds, and by speed', async () => {
    const root = await mount({
      data: { ...DATA, series: { ...DATA.series, velocity: wave(8, 2) } },
      detailData: {
        ...DETAIL,
        powerZones: [
          { zone: 1, minWatts: 0, maxWatts: 150 },
          { zone: 2, minWatts: 150, maxWatts: null },
        ],
        hrZones: [
          { zone: 1, minBpm: 0, maxBpm: 130 },
          { zone: 2, minBpm: 130, maxBpm: 190 },
        ],
      } as unknown as DetailData,
    });
    await choose(root, 'connectPage.chart.power');
    expect(mapProps?.colour?.stream).toBe('power');
    expect(mapProps?.colour?.values).toBe(DATA.series['watts']);
    expect(mapProps?.colour?.zones).toEqual([
      { zone: 1, upper: 150 },
      { zone: 2, upper: null },
    ]);
    await choose(root, 'connectPage.chart.heartRate');
    expect(mapProps?.colour?.stream).toBe('heartrate');
    expect(mapProps?.colour?.zones).toEqual([
      { zone: 1, upper: 130 },
      { zone: 2, upper: 190 },
    ]);
    await choose(root, 'connectPage.chart.speed');
    expect(mapProps?.colour?.stream).toBe('speed');
    expect(mapProps?.colour?.zones).toBeUndefined();
  });

  vaultIt('offers power only when the activity has power zones', async () => {
    const root = await mount();
    const labels = hosts(byId(root, 'activity-colour')[0]!, 'button').map(textOf);
    expect(labels.join('|')).not.toContain('connectPage.chart.power');
  });

  vaultIt('offers no colouring for a ride with no stream to colour by', async () => {
    const { grade: _grade, watts: _watts, heartrate: _heartrate, ...series } = DATA.series;
    const root = await mount({ data: { ...DATA, series } });
    expect(byId(root, 'activity-colour')).toHaveLength(0);
  });
});

describe('the pace lane', () => {
  const RUN = { ...RECORD, sportType: 'Run' } as unknown as FfiActivityRecord;
  const withSpeed = { ...DATA, series: { ...DATA.series, velocity: wave(3, 0.5) } };

  vaultIt('is listed for a run beside speed, and for a ride not at all', async () => {
    const run = lanesOf(await mount({ record: RUN, data: withSpeed }));
    expect(run).toContain('pace');
    expect(run).not.toContain('velocity');
    const speedChip = hosts(await mount({ record: RUN, data: withSpeed }), 'button').find(
      (b) => b.props['aria-pressed'] !== undefined && textOf(b).includes('connectPage.chart.speed')
    );
    expect(speedChip?.props['aria-pressed']).toBe(false);
    expect(lanesOf(await mount({ data: withSpeed }))).not.toContain('pace');
  });

  it('writes a pace as minutes and seconds per kilometre', () => {
    expect(paceText(5.4)).toBe('5:24');
    expect(paceText(4)).toBe('4:00');
    expect(paceText(4.999)).toBe('5:00');
  });
});

describe('an activity with no GPS', () => {
  vaultIt('says so in one line of the header and draws no map and no placeholder box', async () => {
    const root = await mount({
      detailData: { ...DETAIL, hasGpsTrack: false } as DetailData,
    });
    expect(mapProps).toBeNull();
    expect(byId(root, 'map-empty')).toHaveLength(0);
    const note = byId(root, 'activity-no-track');
    expect(note).toHaveLength(1);
    expect(textOf(note[0]!)).toBe('connectPage.activity.noTrack');
    expect(hosts(byId(root, 'activity-header')[0]!, 'p').map((p) => p.props.id)).toContain(
      'activity-no-track'
    );
    expect(byId(root, 'activity-columns')[0]!.props['data-map']).toBe('none');
    expect(lanesOf(root).length).toBeGreaterThan(0);
  });

  vaultIt('draws the map while the detail read is still on its way', async () => {
    const root = await mount({ detailData: undefined });
    expect(mapProps).not.toBeNull();
    expect(byId(root, 'map-empty')).toHaveLength(0);
    expect(byId(root, 'activity-no-track')).toHaveLength(0);
  });
});

describe('the figures', () => {
  vaultIt(
    'stand in the All figures tab, not the left column, each figure a term and its value',
    async () => {
      const root = await mount({
        detail: {
          id: 'ride-3',
          movingTime: 3_600,
          elapsedTime: 3_700,
          averageSpeed: 6.9,
          maxSpeed: 12,
        },
      });
      expect(hosts(byId(root, 'activity-side')[0]!, 'section')).toHaveLength(0);
      expect(byId(root, 'activity-tiles').length).toBeGreaterThan(0);
      const groups = byId(root, 'activity-summary')[0]!;
      const sections = hosts(groups, 'section').filter((s) => s.props['data-group']);
      expect(sections.map((s) => s.props['data-group'])).toEqual([
        'time',
        'speed',
        'heartRate',
        'power',
      ]);
      const terms = hosts(sections[0]!, 'dt').map(textOf);
      expect(terms).toEqual([
        'connectPage.facts.distance',
        'connectPage.facts.movingTime',
        'connectPage.facts.elapsedTime',
        'connectPage.facts.climbing',
      ]);
    }
  );
});

describe('the tabs under the charts', () => {
  const CLICK = { button: 0, shiftKey: false, ctrlKey: false, metaKey: false };
  const ROUTE = { screen: 'activity', id: 'ride-3', query: [] as [string, string][] };
  const FOUR = [
    { name: 'One', time: '1:00', distance: '1 km', power: '200', portion: { from: 0, to: 49 } },
    { name: 'Two', time: '2:00', distance: '2 km', power: '300', portion: { from: 50, to: 120 } },
    {
      name: 'Three',
      time: '2:00',
      distance: '2 km',
      power: '250',
      portion: { from: 121, to: 200 },
    },
    { name: 'Four', time: '3:00', distance: '3 km', power: '280', portion: { from: 201, to: 300 } },
  ];
  const INTERVALS = [
    { name: 'Climb', time: '5 min', distance: '2.0 km', portion: { from: 40, to: 120 } },
    { name: 'Rest', time: '2 min', distance: '0.5 km', portion: { from: 121, to: 160 } },
  ];
  const PASSES = [
    {
      id: 'col',
      name: 'Col',
      lapTime: '4:10',
      rank: 1,
      pr: true,
      history: [260, 250, 240],
      current: 2,
    },
    { id: 'ford', name: 'Ford', lapTime: '0:50', rank: null, pr: false, history: [50], current: 0 },
  ];

  const tabsOf = (root: ReactTestRenderer) =>
    hosts(root, 'button')
      .filter((button) => button.props.role === 'tab')
      .map((button) => String(button.props.id).replace(/^.*(?=tab-)/, ''));
  const openTab = async (root: ReactTestRenderer, id: string) => {
    const tab = hosts(root, 'button').find((button) =>
      String(button.props.id).endsWith(`tab-${id}`)
    )!;
    await act(async () => {
      tab.props.onClick();
    });
  };
  const rowsOf = (root: ReactTestRenderer) =>
    root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined);

  vaultIt('offers only the tabs whose data the activity has', async () => {
    expect(tabsOf(await mount())).toEqual(['tab-figures']);
    const root = await mount({ facts: { intervals: INTERVALS, passes: PASSES } });
    expect(tabsOf(root)).toEqual(['tab-intervals', 'tab-sections', 'tab-figures']);
  });

  it('lists one row per pass in track order under Sections', async () => {
    const root = await mount({ facts: { intervals: INTERVALS, passes: PASSES } });
    await openTab(root, 'sections');
    expect(rowsOf(root).map((row) => row.props['data-row'])).toEqual(['col', 'ford']);
    expect(textOf(rowsOf(root)[0]!)).toContain('4:10');
  });

  it('marks a section the activity is excluded from as left out, after the passes, and offers the tab for it alone', async () => {
    const memberships = [
      { kind: 'route' as const, id: 'loop', name: 'Lake loop', excluded: true },
      { kind: 'section' as const, id: 'hill', name: 'Hill', excluded: true },
      { kind: 'section' as const, id: 'col', name: 'Col', excluded: false },
    ];
    const root = await mount({ facts: { passes: PASSES, memberships } });
    await openTab(root, 'sections');
    expect(rowsOf(root).map((row) => row.props['data-row'])).toEqual(['col', 'ford', 'hill']);
    expect(rowsOf(root).map((row) => row.props['data-excluded'])).toEqual([
      undefined,
      undefined,
      'true',
    ]);

    const alone = await mount({ facts: { memberships } });
    expect(tabsOf(alone)).toEqual(['tab-sections', 'tab-figures']);
    expect(tabsOf(await mount({ facts: { memberships: [memberships[2]!] } }))).toEqual([
      'tab-figures',
    ]);
  });

  vaultIt(
    'colours each interval row by the zone band it carries, and leaves a row with none uncoloured',
    async () => {
      const root = await mount({
        facts: { intervals: [{ ...INTERVALS[0]!, band: 3 }, INTERVALS[1]!] },
      });
      expect(rowsOf(root).map((row) => row.props['data-zone'])).toEqual(['3', undefined]);
    }
  );

  it('brushes the chart and the map to an interval when its row is chosen, and lifts it when the selection is cleared', async () => {
    const root = await mount({ facts: { intervals: INTERVALS, passes: PASSES } });
    await act(async () => {
      rowsOf(root)[0]!.props.onClick(CLICK);
    });
    expect(mapProps!.range).toEqual({ from: 40, to: 120 });
    expect(byId(root, 'range-readout')).toHaveLength(1);
    await act(async () => {
      byId(root, 'activity-tables')[0]!
        .findAll((n) => n.type === 'tbody')[0]!
        .parent!.props.onKeyDown?.({
          key: 'Escape',
          target: { tagName: 'TR' },
          preventDefault: () => undefined,
        });
    });
    expect(mapProps!.range).toBeNull();
  });

  it('asks for the range from the first sample of lap two to the last of lap four when they are shift-clicked, and holds the choice in the address', async () => {
    const root = await mount({ facts: { intervals: FOUR }, route: ROUTE });
    await act(async () => rowsOf(root)[1]!.props.onClick(CLICK));
    await act(async () => rowsOf(root)[3]!.props.onClick({ ...CLICK, shiftKey: true }));
    expect(mapProps!.range).toEqual({ from: 50, to: 300 });
    expect(phone.callsOf('activity.range').pop()?.params).toEqual({
      id: 'ride-3',
      from: 50,
      to: 300,
    });
    expect(location.hash).toContain('laps=1.2.3');
    expect(location.hash).toContain('range=50-300');
  });

  it('gives no combined range for laps one and three and keeps each lap on its own row', async () => {
    const root = await mount({ facts: { intervals: FOUR }, route: ROUTE });
    const before = phone.callsOf('activity.range').length;
    await act(async () => rowsOf(root)[0]!.props.onClick(CLICK));
    await act(async () => rowsOf(root)[2]!.props.onClick({ ...CLICK, ctrlKey: true }));
    expect(mapProps!.range).toBeNull();
    expect(byId(root, 'range-readout')).toHaveLength(0);
    expect(rowsOf(root).map((row) => row.props['aria-selected'])).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(phone.callsOf('activity.range').length).toBe(before + 1);
  });

  it('opens the same view from an address that holds the laps', async () => {
    const root = await mount({
      facts: { intervals: FOUR },
      route: {
        ...ROUTE,
        query: [
          ['laps', '1.2.3'],
          ['range', '50-300'],
        ],
      },
    });
    expect(mapProps!.range).toEqual({ from: 50, to: 300 });
    expect(byId(root, 'range-readout')).toHaveLength(1);
  });

  it('orders the laps by a column head and keeps the order in the address', async () => {
    const root = await mount({ facts: { intervals: FOUR }, route: ROUTE });
    const head = hosts(root, 'button').find(
      (b) => b.props['data-kit'] === 'sort' && textOf(b).includes('connectPage.chart.power')
    )!;
    await act(async () => head.props.onClick());
    expect(location.hash).toContain('sort-laps=power');
  });
});

describe('the map and charts divider', () => {
  const held: Record<string, string> = { 'activity-split': '400' };
  beforeEach(() => {
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => held[key] ?? null,
      setItem: (key: string, value: string) => {
        held[key] = value;
      },
      removeItem: (key: string) => {
        delete held[key];
      },
    };
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('puts the map and the charts in the kit split pane and restores the kept width', async () => {
    const root = await mount();
    const split = root.root.findAll(
      (n) => n.props['data-kit'] === 'split' && typeof n.type === 'string'
    );
    expect(split).toHaveLength(1);
    const panes = root.root.findAll(
      (n) => n.props['data-kit'] === 'split-pane' && typeof n.type === 'string'
    );
    expect(panes).toHaveLength(2);
    expect(hosts(panes[0]!, 'div').some((d) => d.props.id === 'activity-map')).toBe(true);
    expect(hosts(panes[1]!, 'div').some((d) => d.props.id === 'activity-main')).toBe(true);
    const divider = root.root.findByProps({ role: 'separator' });
    expect(divider.props['aria-valuenow']).toBe(400);
  });

  it('collapses the split to the charts when the activity has no map', async () => {
    const root = await mount({ detailData: { ...DETAIL, hasGpsTrack: false } as DetailData });
    const split = root.root.findAll(
      (n) => n.props['data-kit'] === 'split' && typeof n.type === 'string'
    );
    expect(split[0]!.props['data-collapsed']).toBe(true);
  });
});
