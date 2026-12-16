import {
  chartDataOf,
  doublesOf,
  factsOfDetail,
  portionHolds,
  type DetailData,
  type Laps,
  type Streams,
  rangeGroups,
  statGroups,
  keyFigures,
  fitToSave,
  gpxToSave,
} from '../../../web/connect/activity';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { ActivityPage } from '../../../web/connect/pages/ActivityPage';
import {
  activityEditForm,
  activityEditOf,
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
import { setUnitSystem, unitSystemNow } from '../../../web/connect/format';
import {
  activityMapSpec,
  endpointsData,
  gradeLine,
  numberSections,
  speedLine,
  splitOverlay,
  trackLine,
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

const encode = (values: number[]) => {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, at) => view.setFloat64(at * 8, value, true));
  return Buffer.from(bytes).toString('base64');
};

const streams = (parts: Partial<Streams>): Streams => ({
  latlng: '',
  time: '',
  altitude: '',
  heartrate: '',
  watts: '',
  cadence: '',
  velocitySmooth: '',
  distance: '',
  gradeSmooth: '',
  temp: '',
  wbal: '',
  gap: '',
  noElevation: false,
  ...parts,
});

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

const WITHOUT_GPX = {
  includes: (method: string) => method !== 'export.activityGpx',
} as unknown as readonly string[];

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

