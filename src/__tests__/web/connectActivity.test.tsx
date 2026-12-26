import {
  type DetailData,
  factsOfDetail,
  rangeGroups,
  sourceTextOf,
  statGroups,
  keyFigures,
  fitToSave,
  gpxToSave,
} from '../../../web/connect/activity';
import { createInstance, type TFunction } from 'i18next';
import english from '../../i18n/locales/en-GB.json';
import spanish from '../../i18n/locales/es.json';
import namespaces from '../../../web/connect/namespaces.json';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { ActivityPage, ActivityRoute } from '../../../web/connect/pages/ActivityPage';
import * as leaveGuard from '../../../web/connect/useLeaveGuard';
import { setUnitSystem } from '../../../web/connect/format';
import * as router from '../../../web/connect/router';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { demoScript, SHOWN_ACTIVITY } from '../__shared__/connectDemoLibrary';
import { withTrack } from '../__shared__/connectDemoBase';
import { answerAsk } from '../__shared__/connectPhoneShim';
import {
  activityEditForm,
  activityEditOf,
  activityFormDiffers,
  refusedField,
  type ActivityEditForm,
} from '../../../web/connect/activityEdit';
import type {
  FfiActivityEdit,
  FfiActivityEdits,
  FfiActivityRecord,
  FfiActivityRange,
} from '../../../web/connect/schema';
import { WriteToasts } from '../../../web/connect/shell/WriteToasts';
import { fakePhone } from '../__shared__/connectPhone';
import {
  activityMapSpec,
  endpointsData,
  gradeLine,
  numberSections,
  speedLine,
  zoneLine,
  type ActivityMapInput,
  type LngLat,
} from '../../../web/connect/map/activityLayers';
import { zoneColour } from '../../../web/connect/theme';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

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

jest.mock('../../../web/connect/map/ActivityMap', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../web/connect/map/ActivityMap',
    [
      () => jest.requireActual('../../../web/connect/map/ActivityMap'),
      () => ({ ActivityMap: () => null }),
    ],
    1
  )
);

const RECORD = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:15:00',
  movingTime: 3_600,
  distance: 24_900,
} as unknown as FfiActivityRecord;

type Membership = { kind: 'route' | 'section'; id: string; name: string; excluded: boolean };

const WRITES = new Set([
  'heatmap.setHidden',
  'route.excludeActivity',
  'route.includeActivity',
  'section.excludeActivity',
  'section.includeActivity',
]);

function session(refuse?: string, methods?: readonly string[]) {
  const state = {
    hidden: false,
    memberships: [
      { kind: 'route', id: 'loop', name: 'Lake loop', excluded: false },
      { kind: 'section', id: 'hill', name: 'Hill', excluded: false },
      { kind: 'section', id: 'col', name: 'Col', excluded: true },
    ] as Membership[],
  };
  const writes: [string, unknown][] = [];
  const phone = fakePhone(async (method, params) => {
    if (WRITES.has(method)) {
      if (refuse) throw new Error(refuse);
      writes.push([method, params]);
      const p = params as { id?: string; hidden?: boolean };
      if (method === 'heatmap.setHidden') state.hidden = p.hidden === true;
      else {
        state.memberships = state.memberships.map((m) =>
          m.id === p.id ? { ...m, excluded: method.endsWith('excludeActivity') } : m
        );
      }
      return { ok: true };
    }
    if (method === 'activity.detail') {
      return {
        hasGpsTrack: true,
        hasSamples: true,
        intervalsId: 'i42',
        heatmapHidden: state.hidden,
        ...state,
      };
    }
    return { text: '', ok: true };
  }, methods);
  return { phone, writes };
}

const DETAIL = {
  hasGpsTrack: true,
  hasSamples: true,
  intervalsId: 'i42',
  heatmapHidden: false,
} as DetailData;

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const mountedPages: ReactTestRenderer[] = [];

async function mount(phone: ReturnType<typeof session>['phone']) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <WriteToasts>
          <ActivityPage
            id="ride-3"
            record={RECORD}
            detail={undefined}
            detailData={DETAIL}
            data={null}
            queries={phone.queries}
          />
        </WriteToasts>
      )
    );
  });
  await settle();
  mountedPages.push(root);
  return root;
}

const hosts = (node: ReactTestRenderer | ReactTestInstance, type: string) =>
  ('root' in node ? node.root : node).findAll((n) => n.type === type);

const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const header = (root: ReactTestRenderer) => root.root.findAllByProps({ id: 'activity-header' })[0]!;

const menuButtonLabelled = (root: ReactTestRenderer, label: string) =>
  hosts(header(root), 'button').find(
    (b) => b.props['aria-haspopup'] === 'menu' && textOf(b) === label
  )!;

const menuButton = (root: ReactTestRenderer) =>
  menuButtonLabelled(root, 'connectPage.activity.more');

const exportButton = (root: ReactTestRenderer) =>
  menuButtonLabelled(root, 'connectPage.exportMenu.label');

async function openManage(root: ReactTestRenderer) {
  await act(async () => menuButton(root).props.onClick());
  const manage = hosts(root, 'button').find(
    (b) => b.props.role === 'menuitem' && textOf(b) === 'connectPage.activity.manage'
  )!;
  await act(async () => manage.props.onClick());
  await settle();
}

