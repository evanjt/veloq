import {
  act,
  type ReactTestRenderer,
  type ReactTestInstance,
  type ReactTestRendererJSON,
} from 'react-test-renderer';
import { SettingsPage } from '../../../web/connect/pages/Settings';
import { deviceRows } from '../../../web/connect/linkedDevices';
import { installWindowStandIn, removeWindowStandIn } from '../__shared__/connectWindowStandIn';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';
import { ConfirmDialog } from '../../../web/connect/ui';
import { formatLocalDate } from '@/shared/time/localDay';
import { Chart } from '../../../web/connect/charts/Chart';
import { Lanes } from '../../../web/connect/charts/Lanes';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('../../../web/connect/ui/Dialog', () =>
  require('../__shared__/moduleVariants').variants('../../../web/connect/ui/Dialog', [
    () => ({
      ...jest.requireActual('../../../web/connect/ui/Dialog'),
      ConfirmDialog: () => null,
    }),
    () => jest.requireActual('../../../web/connect/ui/Dialog'),
  ])
);

const device = (id: string, name: string, scope: string[], lastSeenAt: number | null) => ({
  id,
  name,
  createdAt: 1_700_000_000,
  lastSeenAt,
  expiresAt: null,
  connectedSince: null,
  kind: 'browser',
  scope,
  onlyDirect: false,
});

const connection = (startedAt: number, endReason: string | null, thisNetwork: boolean) => ({
  deviceId: 'b',
  startedAt,
  endedAt: endReason ? startedAt + 60 : null,
  endReason,
  remoteAddress: '192.0.2.7',
  thisNetwork,
  country: thisNetwork ? null : 'CH',
  route: thisNetwork ? 'direct' : 'relay',
  client: null,
});

const DEVICES = {
  devices: [
    device('a', 'Studio desktop', ['read', 'edit', 'import', 'delete'], 1_700_000_500),
    device('b', 'Garden laptop', ['read'], 1_700_000_900),
  ],
  thisBrowser: 'b',
};

const CONNECTIONS = {
  connections: [
    connection(1_700_000_100, 'closed', true),
    connection(1_700_000_800, null, false),
    { ...connection(1_700_000_300, 'window_closed', true), deviceId: 'a' },
  ],
};

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function open(handler: (method: string) => unknown, unlink = jest.fn()) {
  const phone = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <SettingsPage
          session={{ unlink } as never}
          snapshot={{ state: { name: 'connected' } } as never}
          route={{ id: 'linked-devices', query: [] } as never}
        />
      )
    );
  });
  await settle();
  return { root, unlink, phone };
}

const answerWith = (connections: unknown) => (method: string) => {
  if (method === 'status.linkedDevices') return DEVICES;
  if (method === 'status.connections') {
    if (connections === 'refused') throw new Error('unknown-method');
    return connections;
  }
  return {};
};

const DETECTION = {
  enabled: true,
  strictness: { minMatchPct: 80, endpointThreshold: 200 },
  sectionConfig: {
    proximityThreshold: 50,
    minSectionLength: 200,
    maxSectionLength: 5000,
    minActivities: 3,
    divergenceThreshold: 30,
  },
};

function answer(method: string) {
  switch (method) {
    case 'settings.get':
      return {
        values: [
          { key: 'veloq-unit-preference', value: 'metric' },
          { key: 'veloq-theme-preference', value: 'system' },
          { key: 'veloq-primary-sport', value: 'Cycling' },
          { key: 'veloq-language-preference', value: 'en-GB' },
        ],
      };
    case 'settings.profile':
      return { name: 'Sam', measurementPreference: 'meters', weightKg: 70 };
    case 'status.sync':
      return { state: 'idle' };
    case 'status.coverage':
      return { upstream: 10, fetched: 9, tracksUpstream: 10, tracksStored: 8 };
    case 'status.cache':
      return { streamStoreBytes: 2_000_000 };
    case 'detection.settings':
      return DETECTION;
    case 'settings.thresholds':
      return THRESHOLDS;
    case 'detection.setStrictness':
      return {};
    case 'settings.preferences':
      return PREFERENCES;
    default:
      return {};
  }
}

const PREFERENCES = {
  maps: {
    defaultStyle: 'dark',
    exploreStyle: 'satellite',
    terrainMode: 'always',
    sports: [{ activityType: 'Run', style: 'light', terrainMode: 'off' }],
  },
  summaryCard: {
    enabled: true,
    heroMetric: 'hrv',
    showSparkline: false,
    supportingMetrics: ['ftp', 'weight'],
  },
  notifications: { enabled: true, sectionPr: false, fitnessMilestone: true },
};