vaultDescribe('connectPageActivity', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 0);
    useVariant('../../../web/connect/map/ActivityMap', 0);
  });

  /**
   * Scenario: the activity page draws a ride from the phone's detail reads.
   *
   * Expected behaviour: the engine's 64-bit float buffers decode to the chart's
   * series on the time axis; a series of another length than the time axis is
   * dropped; an activity with no time axis has no chart; laps and sections
   * become the right column's rows without repeating a section.
   */

  describe('the activity page data', () => {
    it('reads little-endian doubles, with a gap as NaN', () => {
      const read = doublesOf(encode([1.5, NaN, -3]));
      expect(read.length).toBe(3);
      expect(read[0]).toBe(1.5);
      expect(read[1]).toBeNaN();
      expect(read[2]).toBe(-3);
      expect(doublesOf('').length).toBe(0);
    });

    it('names each series on the time axis and drops one of another length', () => {
      const data = chartDataOf(
        streams({
          time: encode([0, 1, 2]),
          distance: encode([0, 5, 10]),
          watts: encode([100, 150, 200]),
          velocitySmooth: encode([4, 5, 6]),
          heartrate: encode([120, 130]),
        })
      );
      expect(data?.time).toEqual([0, 1, 2]);
      expect(Object.keys(data?.series ?? {}).sort()).toEqual(['velocity', 'watts']);
    });

    it('draws no chart for an activity with no time axis', () => {
      expect(chartDataOf(streams({ watts: encode([1, 2]) }))).toBeNull();
      expect(chartDataOf(undefined)).toBeNull();
      const bare = streams({ time: encode([0, 1]), noElevation: true });
      expect(chartDataOf(bare)?.noElevation).toBe(true);
    });

    it('turns laps and sections into rows, once per section', () => {
      const laps = {
        intervals: {
          intervals: [
            {
              kind: 'work',
              movingTime: 300,
              distance: 2760,
              label: 'Lantern climb',
              startIndex: 0,
              endIndex: 99,
            },
            {
              kind: 'recovery',
              movingTime: 120,
              distance: null,
              label: null,
              startIndex: 100,
              endIndex: 150,
            },
          ],
        },
      } as unknown as Laps;
      const detail = {
        matchedSections: [{ id: 's1', name: 'Col', distanceMeters: 1200 }],
        customSections: [
          { id: 's1', name: 'Col', distanceMeters: 1200 },
          { id: 'c1', name: null, distanceMeters: 400 },
        ],
      } as unknown as DetailData;
      const facts = factsOfDetail(laps, detail);
      expect(facts.intervals).toEqual([
        {
          name: 'Lantern climb',
          time: '5 min',
          distance: expect.stringContaining('2'),
          portion: { from: 0, to: 99 },
          seconds: 300,
          metres: 2760,
          speed: null,
        },
        {
          name: 'Recovery',
          time: '2 min',
          distance: '',
          portion: { from: 100, to: 150 },
          seconds: 120,
          metres: null,
          speed: null,
        },
      ]);
      expect(facts.sections?.map((row) => row.id)).toEqual(['s1', 'c1']);
      expect(facts.sections?.[1]?.name).toBe('c1');
      expect(factsOfDetail(undefined, undefined)).toEqual({
        sections: [],
        passes: [],
        standing: [],
        memberships: [],
        routes: [],
        intervals: [],
        zones: [],
        notes: [],
      });
    });

    it('places each interval in the zone band its mean power falls in, or its mean heart rate without power', () => {
      const interval = (averageWatts: number | null, averageHeartrate: number | null) =>
        ({
          kind: 'work',
          movingTime: 60,
          distance: 300,
          label: null,
          averageWatts,
          averageHeartrate,
          startIndex: 0,
          endIndex: 1,
        }) as const;
      const laps = {
        intervals: {
          intervals: [
            interval(220, 120),
            interval(200, null),
            interval(null, 165),
            interval(null, 185),
            interval(400, null),
            interval(null, null),
          ],
        },
      } as unknown as Laps;
      const detail = {
        hrZones: [
          { zone: 1, minBpm: 0, maxBpm: 120, share: 0.1 },
          { zone: 2, minBpm: 120, maxBpm: 150, share: 0.2 },
          { zone: 3, minBpm: 150, maxBpm: 170, share: 0.3 },
        ],
        powerZones: [
          { zone: 1, minWatts: 0, maxWatts: 150, share: 0.1 },
          { zone: 2, minWatts: 150, maxWatts: 200, share: 0.2 },
          { zone: 3, minWatts: 200, maxWatts: 250, share: 0.3 },
          { zone: 4, minWatts: 250, maxWatts: null, share: 0.4 },
        ],
      } as unknown as DetailData;
      expect(factsOfDetail(laps, detail).intervals?.map((row) => row.band)).toEqual([
        3,
        3,
        3,
        3,
        4,
        undefined,
      ]);
      expect(
        factsOfDetail(laps, { hrZones: detail.hrZones } as unknown as DetailData).intervals?.[0]
          ?.band
      ).toBe(2);
    });

    it('fills the right column from the whole detail read', () => {
      const detail = {
        matchedSections: [{ id: 's1', name: 'Col', distanceMeters: 1200 }],
        customSections: [
          {
            id: 'c1',
            name: 'Ford',
            distanceMeters: 400,
            activityPortions: [
              { activityId: 'other', startIndex: 1, endIndex: 2 },
              { activityId: 'a1', startIndex: 10, endIndex: 20 },
            ],
          },
        ],
        routeGroups: [
          { groupId: 'g1', customName: 'Lake loop', activityIds: ['a1', 'a2'], bestTime: 100 },
          { groupId: 'g2', customName: null, activityIds: ['a1'], bestTime: null },
        ],
        hrZones: [{ zone: 2, minBpm: 110, maxBpm: 130, share: 0.25 }],
        powerZones: [{ zone: 3, minWatts: 150, maxWatts: null, share: 0.5 }],
        fitnessImpact: { fitness: 1.26, fatigue: 4.5, form: -3.2 },
        provenance: 'garmin',
        ledgerChanges: [{ eventId: 1, sectionId: 's1', sectionName: 'Col', kind: 'moved' }],
      } as unknown as DetailData;
      const facts = factsOfDetail(undefined, detail, 'a1');
      expect(facts.routes).toEqual([
        { id: 'g1', name: 'Lake loop', detail: '2 rides' },
        { id: 'g2', name: 'g2', detail: '1 ride' },
      ]);
      expect(facts.sections?.map((row) => row.portion)).toEqual([undefined, { from: 10, to: 20 }]);
      expect(facts.zones?.map((zone) => zone.rows)).toEqual([
        [{ name: 'Z2 110–130 bpm', share: 0.25 }],
        [{ name: 'Z3 150+ W', share: 0.5 }],
      ]);
      const notes = Object.fromEntries((facts.notes ?? []).map((note) => [note.label, note.value]));
      expect(notes['Fitness impact']).toBe('+1.3 fitness, +4.5 fatigue, -3.2 form');
      expect(notes['Source']).toBe('Recorded on the phone from Garmin');
      expect(notes['Section changes']).toBe('1');
      const fromFile = factsOfDetail(undefined, { ...detail, provenance: 'files' }, 'a1');
      const fileNotes = Object.fromEntries((fromFile.notes ?? []).map((n) => [n.label, n.value]));
      expect(fileNotes['Source']).toBe('Imported from a file on this phone');
    });

    it('lists the passes in track order with lap time, place, record flag and history, and the standing on each route', () => {
      const pass = (
        sectionId: string,
        startIndex: number,
        lapTime: number,
        rank: number | null
      ) => ({
        sectionId,
        sectionName: sectionId.toUpperCase(),
        direction: 'forward',
        startIndex,
        lapTime,
        rank,
        isPr: rank === 1,
        historyTimes: [lapTime + 20, lapTime],
        historyActivityIds: ['other', 'a1'],
      });
      const detail = {
        encounters: [pass('ford', 300, 50, null), pass('col', 40, 250, 1)],
        routeGroups: [
          {
            groupId: 'g1',
            customName: 'Lake loop',
            activityIds: ['a1', 'a2'],
            bestTime: 3500,
            avgTime: 3700,
            bestActivityId: 'a2',
          },
        ],
      } as unknown as DetailData;
      const facts = factsOfDetail(undefined, detail, 'a1', 3560);
      expect(
        facts.passes?.map((row) => [row.id, row.lapTime, row.rank, row.pr, row.current])
      ).toEqual([
        ['col', '4:10', 1, true, 1],
        ['ford', '0:50', null, false, 1],
      ]);
      expect(facts.standing).toEqual([
        expect.objectContaining({ id: 'g1', best: '58:20', average: '1:01:40', gap: '+1:00' }),
      ]);
    });

    it('passes each route and section the activity matched through, with whether it is left out of that one', () => {
      const detail = {
        memberships: [
          { kind: 'route', id: 'loop', name: 'Lake loop', excluded: false },
          { kind: 'section', id: 'hill', name: null, excluded: true },
        ],
      } as unknown as DetailData;
      expect(factsOfDetail(undefined, detail, 'a1').memberships).toEqual([
        { kind: 'route', id: 'loop', name: 'Lake loop', excluded: false },
        { kind: 'section', id: 'hill', name: 'hill', excluded: true },
      ]);
    });

    it('lights a section while the crosshair is inside its portion', () => {
      const portion = { from: 10, to: 20 };
      expect(portionHolds(portion, 10)).toBe(true);
      expect(portionHolds(portion, 20)).toBe(true);
      expect(portionHolds(portion, 21)).toBe(false);
      expect(portionHolds(portion, null)).toBe(false);
      expect(portionHolds(undefined, 12)).toBe(false);
    });
  });

  describe('interval figures', () => {
    const lap = (over: Record<string, unknown>) =>
      ({
        kind: 'work',
        movingTime: 60,
        distance: 300,
        label: null,
        averageWatts: null,
        averageHeartrate: null,
        averageSpeed: null,
        averageSpeedMetricText: null,
        averageSpeedImperialText: null,
        startIndex: 0,
        endIndex: 1,
        ...over,
      }) as const;
    const rows = (laps: unknown[], imperial?: boolean) =>
      factsOfDetail(
        { intervals: { intervals: laps } } as unknown as Laps,
        undefined,
        undefined,
        undefined,
        imperial
      ).intervals;

    it('carries mean power, heart rate and the pace text the engine wrote', () => {
      const [row] = rows([
        lap({
          averageWatts: 250,
          averageHeartrate: 150,
          averageSpeed: 3.7,
          averageSpeedMetricText: '4:30',
          averageSpeedImperialText: '7:15',
        }),
      ])!;
      expect(row).toMatchObject({ power: '250', heartRate: '150', pace: '4:30' });
    });

    it('reads the imperial pace text when the athlete uses miles', () => {
      const [row] = rows(
        [lap({ averageSpeedMetricText: '4:30', averageSpeedImperialText: '7:15' })],
        true
      )!;
      expect(row?.pace).toBe('7:15');
    });

    it('writes a speed when the sport has no pace text', () => {
      const [row] = rows([lap({ averageSpeed: 10 })])!;
      expect(row?.pace).toBe('36 km/h');
    });

    it('leaves a figure out when the lap has none, never writing 0', () => {
      const [row] = rows([lap({})])!;
      expect(row).not.toHaveProperty('power');
      expect(row).not.toHaveProperty('heartRate');
      expect(row).not.toHaveProperty('pace');
    });
  });
});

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
    vaultIt(
      'holds at most two primary actions, an Export menu and the More menu, with Edit and Manage in More',
      async () => {
        const { phone } = session();
        const root = await mount(phone);
        const buttons = hosts(header(root), 'button');
        const links = hosts(header(root), 'a');
        expect(buttons.filter((b) => b.props['aria-haspopup'] === 'menu')).toHaveLength(2);
        expect(buttons.length + links.length - 2).toBeLessThanOrEqual(2);
        expect(buttons.map(textOf)).not.toContain('connectPage.export.gpxTrack');
        expect(hosts(header(root), 'input')).toHaveLength(0);

        await act(async () => menuButton(root).props.onClick());
        const items = hosts(root, 'button')
          .filter((b) => b.props.role === 'menuitem')
          .map(textOf);
        expect(items).toEqual(['connectPage.activity.edit', 'connectPage.activity.manage']);
      }
    );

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

    vaultIt(
      'disables the export in its menu, naming the update, on a phone that does not list the GPX method',
      async () => {
        const { phone } = session(undefined, WITHOUT_GPX);
        const root = await mount(phone);
        await act(async () => exportButton(root).props.onClick());
        const items = hosts(root, 'button').filter((b) => b.props.role === 'menuitem');
        expect(items.map(textOf)).toEqual([
          'connectPage.export.gpxTrack',
          'connectPage.export.fitActivity',
        ]);
        expect(items[0]!.props.title).toBe('connectPage.routes.exportNeedsUpdate');
        expect(items[0]!.props.disabled).toBe(true);
        expect(items[1]!.props.disabled).toBeFalsy();
      }
    );
  });

  describe('the activity header without a track', () => {
    vaultIt('offers FIT and disables GPX with its reason, for samples with no track', async () => {
      const { phone } = session();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(
          phone.wrap(
            <ActivityPage
              id="ride-3"
              record={RECORD}
              detail={undefined}
              detailData={{ ...DETAIL, hasGpsTrack: false } as DetailData}
              data={null}
              queries={phone.queries}
            />
          )
        );
      });
      await settle();
      await act(async () => exportButton(root).props.onClick());
      const items = hosts(root, 'button').filter((b) => b.props.role === 'menuitem');
      expect(items.map(textOf)).toEqual([
        'connectPage.export.gpxTrack',
        'connectPage.export.fitActivity',
      ]);
      expect(items[0]!.props.disabled).toBe(true);
      expect(items[0]!.props.title).toBe('connectPage.activity.exportNoTrack');
      expect(items[1]!.props.disabled).toBeFalsy();
    });
  });

  describe('the Manage panel', () => {
    vaultIt(
      'stays closed until Manage is chosen, then holds the heatmap and one switch for each route and section',
      async () => {
        const { phone } = session();
        const root = await mount(phone);
        expect(hosts(root, 'label').filter((l) => hosts(l, 'input').length > 0)).toHaveLength(0);
        await openManage(root);
        expect(switchOf(root, 'connectPage.activity.showOnHeatmap').props.checked).toBe(true);
        expect(switchOf(root, 'Lake loop').props.checked).toBe(true);
        expect(switchOf(root, 'Hill').props.checked).toBe(true);
        expect(switchOf(root, 'Col').props.checked).toBe(false);
        const panel = hosts(root, 'section').find((n) => n.props.id === 'activity-manage')!;
        expect(panel.props.role).toBe('region');
      }
    );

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

    vaultIt('closes on Escape and from its close button', async () => {
      const { phone } = session();
      const root = await mount(phone);
      await openManage(root);
      const panel = () => hosts(root, 'section').find((n) => n.props.id === 'activity-manage');
      await act(async () =>
        panel()!.props.onKeyDown({
          key: 'Escape',
          preventDefault: () => undefined,
          stopPropagation: () => undefined,
        })
      );
      expect(panel()).toBeUndefined();
      await openManage(root);
      const close = hosts(panel()!, 'button').find((b) => textOf(b) === 'common.close')!;
      await act(async () => close.props.onClick());
      expect(panel()).toBeUndefined();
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

    vaultIt(
      'leaves out the heart rate, power and conditions groups for an activity without them',
      () => {
        const bare = {
          ...RECORDConnectPageActivityStats,
          avgHr: null,
          maxHr: null,
          avgPower: null,
          maxPower: null,
          calories: null,
          trainingLoad: null,
          weatherTemp: null,
        } as unknown as FfiActivityRecord;
        const keys = statGroups({ record: bare, summary: SUMMARY, detail: undefined }).map(
          (group) => group.key
        );
        expect(keys).toEqual(['time', 'speed']);
      }
    );

    vaultIt('draws nothing before the record has answered', () => {
      expect(
        statGroups({ record: undefined, summary: SUMMARY, detail: DETAILConnectPageActivityStats })
      ).toEqual([]);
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

    vaultIt('shows average speed where there is no power', () => {
      const noPower = {
        ...RECORDConnectPageActivityStats,
        avgPower: null,
      } as unknown as FfiActivityRecord;
      expect(figures(noPower, DETAILConnectPageActivityStats)).toEqual([
        'distance',
        'movingTime',
        'climbing',
        'averageSpeed',
        'averageHr',
        'trainingLoad',
      ]);
    });

    vaultIt(
      'leaves out a figure the activity does not carry and reads nothing before the record answers',
      () => {
        const bare = {
          ...RECORDConnectPageActivityStats,
          avgHr: null,
          trainingLoad: null,
          elevationGain: 0,
        } as unknown as FfiActivityRecord;
        expect(figures(bare, undefined)).toEqual(['distance', 'movingTime', 'averagePower']);
        expect(keyFigures([])).toEqual([]);
      }
    );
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

    vaultIt('leaves out a figure the engine left out, and a group with none', () => {
      const groups = rangeGroups({
        ...range,
        averageWatts: null,
        maxWatts: null,
        normalisedPower: null,
        averageCadence: null,
      });
      expect(groups.map((group) => group.key)).not.toContain('power');
      expect(groups.map((group) => group.key)).not.toContain('cadence');
    });

    vaultIt('is nothing for no answer', () => {
      expect(rangeGroups(null)).toEqual([]);
      expect(rangeGroups(undefined)).toEqual([]);
    });
  });

  describe('the GPX export', () => {
    const file = { filename: 'Lake_loop.gpx', content: '<gpx/>' };

    it('saves the file the phone wrote, as it is', () => {
      expect(gpxToSave({ outcome: 'ready', file })).toBe(file);
    });

    vaultIt('saves nothing for a missing track, a trimmed-away track or no answer', () => {
      expect(gpxToSave({ outcome: 'noTrack' })).toBeNull();
      expect(gpxToSave({ outcome: 'trimmedAway' })).toBeNull();
      expect(gpxToSave({ outcome: 'ready', file: null })).toBeNull();
      expect(gpxToSave(null)).toBeNull();
    });
  });

  describe('the FIT file the browser saves for an activity', () => {
    const file = { filename: 'Lake_loop.fit', content: 'RklU' };

    it('saves the bytes the phone wrote, decoded from the link answer', () => {
      const saved = fitToSave({ outcome: 'ready', file });
      expect(saved?.filename).toBe('Lake_loop.fit');
      expect(Array.from(saved?.bytes ?? [])).toEqual([70, 73, 84]);
    });

    vaultIt(
      'saves nothing for an activity with no samples, a trimmed-away track or no answer',
      () => {
        expect(fitToSave({ outcome: 'noRows' })).toBeNull();
        expect(fitToSave({ outcome: 'trimmedAway' })).toBeNull();
        expect(fitToSave({ outcome: 'ready', file: null })).toBeNull();
        expect(fitToSave(null)).toBeNull();
      }
    );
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

    vaultIt('marks nothing on an empty track and one end on a single position', () => {
      expect(endpointsData([]).features).toEqual([]);
      expect(endpointsData([[7.3, 46.2]]).features).toHaveLength(1);
    });

    it('builds the phone grade banding over line-progress from the grade and distance streams', () => {
      const expression = gradeLine([0, 0, 8, 8, -8, -8], [0, 100, 200, 300, 400, 500], 'light');
      expect(expression?.[0]).toBe('step');
      expect(expression?.[1]).toEqual(['line-progress']);
    });

    vaultIt('gives no line without at least two grade samples', () => {
      expect(gradeLine([], [], 'light')).toBeNull();
      expect(gradeLine([3], [0], 'light')).toBeNull();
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

    vaultIt('uses the dark zone colours on a dark or satellite base', () => {
      const bands = [{ zone: 4, upper: null }];
      expect(zoneLine([1, 2], [0, 1], bands, 'satellite')![2]).toBe(zoneColour(4, true));
      expect(zoneLine([1, 2], [0, 1], bands, 'light')![2]).toBe(zoneColour(4, false));
    });

    vaultIt('gives no zone line without bands or without two samples', () => {
      expect(zoneLine([1, 2], [0, 1], [], 'light')).toBeNull();
      expect(zoneLine([1], [0], [{ zone: 1, upper: null }], 'light')).toBeNull();
    });

    it('bands speed against its own mean, faster on the cool side', () => {
      const expression = speedLine([5, 5, 10, 10, 15, 15], [0, 1, 2, 3, 4, 5], 'light')!;
      const colours = expression.filter((_, at) => at === 2 || (at > 2 && at % 2 === 0));
      expect(colours).toHaveLength(3);
      expect(new Set(colours).size).toBe(3);
      expect(speedLine([3, 3], [0, 1], 'light')).not.toBeNull();
      expect(speedLine([0, 0, 0], [0, 1, 2], 'light')).toBeNull();
    });

    vaultIt('chooses the banding by the stream the line is coloured by', () => {
      const distance = [0, 1, 2, 3];
      const grade = trackLine({ stream: 'grade', values: [0, 9, 9, -9], distance }, 'light');
      expect(grade).toEqual(gradeLine([0, 9, 9, -9], distance, 'light'));
      const power = trackLine(
        {
          stream: 'power',
          values: [50, 250],
          distance: [0, 1],
          zones: [
            { zone: 1, upper: 100 },
            { zone: 2, upper: null },
          ],
        },
        'light'
      );
      expect(power).toEqual(
        zoneLine(
          [50, 250],
          [0, 1],
          [
            { zone: 1, upper: 100 },
            { zone: 2, upper: null },
          ],
          'light'
        )
      );
      expect(
        trackLine({ stream: 'heartrate', values: [1, 2], distance: [0, 1] }, 'light')
      ).toBeNull();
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

    vaultIt('writes the number on each section feature and draws it with a label layer', () => {
      const overlay = splitOverlay(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { kind: 'section', id: 'col' },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [0, 0],
                  [1, 1],
                ],
              },
            },
            {
              type: 'Feature',
              properties: { kind: 'section', id: 'ford' },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [1, 1],
                  [2, 2],
                ],
              },
            },
          ],
        })
      );
      expect(overlay.sections.features.map((f) => f.properties?.['number'])).toEqual(['1', '2']);
      const spec = activityMapSpec({
        base: 'light',
        activityId: 'ride-3',
        revision: 1,
        overlay,
        crosshair: null,
        highlightedSectionId: null,
        compare: [],
      });
      const label = spec.layers.find((l) => l.id === 'section-number');
      expect(label?.type).toBe('symbol');
      expect(JSON.stringify(label)).toContain('"text-field":["get","number"]');
      expect(JSON.stringify(label)).toContain('"text-font"');
    });

    vaultIt(
      'draws the gradient layer only when a line was given, and the solid line otherwise',
      () => {
        const input: ActivityMapInput = {
          base: 'light',
          activityId: 'ride-3',
          revision: 1,
          overlay: { sections: empty(), portions: empty(), markers: empty() },
          crosshair: null,
          highlightedSectionId: null,
          compare: [],
        };
        const layer = (spec: ReturnType<typeof activityMapSpec>) =>
          spec.layers.find((l) => l.id === 'route-gradient-line');
        expect(JSON.stringify(layer(activityMapSpec(input)))).toContain('"line-opacity":0');
        const coloured = activityMapSpec({
          ...input,
          gradient: ['step', ['line-progress'], '#000', 1, '#111'],
        });
        expect(JSON.stringify(layer(coloured))).toContain('"line-gradient"');
      }
    );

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

  describe('the unit system the activity page passes to the interval facts', () => {
    afterEach(() => setUnitSystem('metric'));

    vaultIt('follows the phone’s choice as it changes', () => {
      expect(unitSystemNow()).toBe('metric');
      setUnitSystem('imperial');
      expect(unitSystemNow()).toBe('imperial');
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
    source: SOURCE,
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

  const SOURCE_ONLY: FfiActivityEdits = { edited: NO_EDIT, source: SOURCE };

  function editSession(options: { refuse?: string; source?: FfiActivityEdit } = {}) {
    let edits: FfiActivityEdits = {
      edited: NO_EDIT,
      source: options.source ?? SOURCE_ONLY.source,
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
    return { phone, writes };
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
      ['activity.setEdit', { activityId: 'ride-3', edit: { name: 'Gravel loop' } }],
    ]);
    expect(phone.callsOf('activity.detail').length).toBeGreaterThan(reads);
    expect(panel(root)).toBeUndefined();
    await undo(root);
    expect(writes[1]).toEqual(['activity.setEdit', { activityId: 'ride-3', edit: {} }]);
  });

  vaultIt('sends nothing on Cancel', async () => {
    const { phone, writes } = editSession();
    const root = await mount(phone);
    await openEdit(root);
    await type(root, 'recording.activityName', 'Gravel loop');
    await press(root, 'common.cancel');
    expect(writes).toEqual([]);
    expect(panel(root)).toBeUndefined();
  });

  vaultIt('shows a refusal under the field it names and keeps the form open', async () => {
    const { phone, writes } = editSession({ refuse: 'effort must be 1 to 10' });
    const root = await mount(phone);
    await openEdit(root);
    await type(root, 'recording.rpe', '11');
    await press(root, 'common.save');
    expect(writes).toEqual([]);
    expect(panel(root)).toBeDefined();
    const alerts = panel(root)!
      .findAll((n) => n.props.role === 'alert')
      .map(textOf);
    expect(alerts.join('')).toContain('effort must be 1 to 10');
  });

  vaultIt('edits an activity with no source copy, and says the change stays in Veloq', async () => {
    const { phone, writes } = editSession({ source: NO_EDIT });
    const root = await mount(phone);
    await openEdit(root);
    expect(fieldOf(root, 'recording.activityName').props.placeholder).toBeUndefined();
    expect(textOf(panel(root)!)).toContain('connectPage.activity.editKept');
    await type(root, 'recording.activityName', 'Gravel loop');
    await press(root, 'common.save');
    expect(writes).toHaveLength(1);
  });

  vaultIt(
    'puts the source’s value back for a changed field, which sends that field absent',
    async () => {
      const { phone, writes } = editSession();
      const root = await mount(phone);
      await openEdit(root);
      await type(root, 'recording.activityName', 'Gravel loop');
      await type(root, 'recording.rpe', '7');
      const back = hosts(panel(root)!, 'button').find(
        (b) => b.props.id === 'activity-edit-source-name'
      )!;
      expect(textOf(back)).toBe('connectPage.activity.useSource');
      await act(async () => back.props.onClick());
      await press(root, 'common.save');
      expect(writes[0]).toEqual(['activity.setEdit', { activityId: 'ride-3', edit: { rpe: 7 } }]);
    }
  );
});