function switchOf(root: ReactTestRenderer, name: string) {
  const label = hosts(root, 'label').find((l) => textOf(l).includes(name));
  if (!label) throw new Error(`no switch ${name}`);
  return hosts(label, 'input')[0]!;
}

async function flip(root: ReactTestRenderer, name: string, checked: boolean) {
  await act(async () => switchOf(root, name).props.onChange({ currentTarget: { checked } }));
  await settle();
}

async function undo(root: ReactTestRenderer) {
  const press = hosts(root, 'button').find((b) => textOf(b) === 'common.undo')!;
  await act(async () => press.props.onClick());
  await settle();
}

const RECORDConnectPageActivityStats = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:00:00',
  movingTime: 3_600,
  distance: 30_000,
  elevationGain: 420,
  avgHr: 141.4,
  maxHr: 178,
  avgPower: 212.6,
  maxPower: 640,
  calories: 880,
  trainingLoad: 74,
  weatherTemp: 17.5,
  windSpeed: null,
} as unknown as FfiActivityRecord;

const SUMMARY = {
  id: 'ride-3',
  movingTime: 3_600,
  elapsedTime: 3_800,
  averageSpeed: 8.3,
  maxSpeed: 13,
};

const DETAILConnectPageActivityStats = {
  fitnessImpact: { fitness: 1.2, fatigue: 3.4, form: -2.2, fitnessDays: 42, fatigueDays: 7 },
  highlights: { newGround: [{ activityId: 'ride-3', fraction: 0.12, tiles: 96, newTiles: 11 }] },
} as unknown as DetailData;

function empty(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

afterAll(settleVariants);

describe('connectPageActivityManage', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 1);
    useVariant('../../../web/connect/map/ActivityMap', 1);
  });

  /**
   * Scenario: the activity page offers its one-off actions in a header of at
   * most two actions and a menu, and every setting of the activity in a Manage
   * panel, against a stand-in phone.
   *
   * Expected behaviour: the header holds at most two primary actions and one
   * menu button; the menu lists the GPX and FIT exports and Manage; the Manage panel holds the
   * heatmap switch and one switch for each route and section the activity matched,
   * each write goes through the shared editor and names the reads it changes, and
   * Undo on the toast puts back what the switch changed.
   */

  /** A phone listing every method but the GPX export, as one that has not yet had the method. */

  /** A phone whose activity detail answers with the state its writes have left. */

  beforeEach(() => {
    (globalThis as { document?: unknown }).document = {
      activeElement: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    (globalThis as { window?: unknown }).window = {
      location: { hash: '#/activity/ride-3', assign: () => undefined },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
  });

  // Registered before the stand-in window comes down, so a page's transition timers are cancelled
  // while the window they read still stands.
  afterEach(async () => {
    for (const page of mountedPages.splice(0)) await act(async () => page.unmount());
  });

  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
    delete (globalThis as { window?: unknown }).window;
  });

  /** The switch labelled `name` in the Manage panel. */

  describe('the activity header', () => {
    it('chooses GPX from the Export menu, which asks the phone for the activity file and leaves More without it', async () => {
      const { phone } = session();
      const root = await mount(phone);
      await act(async () => menuButton(root).props.onClick());
      expect(
        hosts(root, 'button')
          .filter((b) => b.props.role === 'menuitem')
          .map(textOf)
      ).not.toContain('connectPage.export.gpxTrack');
      await act(async () => exportButton(root).props.onClick());
      const gpx = hosts(root, 'button').find(
        (b) => b.props.role === 'menuitem' && textOf(b) === 'connectPage.export.gpxTrack'
      )!;
      await act(async () => gpx.props.onClick());
      await settle();
      expect(phone.callsOf('export.activityGpx').map((call) => call.params)).toEqual([
        { id: 'ride-3' },
      ]);
    });
  });

  describe('the Manage panel', () => {
    it('hides the activity from the heatmap through the switch, and Undo shows it again', async () => {
      const { phone, writes } = session();
      const root = await mount(phone);
      await openManage(root);
      await flip(root, 'connectPage.activity.showOnHeatmap', false);
      expect(writes).toEqual([['heatmap.setHidden', { activityId: 'ride-3', hidden: true }]]);
      expect(switchOf(root, 'connectPage.activity.showOnHeatmap').props.checked).toBe(false);
      await undo(root);
      expect(writes[1]).toEqual(['heatmap.setHidden', { activityId: 'ride-3', hidden: false }]);
      expect(switchOf(root, 'connectPage.activity.showOnHeatmap').props.checked).toBe(true);
    });

    it('leaves the activity out of one section, and Undo takes it back in', async () => {
      const { phone, writes } = session();
      const root = await mount(phone);
      await openManage(root);
      await flip(root, 'Hill', false);
      expect(writes).toEqual([['section.excludeActivity', { id: 'hill', activityId: 'ride-3' }]]);
      expect(switchOf(root, 'Hill').props.checked).toBe(false);
      await undo(root);
      expect(writes[1]).toEqual(['section.includeActivity', { id: 'hill', activityId: 'ride-3' }]);
      expect(switchOf(root, 'Hill').props.checked).toBe(true);
    });

    it('takes the activity back into a section it was left out of, and out of a route', async () => {
      const { phone, writes } = session();
      const root = await mount(phone);
      await openManage(root);
      await flip(root, 'Col', true);
      await flip(root, 'Lake loop', false);
      expect(writes).toEqual([
        ['section.includeActivity', { id: 'col', activityId: 'ride-3' }],
        ['route.excludeActivity', { id: 'loop', activityId: 'ride-3' }],
      ]);
    });

    it('shows the engine’s refusal and leaves the switch where it was', async () => {
      const { phone } = session('not now');
      const root = await mount(phone);
      await openManage(root);
      await flip(root, 'Hill', false);
      expect(root.root.findAll((n) => n.props.role === 'alert').map((n) => textOf(n))).toContain(
        '✕not now'
      );
      expect(switchOf(root, 'Hill').props.checked).toBe(true);
    });
  });
});