const THRESHOLDS = {
  profile: [
    { field: 'restingHr', value: null, source: null },
    { field: 'weightKg', value: 70, source: 'sportSettings' },
  ],
  sports: [
    {
      sport: 'Ride',
      hrZones: { upper: [120, 140, 155, 170, 185], source: 'sportSettings' },
      powerZones: [55, 75, 90, 105, 120, 150, 999],
      powerZoneSource: 'sportSettings',
      figures: [
        { field: 'ftp', value: 240, source: 'file' },
        { field: 'thresholdHr', value: 165, source: 'sportSettings' },
        { field: 'maxHr', value: 190, source: 'athlete' },
      ],
    },
    {
      sport: 'Run',
      hrZones: { upper: [60, 70, 80, 90, 100], source: 'default' },
      powerZones: [],
      powerZoneSource: 'default',
      figures: [
        { field: 'ftp', value: null, source: null },
        { field: 'thresholdHr', value: 170, source: 'file' },
        { field: 'maxHr', value: 192, source: 'file' },
      ],
    },
  ],
  hrZoneDefaultPercents: [60, 70, 80, 90, 100],
};

const session = { importArchive: async () => undefined } as never;

const snapshot = {
  state: { name: 'connected' },
  upload: null,
  libraryExport: null,
  writeNotice: null,
} as never;

function leaves(node: ReactTestRendererJSON | ReactTestRendererJSON[] | string | null): string[] {
  if (node === null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(leaves);
  return (node.children ?? []).flatMap((child) => leaves(child));
}

async function render(
  id: string | null,
  handler: (method: string) => unknown = answer,
  methods?: readonly string[]
) {
  const phone = fakePhone(handler, methods);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <SettingsPage session={session} snapshot={snapshot} route={{ id, query: [] } as never} />
      )
    );
  });
  await settle();
  return { phone, root };
}

const ancestors = (node: ReactTestInstance): ReactTestInstance[] =>
  node.parent ? [node.parent, ...ancestors(node.parent)] : [];

function host(root: ReactTestRenderer, tag: string, id: string): ReactTestInstance {
  return root.root.find((node) => node.type === tag && node.props.id === id);
}

afterAll(settleVariants);

describe('connectPageDevices', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/ui/Dialog', 0);
  });

  /**
   * Scenario: the athlete opens the linked devices pane of a browser linked to a phone.
   *
   * Expected behaviour: each linked device is a row with its kind, rights and last seen, this
   * browser first; a read-only link says so; this browser's connections list newest first with
   * network and end reason; a phone that does not list the connection history still shows the
   * rest.
   */

  // The dialog's own modal needs a browser window; the test reads the props the pane gives it.

  beforeEach(installWindowStandIn);

  afterEach(removeWindowStandIn);

  describe('the linked devices table', () => {
    it('marks a link holding only the read word as read-only', () => {
      const rows = deviceRows(DEVICES);
      expect(rows[0]).toMatchObject({ readOnly: true, rights: ['read'] });
      expect(rows[1]).toMatchObject({
        readOnly: false,
        rights: ['read', 'edit', 'import', 'delete'],
      });
    });
  });

  describe('the linked devices pane', () => {
    it('unlinks this browser only after the confirm', async () => {
      const { root, unlink } = await open(answerWith(CONNECTIONS));
      await act(async () => {
        root.root.findByProps({ id: 'device-unlink' }).props.onClick();
      });
      expect(unlink).not.toHaveBeenCalled();
      const dialog = root.root.findByType(ConfirmDialog);
      expect(dialog.props.open).toBe(true);
      await act(async () => {
        dialog.props.onConfirm();
      });
      expect(unlink).toHaveBeenCalledTimes(1);
      expect(unlink).toHaveBeenCalledWith(false);
      root.unmount();
    });

    it('opens the confirm with the phone box unticked, and unlinks the phone too once it is ticked', async () => {
      const { root, unlink } = await open(answerWith(CONNECTIONS));
      await act(async () => {
        root.root.findByProps({ id: 'device-unlink' }).props.onClick();
      });
      // The kit renders a dialog's body in a portal, so the box is read from the element it was given.
      const box = () => {
        const given = root.root.findByType(ConfirmDialog).props.children;
        return (Array.isArray(given.props.children) ? given.props.children[0] : given).props;
      };
      expect(box().id).toBe('unlink-also-phone');
      expect(box().checked).toBe(false);
      await act(async () => {
        box().onChange(true);
      });
      expect(box().checked).toBe(true);
      await act(async () => {
        root.root.findByType(ConfirmDialog).props.onConfirm();
      });
      expect(unlink).toHaveBeenCalledWith(true);
      root.unmount();
    });
  });
});