describe('connectPageActivityStats', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 0);
    useVariant('../../../web/connect/map/ActivityMap', 0);
  });

  /**
   * Scenario: the activity page groups its figures beside the map, shows the
   * engine's figures for a brushed range, exports the track as GPX, and marks the ends of
   * the line and colours it by grade.
   *
   * Expected behaviour: a figure the activity does not carry is left out and a
   * group with no figure is not drawn; a range shows the figures the engine gives
   * for it and leaves out any it does not; the GPX holds one
   * track point per position in order with its elevation; the endpoints source
   * holds the first and last position; the grade line is the phone's own banding.
   */

  describe('the figures beside the map', () => {
    it('groups what the activity carries, in the order time, speed, heart rate, power, load, energy, conditions, new ground', () => {
      const groups = statGroups({
        record: RECORDConnectPageActivityStats,
        summary: SUMMARY,
        detail: DETAILConnectPageActivityStats,
      });
      expect(groups.map((group) => group.key)).toEqual([
        'time',
        'speed',
        'heartRate',
        'power',
        'load',
        'energy',
        'conditions',
        'newGround',
      ]);
      const rows = Object.fromEntries(
        groups.map((group) => [group.key, group.rows.map((row) => row.key)])
      );
      expect(rows['time']).toEqual(['distance', 'movingTime', 'elapsedTime', 'climbing']);
      expect(rows['speed']).toEqual(['averageSpeed', 'topSpeed']);
      expect(rows['heartRate']).toEqual(['averageHr', 'maxHr']);
      expect(rows['power']).toEqual(['averagePower', 'maxPower']);
      expect(rows['load']).toEqual(['trainingLoad', 'fitness', 'fatigue', 'form']);
      expect(rows['energy']).toEqual(['calories']);
      expect(rows['conditions']).toEqual(['temperature']);
      expect(rows['newGround']).toEqual(['newGround']);
    });

    it('writes the figures with their units, and the fitness impact signed', () => {
      const flat = Object.fromEntries(
        statGroups({
          record: RECORDConnectPageActivityStats,
          summary: SUMMARY,
          detail: DETAILConnectPageActivityStats,
        }).flatMap((group) => group.rows.map((row) => [row.key, row.value]))
      );
      expect(flat['distance']).toBe('30.0 km');
      expect(flat['averageHr']).toBe('141 bpm');
      expect(flat['maxPower']).toBe('640 W');
      expect(flat['calories']).toBe('880 kcal');
      expect(flat['temperature']).toBe('18 °C');
      expect(flat['form']).toBe('-2.2');
      expect(flat['fitness']).toBe('+1.2');
      expect(flat['newGround']).toBe('12 %');
    });
  });

  describe('the average speed beside the map', () => {
    it('reads the engine shown speed over moving time, not the stored elapsed-time one', () => {
      const flat = Object.fromEntries(
        statGroups({
          record: RECORDConnectPageActivityStats,
          summary: { ...SUMMARY, averageSpeed: 2.07, shownAverageSpeed: 3.76 },
          detail: DETAILConnectPageActivityStats,
        }).flatMap((group) => group.rows.map((row) => [row.key, row.value]))
      );
      expect(flat['averageSpeed']).toBe('13.5 km/h');
    });
  });

  describe('the speed beside the map for a sport read as a pace', () => {
    const speeds = (sportType: string, summary: object) => {
      const flat = Object.fromEntries(
        statGroups({
          record: { ...RECORDConnectPageActivityStats, sportType },
          summary: { ...SUMMARY, ...summary },
          detail: DETAILConnectPageActivityStats,
        }).flatMap((group) => group.rows.map((row) => [row.key, row.value]))
      );
      return [flat['averageSpeed'], flat['topSpeed']];
    };

    it('writes a run per kilometre, a swim per 100 m and a ride in km/h', () => {
      const run = {
        shownAverageSpeed: 3.33,
        shownAveragePaceMetricText: '5:00',
        shownAveragePaceImperialText: '8:03',
        maxPaceMetricText: '3:50',
        maxPaceImperialText: '6:10',
      };
      expect(speeds('Run', run)).toEqual(['5:00 /km', '3:50 /km']);
      expect(
        speeds('Swim', { shownAveragePaceMetricText: '1:56', maxPaceMetricText: '1:40' })
      ).toEqual(['1:56 /100 m', '1:40 /100 m']);
      expect(speeds('Ride', { shownAverageSpeed: 8.3, maxSpeed: 13 })).toEqual([
        '29.9 km/h',
        '46.8 km/h',
      ]);
    });

    it('writes the imperial pace for an imperial athlete', () => {
      setUnitSystem('imperial');
      try {
        expect(
          speeds('Run', { shownAveragePaceImperialText: '8:03', maxPaceImperialText: '6:10' })
        ).toEqual(['8:03 /mi', '6:10 /mi']);
        expect(speeds('OpenWaterSwim', { shownAveragePaceImperialText: '1:46' })[0]).toBe(
          '1:46 /100 yd'
        );
      } finally {
        setUnitSystem('metric');
      }
    });
  });

  describe('the figures beside the map for an imperial athlete', () => {
    afterEach(() => setUnitSystem('metric'));

    it('writes climb in feet and temperature in Fahrenheit', () => {
      setUnitSystem('imperial');
      const flat = Object.fromEntries(
        statGroups({
          record: { ...RECORDConnectPageActivityStats, elevationGain: 366, weatherTemp: 20 },
          summary: SUMMARY,
          detail: DETAILConnectPageActivityStats,
        }).flatMap((group) => group.rows.map((row) => [row.key, row.value]))
      );
      expect(flat['climbing']).toBe('1,201 ft');
      expect(flat['temperature']).toBe('68 °F');
    });
  });

  describe('the key figures leading the page', () => {
    const figures = (record: FfiActivityRecord, detail: DetailData | undefined) =>
      keyFigures(statGroups({ record, summary: SUMMARY, detail })).map((row) => row.key);

    it('names distance, moving time, climbing, average power, average heart rate and load, in that order', () => {
      expect(figures(RECORDConnectPageActivityStats, DETAILConnectPageActivityStats)).toEqual([
        'distance',
        'movingTime',
        'climbing',
        'averagePower',
        'averageHr',
        'trainingLoad',
      ]);
    });
  });

  describe('the figures of a brushed range', () => {
    const range = {
      samples: 301,
      elapsedSeconds: 300,
      movingSeconds: 290,
      distance: 5000,
      climb: 80,
      descent: 20,
      averageGrade: 1.24,
      averageHeartRate: 151.4,
      maxHeartRate: 172,
      averageWatts: 240,
      maxWatts: 612,
      normalisedPower: 261,
      averageSpeed: 5,
      pace: { metric: '5:00 /km', imperial: '8:03 /mi' },
      averageCadence: 88,
      cadenceUnit: 'stepsPerMinute',
    } as FfiActivityRange;

    const rows = (groups: ReturnType<typeof rangeGroups>) =>
      Object.fromEntries(groups.flatMap((group) => group.rows.map((row) => [row.key, row.value])));

    it("shows the engine's figures, the maximum, climb and normalised power among them", () => {
      const shown = rows(rangeGroups(range));
      expect(shown['maxPower']).toBe('612 W');
      expect(shown['normalisedPower']).toBe('261 W');
      expect(shown['climbing']).toBe('80 m');
      expect(shown['maxHr']).toBe('172 bpm');
      expect(shown['averageGrade']).toBe('1.2 %');
      expect(shown['averagePace']).toBe('5:00 /km');
    });

    it('writes the cadence in the unit the engine sent it in, steps a minute for a run and revolutions for a ride', () => {
      expect(rows(rangeGroups(range))['averageCadence']).toBe('88 spm');
      expect(rows(rangeGroups({ ...range, cadenceUnit: 'rpm' }))['averageCadence']).toBe('88 rpm');
    });
  });

  describe('the GPX export', () => {
    const file = { filename: 'Lake_loop.gpx', content: '<gpx/>' };

    it('saves the file the phone wrote, as it is', () => {
      expect(gpxToSave({ outcome: 'ready', file })).toBe(file);
    });
  });

  describe('the FIT file the browser saves for an activity', () => {
    const file = { filename: 'Lake_loop.fit', content: 'RklU' };

    it('saves the bytes the phone wrote, decoded from the link answer', () => {
      const saved = fitToSave({ outcome: 'ready', file });
      expect(saved?.filename).toBe('Lake_loop.fit');
      expect(Array.from(saved?.bytes ?? [])).toEqual([70, 73, 84]);
    });
  });

  describe('the ends of the line and its colour', () => {
    const positions: LngLat[] = [
      [7.3, 46.2],
      [7.31, 46.21],
      [7.32, 46.22],
    ];

    it('marks the first and last position, start then end', () => {
      const collection = endpointsData(positions);
      expect(
        collection.features.map((f) => [
          f.properties?.['position'],
          (f.geometry as GeoJSON.Point).coordinates,
        ])
      ).toEqual([
        ['start', [7.3, 46.2]],
        ['end', [7.32, 46.22]],
      ]);
    });

    it('builds the phone grade banding over line-progress from the grade and distance streams', () => {
      const expression = gradeLine([0, 0, 8, 8, -8, -8], [0, 100, 200, 300, 400, 500], 'light');
      expect(expression?.[0]).toBe('step');
      expect(expression?.[1]).toEqual(['line-progress']);
    });

    it('steps a power line once per zone band the ride crosses, in the zone colours', () => {
      const bands = [
        { zone: 1, upper: 100 },
        { zone: 2, upper: 200 },
        { zone: 3, upper: null },
      ];
      const watts = [50, 50, 150, 150, 300, 300];
      const distance = [0, 100, 200, 300, 400, 500];
      const expression = zoneLine(watts, distance, bands, 'light')!;
      expect(expression[0]).toBe('step');
      expect(expression[1]).toEqual(['line-progress']);
      const colours = expression.filter((_, at) => at === 2 || (at > 2 && at % 2 === 0));
      expect(colours).toEqual([zoneColour(1, false), zoneColour(2, false), zoneColour(3, false)]);
      const stops = expression.filter((_, at) => at > 2 && at % 2 === 1);
      expect(stops).toEqual([0.4, 0.8]);
    });

    it('bands speed against its own mean, faster on the cool side', () => {
      const expression = speedLine([5, 5, 10, 10, 15, 15], [0, 1, 2, 3, 4, 5], 'light')!;
      const colours = expression.filter((_, at) => at === 2 || (at > 2 && at % 2 === 0));
      expect(colours).toHaveLength(3);
      expect(new Set(colours).size).toBe(3);
      expect(speedLine([3, 3], [0, 1], 'light')).not.toBeNull();
      expect(speedLine([0, 0, 0], [0, 1, 2], 'light')).toBeNull();
    });

    it('numbers the sections by the order the track meets them, a repeat keeping its number', () => {
      expect(numberSections(['col', 'ford', 'col', 'bridge'])).toEqual(
        new Map([
          ['col', 1],
          ['ford', 2],
          ['bridge', 3],
        ])
      );
    });

    it('holds the endpoints in the source the phone layers read', () => {
      const input: ActivityMapInput = {
        base: 'light',
        activityId: 'ride-3',
        revision: 1,
        overlay: { sections: empty(), portions: empty(), markers: empty() },
        crosshair: null,
        highlightedSectionId: null,
        compare: [],
        endpoints: endpointsData(positions),
      };
      const source = activityMapSpec(input).sources['endpoints'];
      expect(JSON.stringify(source)).toContain('"position":"start"');
    });
  });
});

const NO_EDIT: FfiActivityEdit = { name: null, sport: null, description: null, rpe: null };
const SOURCE: FfiActivityEdit = {
  name: 'Morning Ride',
  sport: 'Ride',
  description: 'Sunny',
  rpe: 3,
};

describe('the activity edit form', () => {
  const held = (edited: Partial<FfiActivityEdit>): FfiActivityEdits => ({
    edited: { ...NO_EDIT, ...edited },
    changes: [],
    source: SOURCE,
    editedAt: null,
    joined: false,
  });
  const form = (over: Partial<ActivityEditForm>): ActivityEditForm => ({
    name: null,
    sport: null,
    description: null,
    rpe: null,
    ...over,
  });

  it('sends only the field that differs from the source', () => {
    expect(activityEditOf(form({ name: 'Gravel loop', sport: 'Ride', rpe: '3' }), SOURCE)).toEqual({
      name: 'Gravel loop',
    });
  });

  it('opens each field on the athlete’s value, and a field the source holds on none', () => {
    expect(activityEditForm(held({ name: 'Gravel loop', rpe: 6 }))).toEqual({
      name: 'Gravel loop',
      sport: null,
      description: null,
      rpe: '6',
    });
  });

  it('keeps a removed description, which an empty one says', () => {
    const opened = activityEditForm(held({ description: '' }));
    expect(opened.description).toBe('');
    expect(activityEditOf(opened, SOURCE)).toEqual({ description: '' });
  });

  it('sends nothing for a blank name, an unset effort and an untouched form', () => {
    expect(activityEditOf(form({ name: '  ', rpe: '' }), SOURCE)).toEqual({});
    expect(activityEditOf(activityEditForm(held({})), SOURCE)).toEqual({});
  });

  it('sends an effort off the scale as typed, so the engine refuses it', () => {
    expect(activityEditOf(form({ rpe: '11' }), SOURCE)).toEqual({ rpe: 11 });
  });

  it('holds a change only while a field differs from the form as it opened', () => {
    const opened = activityEditForm(held({ name: 'Gravel loop' }));
    expect(activityFormDiffers(opened, opened)).toBe(false);
    expect(activityFormDiffers({ ...opened, name: 'Gravel loops' }, opened)).toBe(true);
    expect(activityFormDiffers({ ...opened, name: null }, opened)).toBe(true);
    expect(activityFormDiffers({ ...opened, name: 'Gravel loop' }, opened)).toBe(false);
  });

  it('names the field a single-field edit was refused on, and none for several', () => {
    expect(refusedField({ name: 'x' })).toBe('name');
    expect(refusedField({ rpe: 11 })).toBe('rpe');
    expect(refusedField({ name: 'x', rpe: 4 })).toBeNull();
    expect(refusedField({})).toBeNull();
  });
});