describe('connectPageSettingsPage', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/ui/Dialog', 1);
  });

  /**
   * Scenario: the athlete opens the settings page in the browser against a phone
   * that holds a profile, a sync state and detection settings.
   *
   * Expected behaviour: the page shows each value through the page's own words,
   * never the engine's key (`meters`, `idle`); a strictness edit is sent as
   * `detection.setStrictness` with the other strictness field as the phone
   * holds it; a file-pick control is the kit's button, not a bare file input.
   */

  beforeEach(installWindowStandIn);

  afterEach(removeWindowStandIn);

  describe('the settings page', () => {
    it('sends detection.setStrictness for an edited strictness value', async () => {
      const { phone, root } = await render('detection-settings');
      const field = root.root.findByProps({ id: 'detection-minMatchPct' });
      await act(async () => {
        field.props.onChange('90');
      });
      await act(async () => {
        root.root.findByProps({ id: 'detection-minMatchPct' }).props.onBlur();
      });
      await settle();
      expect(phone.callsOf('detection.setStrictness')).toEqual([
        {
          method: 'detection.setStrictness',
          params: { minMatchPct: 90, endpointThreshold: 200 },
        },
      ]);
      root.unmount();
    });

    it('shows a refused detection value in the row of its own field', async () => {
      const { root } = await render('detection-settings');
      await act(async () => {
        root.root.findByProps({ id: 'detection-minMatchPct' }).props.onChange('-1');
      });
      await act(async () => {
        root.root.findByProps({ id: 'detection-minMatchPct' }).props.onBlur();
      });
      await settle();
      const field = root.root.findByProps({ id: 'detection-minMatchPct' });
      const row = ancestors(field).find((node) => node.type === 'li');
      expect(row!.findAllByProps({ id: 'detection-notice' }).length).toBeGreaterThan(0);
      root.unmount();
    });

    describe('the equipment pane', () => {
      const SETUP = {
        bars: [{ kind: 'barbell', weight: 45, count: 1 }],
        plates: [{ weight: 5, count: 4 }],
        fixed: [{ kind: 'kettlebell', weight: 35, count: 1 }],
      };
      const equipment = (method: string) =>
        method === 'strength.equipment' ? { weightSymbol: 'lb', setup: SETUP } : answer(method);

      it('shows the setup held and sends the edited setup whole on save', async () => {
        const { phone, root } = await render('strength-equipment', equipment);
        const field = (id: string) => root.root.findByProps({ id }).props;
        expect(field('equipment-bars-0-weight').value).toBe('45');
        expect(field('equipment-bars-0-weight').unit).toBe('lb');
        expect(field('equipment-fixed-0-weight').value).toBe('35');

        await act(async () => {
          field('equipment-plates-0-count').onChange('6');
        });
        await act(async () => {
          field('equipment-save').onClick();
        });
        await settle();

        expect(phone.callsOf('strength.setEquipment').map((call) => call.params)).toEqual([
          { ...SETUP, plates: [{ weight: 5, count: 6 }] },
        ]);
        root.unmount();
      });
    });

    describe('the thresholds table', () => {
      describe('over time', () => {
        const HISTORY = {
          sports: [
            {
              sport: 'Ride',
              lanes: [
                {
                  field: 'ftp',
                  inForce: 230,
                  changes: [
                    { activityId: 'a-1', date: 1_767_225_600, before: 230, after: 245 },
                    { activityId: 'a-2', date: 1_772_323_200, before: 245, after: 252 },
                  ],
                },
              ],
            },
          ],
          eftp: { history: [], historyDays: [], changes: [], coverage: 'empty' },
          thresholdPaces: [],
          activityCoverage: 'loaded',
        };
        const withHistory = (method: string) =>
          method === 'settings.thresholdHistory' ? HISTORY : answer(method);

        it('lists each change with its before and after and a link to the activity, and draws one step each', async () => {
          const { root } = await render('thresholds-settings', withHistory);
          const rows = root.root.findAllByProps({ 'data-threshold-change': true });
          expect(rows).toHaveLength(2);
          const links = rows.map((row) => row.findByType('a').props.href);
          expect(links).toEqual(['#/activity/a-2', '#/activity/a-1']);
          const shown = rows.map((row) => leaves(row.children as never).join(' '));
          expect(shown[0]).toContain('245');
          expect(shown[0]).toContain('252');
          const chart = root.root.findAllByType(Chart)[0]!;
          expect(chart.props.steps.points).toHaveLength(2);
          root.unmount();
        });

        it('lights the table row of the step under the chart crosshair, and none off a step', async () => {
          const { root } = await render('thresholds-settings', withHistory);
          const chart = () => root.root.findAllByType(Chart)[0]!;
          const lit = () =>
            root.root
              .findAllByProps({ 'data-threshold-change': true })
              .map((row) => row.props['aria-current']);
          expect(lit()).toEqual([undefined, undefined]);
          const xs: number[] = chart().props.x.values;
          act(() => chart().props.onAt(xs.indexOf(1_772_323_200 * 1000)));
          expect(lit()).toEqual(['true', undefined]);
          act(() => chart().props.onAt(null));
          expect(lit()).toEqual([undefined, undefined]);
          root.unmount();
        });

        const paceAt = (date: number, speed: number, metricText: string) => ({
          sport: 'Run',
          date,
          pace: { speed, source: 'stored', metricText, imperialText: '' },
        });
        const RUN_HISTORY = {
          ...HISTORY,
          sports: [{ sport: 'Run', lanes: [] }],
          thresholdPaces: [paceAt(1_767_225_600, 4, '4:10'), paceAt(1_772_323_200, 4.2, '3:58')],
        };

        it('lists each run threshold pace reading as a change and draws one step each', async () => {
          const { root } = await render('thresholds-settings', (method) =>
            method === 'settings.thresholdHistory' ? RUN_HISTORY : answer(method)
          );
          const rows = root.root.findAllByProps({ 'data-threshold-change': true });
          expect(rows).toHaveLength(2);
          const shown = rows.map((row) => leaves(row.children as never).join(' '));
          expect(shown[0]).toContain('3:58');
          expect(shown[0]).toContain('4:10');
          const steps = root.root.findAllByType(Chart).map((chart) => chart.props.steps);
          expect(steps.some((entry) => entry?.points.length === 2)).toBe(true);
          root.unmount();
        });

        it('marks each eFTP change on the chart and lists it', async () => {
          const eftpChange = (activityId: string, date: number, eftp: number, delta: number) => ({
            activityId,
            date,
            eftp,
            delta,
            activityName: activityId,
          });
          const { root } = await render('thresholds-settings', (method) =>
            method === 'settings.thresholdHistory'
              ? {
                  ...HISTORY,
                  eftp: {
                    history: [],
                    historyDays: [],
                    changes: [
                      eftpChange('e-1', 1_767_312_000, 250, 10),
                      eftpChange('e-2', 1_772_409_600, 244, -6),
                    ],
                    coverage: 'loaded',
                  },
                }
              : answer(method)
          );
          const rows = root.root.findAllByProps({ 'data-threshold-change': true });
          expect(rows).toHaveLength(4);
          const chart = root.root.findAllByType(Chart)[0]!;
          expect(chart.props.marks.points).toHaveLength(2);
          root.unmount();
        });

        it('draws weight and resting heart rate lanes from the wellness answer', async () => {
          const { root } = await render('thresholds-settings', (method) => {
            if (method === 'settings.thresholdHistory') return HISTORY;
            if (method === 'fitness.wellness') {
              return {
                days: [
                  { date: '2026-01-01', restingHr: 52, weight: 71.5 },
                  { date: '2026-02-01', restingHr: 50, weight: 70.9 },
                ],
                coverage: 'loaded',
              };
            }
            return answer(method);
          });
          const lanes = root.root.findByType(Lanes).props.lanes as { key: string }[];
          expect(lanes.map((lane) => lane.key)).toEqual(['restingHr', 'weight']);
          root.unmount();
        });

        it("edits today's figure from the change table's first row with one settings.setThreshold", async () => {
          const { root, phone } = await render('thresholds-settings', withHistory);
          const first = root.root
            .findAllByType('tr')
            .find((row) => row.props['data-threshold-now']);
          expect(first).toBeDefined();
          expect(first!.findByProps({ id: 'threshold-now-Ride-ftp' }).props.value).toBe('240');
          await act(async () => {
            first!.findByProps({ id: 'threshold-now-Ride-ftp' }).props.onChange('260');
          });
          await act(async () => {
            root.root.findByProps({ id: 'threshold-now-Ride-ftp' }).props.onBlur();
          });
          await settle();
          expect(phone.callsOf('settings.setThreshold')).toEqual([
            {
              method: 'settings.setThreshold',
              params: {
                sport: 'Ride',
                field: 'ftp',
                value: 260,
                effectiveFrom: formatLocalDate(new Date()),
              },
            },
          ]);
          root.unmount();
        });

        it("shows only today's tables against a phone without the history read", async () => {
          const { root, phone } = await render('thresholds-settings', withHistory, [
            'settings.thresholds',
            'settings.setThreshold',
            'settings.get',
            'settings.profile',
          ]);
          expect(root.root.findAllByProps({ 'data-threshold-change': true })).toHaveLength(0);
          expect(root.root.findAllByType(Chart)).toHaveLength(0);
          expect(phone.callsOf('settings.thresholdHistory')).toHaveLength(0);
          expect(root.root.findAllByProps({ id: 'settings-thresholds-Ride' })).toHaveLength(1);
          root.unmount();
        });

        it('writes the watts and bpm the phone answered, never a figure multiplied here', async () => {
          const zoned = (method: string) => {
            const data = answer(method) as typeof THRESHOLDS;
            if (method !== 'settings.thresholds') return answer(method);
            return {
              ...data,
              sports: data.sports.map((sport) =>
                sport.sport === 'Ride'
                  ? {
                      ...sport,
                      powerZoneWatts: [111, 222, 333, 444, 555, 666, null],
                      hrZoneBpm: [101, 102, 103, 104, 105],
                    }
                  : { ...sport, powerZoneWatts: [], hrZoneBpm: [] }
              ),
            };
          };
          const { root } = await render('thresholds-settings', zoned);
          const watts = root.root
            .findAllByProps({ 'data-power-zone': true })
            .map((row) => leaves(row.children as never).join(' '));
          expect(watts[0]).toContain('connectPage.settings.thresholds.zones.watts');
          expect(JSON.stringify(watts[0])).not.toContain('percentOfFtp');
          root.unmount();
        });
      });

      it('sends settings.setThreshold for an edited figure and nothing for an unchanged one', async () => {
        const { phone, root } = await render('thresholds-settings');
        await act(async () => {
          root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.onChange('255');
        });
        await act(async () => {
          root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.onBlur();
        });
        await settle();
        expect(phone.callsOf('settings.setThreshold')).toEqual([
          {
            method: 'settings.setThreshold',
            params: {
              sport: 'Ride',
              field: 'ftp',
              value: 255,
              effectiveFrom: formatLocalDate(new Date()),
            },
          },
        ]);

        await act(async () => {
          root.root.findByProps({ id: 'threshold-Run-maxHr' }).props.onBlur();
        });
        await settle();
        expect(phone.callsOf('settings.setThreshold')).toHaveLength(1);
        root.unmount();
      });

      it('sends settings.setZones for edited zone edges and refuses edges out of order', async () => {
        const { phone, root } = await render('thresholds-settings');
        const edit = async (id: string, text: string) => {
          await act(async () => {
            root.root.findByProps({ id }).props.onChange(text);
          });
          await act(async () => {
            root.root.findByProps({ id }).props.onBlur();
          });
          await settle();
        };
        expect(root.root.findByProps({ id: 'zones-Ride-power' }).props.value).toBe('');

        await edit('zones-Ride-heartRate', '150, 130');
        expect(phone.callsOf('settings.setZones')).toHaveLength(0);
        expect(
          root.root
            .findAllByProps({ id: 'zones-notice-Ride-heartRate' })
            .some((n) => n.props.role === 'alert')
        ).toBe(true);

        await edit('zones-Ride-power', '50, 70, 85, 100, 115, 140');
        expect(phone.callsOf('settings.setZones')).toEqual([
          {
            method: 'settings.setZones',
            params: { sport: 'Ride', kind: 'power', upper: [50, 70, 85, 100, 115, 140] },
          },
        ]);
        root.unmount();
      });

      it('refuses a figure the engine would refuse and shows why, with no write', async () => {
        const { phone, root } = await render('thresholds-settings');
        await act(async () => {
          root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.onChange('-4');
        });
        await act(async () => {
          root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.onBlur();
        });
        await settle();
        expect(phone.callsOf('settings.setThreshold')).toHaveLength(0);
        expect(
          root.root.findAllByProps({ id: 'threshold-notice' }).some((n) => n.props.role === 'alert')
        ).toBe(true);
        root.unmount();
      });

      it("clears a figure the athlete set from the source cell's button", async () => {
        const { phone, root } = await render('thresholds-settings');
        expect(root.root.findAllByProps({ id: 'threshold-clear-Ride-ftp' })).toHaveLength(0);
        await act(async () => {
          root.root.findByProps({ id: 'threshold-clear-Ride-maxHr' }).props.onClick();
        });
        await settle();
        expect(phone.callsOf('settings.setThreshold')).toEqual([
          {
            method: 'settings.setThreshold',
            params: { sport: 'Ride', field: 'maxHr', value: null },
          },
        ]);
        root.unmount();
      });
    });

    describe('the display settings', () => {
      it('sends settings.set for a changed choice, and the control is enabled', async () => {
        const { phone, root } = await render('display-settings');
        const select = root.root.findByProps({ id: 'setting-veloq-theme-preference' });
        expect(select.props.disabled).toBeFalsy();
        await act(async () => {
          select.props.onChange('dark');
        });
        await settle();
        expect(phone.callsOf('settings.set')).toEqual([
          {
            method: 'settings.set',
            params: { key: 'veloq-theme-preference', value: 'dark' },
          },
        ]);
        root.unmount();
      });

      it('shows a refused save under the control it came from, tied to it', async () => {
        const { root } = await render('display-settings', (method) => {
          if (method === 'settings.set') throw new Error('the phone refused');
          return answer(method);
        });
        await act(async () => {
          root.root.findByProps({ id: 'setting-veloq-unit-preference' }).props.onChange('imperial');
        });
        await settle();
        const select = host(root, 'select', 'setting-veloq-unit-preference');
        const row = ancestors(select).find((node) => node.type === 'li');
        const alerts = row!.findAll((node) => node.props.role === 'alert');
        expect(alerts.length).toBeGreaterThan(0);
        expect(leaves(root.toJSON())).toContain('the phone refused');
        const alertId = alerts.find((node) => typeof node.props.id === 'string')!.props.id;
        expect(String(select.props['aria-describedby'])).toContain(alertId);
        expect(root.root.findAll((node) => node.props.role === 'alert')).toHaveLength(
          alerts.length
        );
        root.unmount();
      });

      it('keeps a setting the page cannot offer choices for read-only', async () => {
        const { phone, root } = await render('display-settings');
        expect(root.root.findAllByProps({ id: 'setting-veloq-language-preference' })).toHaveLength(
          0
        );
        expect(leaves(root.toJSON())).toContain('en-GB');
        expect(phone.callsOf('settings.set')).toHaveLength(0);
        root.unmount();
      });
    });
  });

  describe('the This browser section and the settings search', () => {
    const kept = new Map<string, string>();
    const roots: unknown[] = [];

    beforeEach(() => {
      kept.clear();
      (globalThis as { localStorage?: unknown }).localStorage = {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
      };
      (globalThis as { document?: unknown }).document = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        documentElement: { dataset: {} },
      };
    });
    afterEach(() => {
      roots.length = 0;
      delete (globalThis as { localStorage?: unknown }).localStorage;
    });

    it('writes the browser theme to its key and asks the phone for nothing', async () => {
      const { phone, root } = await render('this-browser');
      await act(async () => {
        root.root.findByProps({ id: 'browser-theme' }).props.onChange('dark');
      });
      await settle();
      expect(kept.get('veloq-connect-theme')).toBe('dark');
      expect(phone.callsOf('settings.set')).toEqual([]);
      root.unmount();
    });

    it('writes the phone theme through settings.set and leaves the browser key', async () => {
      const { phone, root } = await render('display-settings');
      await act(async () => {
        root.root.findByProps({ id: 'setting-veloq-theme-preference' }).props.onChange('dark');
      });
      await settle();
      expect(phone.callsOf('settings.set')).toEqual([
        { method: 'settings.set', params: { key: 'veloq-theme-preference', value: 'dark' } },
      ]);
      expect(kept.has('veloq-connect-theme')).toBe(false);
      root.unmount();
    });

    it('keeps the shortcut and sidebar choices under their own keys', async () => {
      const { root } = await render('this-browser');
      await act(async () => {
        root.root.findByProps({ id: 'browser-shortcuts' }).props.onChange(false);
      });
      await act(async () => {
        root.root.findByProps({ id: 'browser-sidebar' }).props.onChange(true);
      });
      expect(kept.get('veloq-connect-shortcuts')).toBe('off');
      expect(kept.get('veloq-connect-sidebar')).toBe('collapsed');
      root.unmount();
    });
  });
});