describe('editing an activity on the page', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 1);
    useVariant('../../../web/connect/map/ActivityMap', 1);
  });

  const SOURCE_ONLY: FfiActivityEdits = {
    edited: NO_EDIT,
    changes: [],
    source: SOURCE,
    editedAt: null,
    joined: false,
  };

  function editSession(options: { refuse?: string; source?: FfiActivityEdit } = {}) {
    let edits: FfiActivityEdits = {
      edited: NO_EDIT,
      changes: [],
      source: options.source ?? SOURCE_ONLY.source,
      editedAt: null,
      joined: false,
    };
    const writes: [string, unknown][] = [];
    const phone = fakePhone(async (method, params) => {
      if (method === 'activity.setEdit') {
        if (options.refuse) throw new Error(options.refuse);
        writes.push([method, params]);
        const ask = params as { edit: Partial<FfiActivityEdit> };
        const before = edits;
        edits = { ...edits, edited: { ...NO_EDIT, ...ask.edit } };
        return before;
      }
      if (method === 'activity.detail') {
        return {
          hasGpsTrack: true,
          hasSamples: true,
          intervalsId: null,
          heatmapHidden: false,
          edits,
        };
      }
      return { text: '', ok: true };
    });
    /** A rename made on the phone, then the page's read asked again as the change feed does. */
    const phoneRenames = async (name: string) => {
      edits = { ...edits, edited: { ...edits.edited, name } };
      await act(async () => phone.queries.invalidate(() => true));
      await settle();
    };
    return { phone, writes, phoneRenames };
  }

  beforeEach(() => {
    (globalThis as { document?: unknown }).document = {
      activeElement: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    (globalThis as { window?: unknown }).window = {
      location: { hash: '#/activity/ride-3', assign: () => undefined },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
  });

  afterEach(async () => {
    for (const page of mountedPages.splice(0)) await act(async () => page.unmount());
    delete (globalThis as { document?: unknown }).document;
    delete (globalThis as { window?: unknown }).window;
  });

  async function openEdit(root: ReactTestRenderer) {
    await act(async () => menuButton(root).props.onClick());
    const edit = hosts(root, 'button').find(
      (b) => b.props.role === 'menuitem' && textOf(b) === 'connectPage.activity.edit'
    )!;
    await act(async () => edit.props.onClick());
    await settle();
  }

  const panel = (root: ReactTestRenderer) =>
    hosts(root, 'section').find((n) => n.props.id === 'activity-edit');

  function fieldOf(root: ReactTestRenderer, label: string) {
    const name = hosts(panel(root)!, 'label').find((l) => textOf(l).includes(label));
    if (!name) throw new Error(`no field ${label}`);
    return panel(root)!.findAll((n) => n.type === 'input' && n.props.id === name.props.htmlFor)[0]!;
  }

  async function type(root: ReactTestRenderer, label: string, value: string) {
    await act(async () => fieldOf(root, label).props.onChange({ currentTarget: { value } }));
  }

  async function press(root: ReactTestRenderer, label: string) {
    const button = hosts(panel(root)!, 'button').find((b) => textOf(b) === label)!;
    await act(async () => button.props.onClick());
    await settle();
  }

  it('renames an activity with one write that carries the name, and Undo sends what was held', async () => {
    const { phone, writes } = editSession();
    const root = await mount(phone);
    await openEdit(root);
    expect(fieldOf(root, 'recording.activityName').props.placeholder).toBe('Morning Ride');
    await type(root, 'recording.activityName', 'Gravel loop');
    const reads = phone.callsOf('activity.detail').length;
    await press(root, 'common.save');
    expect(writes).toEqual([
      [
        'activity.setEdit',
        { activityId: 'ride-3', edit: { name: 'Gravel loop' }, changed: ['name'] },
      ],
    ]);
    expect(phone.callsOf('activity.detail').length).toBeGreaterThan(reads);
    expect(panel(root)).toBeUndefined();
    await undo(root);
    expect(writes[1]).toEqual([
      'activity.setEdit',
      { activityId: 'ride-3', edit: {}, changed: ['name'] },
    ]);
  });

  it('leaves a name the phone changed meanwhile out of the fields a save sends', async () => {
    const { phone, writes, phoneRenames } = editSession();
    const root = await mount(phone);
    await openEdit(root);
    await type(root, 'activityDetail.edit.description', 'Windy');
    await phoneRenames('Phone name');
    await press(root, 'common.save');
    expect(writes).toHaveLength(1);
    expect((writes[0]![1] as { changed: string[] }).changed).toEqual(['description']);
  });

  // The demo phone answers every activity read, so the page runs over the real query layer.
  const demo = demoScript({ browserFingerprint: 'b', phoneProof: 'p', phoneFingerprint: 'f' });
  const demoPhone = () =>
    fakePhone(
      (method, params) => answerAsk(demo, method, params as Record<string, unknown>).result
    );
  const NEXT = withTrack.find((a) => a.id !== SHOWN_ACTIVITY)!.id;
  const SNAPSHOT = {
    libraryChanges: 0,
    state: { name: 'connected', methods: [] },
  } as unknown as Snapshot;

  const routeOf = (phone: ReturnType<typeof demoPhone>, address: string) =>
    phone.wrap(
      <ActivityRoute session={{} as Session} snapshot={SNAPSHOT} route={parse(address)} />
    );

  async function mountRoute(phone: ReturnType<typeof demoPhone>, address: string) {
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(routeOf(phone, address));
    });
    await settle();
    mountedPages.push(root);
    return root;
  }

  async function stepTo(root: ReactTestRenderer, phone: ReturnType<typeof demoPhone>, id: string) {
    await act(async () => root.update(routeOf(phone, `#/activity/${id}`)));
    await settle();
  }

  it('closes the edit panel when the athlete steps to another activity', async () => {
    const phone = demoPhone();
    const root = await mountRoute(phone, `#/activity/${SHOWN_ACTIVITY}`);
    await openEdit(root);
    await type(root, 'recording.activityName', 'Gravel loop');
    await stepTo(root, phone, NEXT);
    expect(panel(root)).toBeUndefined();
    await openEdit(root);
    expect(fieldOf(root, 'recording.activityName').props.value).not.toBe('Gravel loop');
    expect(phone.callsOf('activity.setEdit')).toEqual([]);
  });

  it('holds the edit against leaving while its form differs from the phone', async () => {
    const guard = jest.spyOn(leaveGuard, 'useLeaveGuard');
    const phone = demoPhone();
    const root = await mountRoute(phone, `#/activity/${SHOWN_ACTIVITY}`);
    await openEdit(root);
    expect(guard.mock.lastCall?.[1]).toBe(false);
    await type(root, 'recording.activityName', 'Gravel loop');
    expect(guard.mock.lastCall?.[1]).toBe(true);
    expect(guard.mock.lastCall?.[0]).toMatchObject({ screen: 'activity', id: SHOWN_ACTIVITY });
    guard.mockRestore();
  });

  it('opens an activity merged into another under the key its record answers, and edits nothing under the old one', async () => {
    const replaced = jest.spyOn(router, 'replaceRoute').mockImplementation(() => undefined);
    const phone = fakePhone((method, params) => {
      const ask = params as Record<string, unknown>;
      if (ask.id !== 'i900') return answerAsk(demo, method, ask).result;
      return method === 'activity.record'
        ? answerAsk(demo, method, { ...ask, id: SHOWN_ACTIVITY }).result
        : undefined;
    });
    const root = await mountRoute(phone, '#/activity/i900?range=10-20');

    expect(replaced).toHaveBeenCalledTimes(1);
    expect(replaced.mock.lastCall?.[0]).toMatchObject({
      screen: 'activity',
      id: SHOWN_ACTIVITY,
      query: [['range', '10-20']],
    });
    expect(root.root.findAllByProps({ id: 'activity-header' })).toEqual([]);
    expect(
      phone.callsOf('activity.range').filter((c) => (c.params as { id: string }).id === 'i900')
    ).toEqual([]);
    replaced.mockRestore();
  });

  it('does not light the previous activity’s range on the next one', async () => {
    const phone = demoPhone();
    const root = await mountRoute(phone, `#/activity/${SHOWN_ACTIVITY}?range=10-20`);
    expect(
      phone
        .callsOf('activity.range')
        .some((c) => (c.params as { id: string }).id === SHOWN_ACTIVITY)
    ).toBe(true);
    await stepTo(root, phone, NEXT);
    expect(
      phone.callsOf('activity.range').filter((c) => (c.params as { id: string }).id === NEXT)
    ).toEqual([]);
  });
});

/** The English the bundle reads for a dotted key, with its `{{values}}` filled in. */
function englishOf(key: string, values: Record<string, string> = {}): string {
  const text = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], english);
  if (typeof text !== 'string') throw new Error(`no English text for ${key}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '');
}

describe('the Source row of the figures', () => {
  /**
   * Scenario: the page hands the figures the line it wrote for where the ride is held.
   *
   * Expected behaviour: the Source row shows that text, not a wording of its own.
   */
  const englishT = englishOf as unknown as TFunction;

  it('writes the Source row of the figures from the text it is given, not a fixed wording', () => {
    const facts = factsOfDetail(
      undefined,
      { provenance: 'garmin' } as unknown as DetailData,
      'ride-3',
      null,
      false,
      'Map from this phone. Load from intervals.icu.',
      englishT
    );
    expect(facts.notes).toContainEqual({
      label: 'Source',
      value: 'Map from this phone. Load from intervals.icu.',
    });
  });
});

describe('where a ride is held, in the phone’s words', () => {
  /**
   * Scenario: the link carries the phone's places summary for a paired lift held here and at
   * intervals.icu, a Garmin route held here and at Garmin, and a ride whose upload failed.
   *
   * Expected behaviour: Connect writes the same "Where it is" line the phone's row shows, with the
   * one status that needs attention in place of the list, and no line when no summary came.
   */
  it.each<[string, Parameters<typeof sourceTextOf>[0], string]>([
    [
      'a paired lift held here and at intervals.icu',
      { heldAt: ['intervals'], attention: null },
      'This phone, intervals.icu',
    ],
    [
      'a Garmin route held here and at Garmin',
      { heldAt: ['garmin'], attention: null },
      'This phone, Garmin',
    ],
    [
      'a ride whose upload failed',
      { heldAt: ['garmin'], attention: 'uploadFailed' },
      'Upload failed',
    ],
  ])('reads %s as the phone reads it', (_, summary, expected) => {
    expect(sourceTextOf(summary, englishOf as unknown as TFunction)).toBe(expected);
  });

  it.each<[Parameters<typeof sourceTextOf>[0] & object, string]>([
    [{ heldAt: ['intervals'], attention: null }, 'activity.places.intervals'],
    [{ heldAt: ['garmin'], attention: null }, 'activity.places.garmin'],
    [{ heldAt: ['files'], attention: null }, 'activity.places.files'],
    [{ heldAt: ['healthConnect'], attention: null }, 'activity.places.healthConnect'],
    [{ heldAt: ['appleHealth'], attention: null }, 'activity.places.appleHealth'],
  ])('names the place %j in the phone’s own words', (summary, placeKey) => {
    expect(sourceTextOf(summary, englishOf as unknown as TFunction)).toBe(
      `${englishOf('activity.places.thisPhone')}, ${englishOf(placeKey)}`
    );
  });

  it('draws no line when the link carries no summary', () => {
    expect(sourceTextOf(undefined, englishOf as unknown as TFunction)).toBeNull();
  });
});

describe('times and distances written as the phone writes them', () => {
  // The builder takes the translator the page passes; these lap rows carry no words to read.
  const keyOf = ((key: string) => key) as unknown as TFunction;
  const factsWith = (laps: Parameters<typeof factsOfDetail>[0]) =>
    factsOfDetail(laps, undefined, undefined, undefined, false, null, keyOf);
  const lapsOf = (movingTime: number, distance: number) =>
    ({
      intervals: {
        intervals: [{ kind: 'work', movingTime, distance, startIndex: 0, endIndex: 9 }],
      },
    }) as unknown as Parameters<typeof factsOfDetail>[0];

  it('keeps the seconds of a lap, so a 45 second repeat is not 0 min', () => {
    expect(factsWith(lapsOf(45, 100)).intervals?.[0]?.time).toBe('0:45');
    expect(factsWith(lapsOf(130, 100)).intervals?.[0]?.time).toBe('2:10');
    expect(factsWith(lapsOf(170, 100)).intervals?.[0]?.time).toBe('2:50');
  });

  it('writes a short lap in metres', () => {
    expect(factsWith(lapsOf(45, 340)).intervals?.[0]?.distance).toBe('340 m');
  });

  it('keeps the seconds of a selected range', () => {
    const shown = rangeGroups({
      movingSeconds: 30,
      elapsedSeconds: 45,
      distance: 0,
    } as unknown as Parameters<typeof rangeGroups>[0]);
    const rows = Object.fromEntries(shown.flatMap((g) => g.rows.map((r) => [r.key, r.value])));
    expect(rows['movingTime']).toBe('0:30');
    expect(rows['elapsedTime']).toBe('0:45');
  });
});

describe('the activity figures and laps, translated as the page translates them', () => {
  /**
   * Scenario: an athlete who reads Spanish opens a ride with an unnamed warm-up lap, a rest, an
   * active recovery and a lap the device closed, heart rate zones, a fitness impact, a section
   * change and a route the athlete has ridden five times.
   *
   * Expected behaviour: every word the laps, the zone cards, the Fitness impact card and the
   * standing table print comes from the locale the page loaded, through the same keys the phone
   * reads. The page loads only the namespaces its list names, so a word that sits outside them
   * would print as its key. The standing column shows a bare count, because its header already
   * says what is counted.
   */

  const bundle = Object.fromEntries(
    namespaces
      .filter((name) => name in spanish)
      .map((name) => [name, spanish[name as keyof typeof spanish]])
  );
  const i18n = createInstance();
  const t = ((key: string, values?: object) =>
    i18n.t(key as never, values as never)) as unknown as TFunction;

  beforeAll(async () => {
    await i18n.init({
      lng: 'es',
      resources: { es: { translation: bundle } } as never,
      interpolation: { escapeValue: false },
      initAsync: false,
    });
  });

  const lap = (kind: string, index: number) => ({
    kind,
    label: null,
    startIndex: index * 10,
    endIndex: index * 10 + 9,
    startTime: null,
    endTime: null,
    zone: null,
    averageWatts: null,
    averageHeartrate: null,
    averageSpeed: null,
    movingTime: 60,
    distance: 1000,
  });

  it('names each unnamed lap by its kind in the locale, rest and active recovery among them', () => {
    const facts = factsOfDetail(
      {
        intervals: {
          intervals: [lap('warmup', 0), lap('rest', 1), lap('activeRecovery', 2), lap('lap', 3)],
        },
      } as never,
      undefined,
      'ride-3',
      null,
      false,
      null,
      t
    );
    expect(facts.intervals?.map((row) => row.name)).toEqual([
      spanish.intervalTypes.warmup.long,
      spanish.intervalTypes.rest.long,
      spanish.intervalTypes.activeRecovery.long,
      spanish.intervalTypes.lap.long,
    ]);
  });

  it('words the zone cards, the fitness impact and the section changes, and counts a route in a bare figure', () => {
    const facts = factsOfDetail(
      undefined,
      {
        hrZones: [{ zone: 2, minBpm: 120, maxBpm: 140, share: 0.4 }],
        fitnessImpact: { fitness: 1.2, fatigue: -3.4, form: 0.5 },
        ledgerChanges: [
          {
            eventId: 7,
            sectionId: 'climb-1',
            sectionName: 'Hill climb',
            kind: 'recut',
            relation: 'record_gained',
            at: '2026-03-01T10:00:00Z',
          },
        ],
        routeGroups: [
          {
            groupId: 'hill-loop',
            customName: 'Hill loop',
            activityIds: ['a', 'b', 'c', 'd', 'e'],
            bestTime: 1200,
            avgTime: 1300,
            bestActivityId: 'a',
          },
        ],
      } as unknown as DetailData,
      'ride-3',
      1250,
      false,
      'Map from this phone.',
      t
    );
    expect(facts.zones?.map((zone) => zone.label)).toEqual([
      spanish.connectPage.activity.heartRateZones,
    ]);
    expect(facts.notes).toEqual([
      {
        label: spanish.connectPage.activity.fitnessImpact,
        value: i18n.t('connectPage.activity.fitnessImpactValue', {
          fitness: '+1.2',
          fatigue: '-3.4',
          form: '+0.5',
        }),
      },
      { label: spanish.connectPage.sourcesTable.columns.source, value: 'Map from this phone.' },
    ]);
    expect(facts.changes).toEqual([
      expect.objectContaining({
        sectionId: 'climb-1',
        name: 'Hill climb',
        lines: [spanish.sectionHistory.relation_record_gained],
      }),
    ]);
    expect(facts.standing?.[0]?.rides).toBe('5');
    expect(facts.routes?.[0]?.detail).toBe(i18n.t('connectPage.library.count', { count: 5 }));
  });
});
