/**
 * Scenario: the athlete opens the settings page in the browser against a phone
 * that holds a profile, a sync state and detection settings.
 *
 * Expected behaviour: the page shows each value through the page's own words,
 * never the engine's key (`meters`, `idle`); a strictness edit is sent as
 * `detection.setStrictness` with the other strictness field as the phone
 * holds it; a file-pick control is the kit's button, not a bare file input.
 */

import {
  act,
  type ReactTestInstance,
  type ReactTestRenderer,
  type ReactTestRendererJSON,
} from 'react-test-renderer';

import { SettingsPage } from '../../../web/connect/pages/Settings';
import { installWindowStandIn, removeWindowStandIn } from '../__shared__/connectWindowStandIn';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';

beforeEach(installWindowStandIn);
afterEach(removeWindowStandIn);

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

const PREFERENCE = 'connectPage.settings.preferences';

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
const snapshot = { upload: null, libraryExport: null, writeNotice: null } as never;

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function leaves(node: ReactTestRendererJSON | ReactTestRendererJSON[] | string | null): string[] {
  if (node === null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(leaves);
  return (node.children ?? []).flatMap((child) => leaves(child));
}

async function render(id: string | null, handler: (method: string) => unknown = answer) {
  const phone = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(<SettingsPage session={session} snapshot={snapshot} route={{ id } as never} />)
    );
  });
  await settle();
  return { phone, root };
}

const ancestors = (node: ReactTestInstance): ReactTestInstance[] =>
  node.parent ? [node.parent, ...ancestors(node.parent)] : [];

describe('the settings page', () => {
  it('shows no raw engine key as a value', async () => {
    const { root } = await render(null);
    const shown = leaves(root.toJSON());
    expect(shown).not.toContain('meters');
    expect(shown).not.toContain('idle');
    expect(shown).toContain('Sam');
    root.unmount();
  });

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

  it('shows a loading skeleton and no Not set text while detection settings are pending', async () => {
    const { root } = await render('detection-settings', (method) =>
      method === 'detection.settings' ? new Promise(() => undefined) : answer(method)
    );
    expect(root.root.findAllByProps({ id: 'detection-loading' }).length).toBeGreaterThan(0);
    expect(leaves(root.toJSON())).not.toContain('connectPage.settings.notSet');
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

  it('draws the import file pick through the kit, with no bare file input in the page', async () => {
    const { root } = await render('import-export');
    const bare = root.root.findAll(
      (node) =>
        node.type === 'input' && node.props.type === 'file' && node.props.id === 'import-file'
    );
    // The input is the kit's hidden one, opened by its button.
    expect(bare.every((node) => node.props.style?.display === 'none')).toBe(true);
    expect(root.root.findAllByProps({ id: 'import-file-choose' }).length).toBeGreaterThan(0);
    root.unmount();
  });

  describe('the thresholds table', () => {
    it('shows each figure with the source it came from, in the page words', async () => {
      const { root } = await render('thresholds-settings');
      const shown = leaves(root.toJSON());
      expect(shown).toContain('connectPage.settings.thresholds.source.sportSettings');
      expect(shown).toContain('connectPage.settings.thresholds.source.file');
      expect(shown).toContain('connectPage.settings.thresholds.source.athlete');
      for (const raw of ['file', 'sportSettings', 'athlete']) expect(shown).not.toContain(raw);
      const ftp = root.root.findByProps({ id: 'threshold-Ride-ftp' });
      expect(ftp.props.value).toBe('240');
      expect(root.root.findByProps({ id: 'threshold-profile-restingHr' }).props.value).toBe('');
      root.unmount();
    });

    it('shows each sport its own zone edges, the default only where sport settings list none', async () => {
      const { root } = await render('thresholds-settings');
      const rows = (id: string) =>
        root.root.findByProps({ id }).findAllByProps({ 'data-zone': true });
      expect(rows('settings-zones-Ride')).toHaveLength(5);
      expect(rows('settings-zones-Run')).toHaveLength(5);
      const shown = leaves(root.toJSON());
      expect(shown).toContain('connectPage.settings.thresholds.source.default');
      expect(shown).toContain('connectPage.settings.thresholds.source.sportSettings');
      expect(root.root.findAllByProps({ 'data-power-zone': true })).toHaveLength(7);
      expect(root.root.findAllByProps({ id: 'settings-power-zones-Run' })).toHaveLength(0);
      root.unmount();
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
          params: { sport: 'Ride', field: 'ftp', value: 255, effectiveFrom: '2026-06-17' },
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

    it('shows a refused figure under its own field, in the same row', async () => {
      const { root } = await render('thresholds-settings');
      await act(async () => {
        root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.onChange('-4');
      });
      await act(async () => {
        root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.onBlur();
      });
      await settle();
      const field = root.root.findByProps({ id: 'threshold-Ride-ftp' });
      const row = ancestors(field).find((node) => node.type === 'tr');
      expect(row!.findAllByProps({ id: 'threshold-notice' }).length).toBeGreaterThan(0);
      root.unmount();
    });

    it('restores the saved value when Escape is pressed after typing', async () => {
      const { phone, root } = await render('thresholds-settings');
      await act(async () => {
        root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.onChange('999');
      });
      expect(root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.value).toBe('999');
      await act(async () => {
        root.root
          .findByProps({ id: 'threshold-Ride-ftp' })
          .props.onKeyDown({ key: 'Escape', preventDefault: () => undefined });
      });
      expect(root.root.findByProps({ id: 'threshold-Ride-ftp' }).props.value).toBe('240');
      expect(phone.callsOf('settings.setThreshold')).toHaveLength(0);
      root.unmount();
    });

    it('shows a loading skeleton and no Not set text while the read is pending', async () => {
      const { root } = await render('thresholds-settings', (method) =>
        method === 'settings.thresholds' ? new Promise(() => undefined) : answer(method)
      );
      expect(root.root.findAllByProps({ id: 'thresholds-loading' }).length).toBeGreaterThan(0);
      expect(leaves(root.toJSON())).not.toContain('connectPage.settings.notSet');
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
      expect(root.root.findAll((node) => node.props.role === 'alert')).toHaveLength(alerts.length);
      root.unmount();
    });

    it('keeps a setting the page cannot offer choices for read-only', async () => {
      const { phone, root } = await render('display-settings');
      expect(root.root.findAllByProps({ id: 'setting-veloq-language-preference' })).toHaveLength(0);
      expect(leaves(root.toJSON())).toContain('en-GB');
      expect(phone.callsOf('settings.set')).toHaveLength(0);
      root.unmount();
    });
  });
});

function host(root: ReactTestRenderer, tag: string, id: string): ReactTestInstance {
  return root.root.find((node) => node.type === tag && node.props.id === id);
}

describe('the preference panes', () => {
  const panes = [
    ['map-settings', 'settings-maps'],
    ['summary-card-settings', 'settings-summary-card'],
    ['notification-settings', 'settings-notifications'],
  ] as const;

  it.each(panes)('shows %s as labelled facts and never as stored JSON', async (screen, id) => {
    const { root } = await render(screen);
    expect(root.root.findAllByProps({ id }).length).toBeGreaterThan(0);
    const shown = leaves(root.toJSON());
    expect(root.root.findAllByProps({ id: 'settings-rows' })).toHaveLength(0);
    expect(
      shown.filter((text) => text.trim().startsWith('{') || text.trim().startsWith('['))
    ).toEqual([]);
    expect(shown).toContain('connectPage.settings.paneNote');
    root.unmount();
  });

  it('names the map choices, the card choices and the notification categories', async () => {
    const maps = await render('map-settings');
    const mapText = leaves(maps.root.toJSON());
    expect(mapText).toContain(`${PREFERENCE}.style.dark`);
    expect(mapText).toContain(`${PREFERENCE}.style.satellite`);
    expect(mapText).toContain(`${PREFERENCE}.terrain.always`);
    expect(mapText.some((text) => text.includes(`${PREFERENCE}.maps.terrainFor`))).toBe(true);
    maps.root.unmount();

    const card = await render('summary-card-settings');
    const cardText = leaves(card.root.toJSON());
    expect(cardText).toContain(`${PREFERENCE}.metrics.hrv`);
    expect(cardText.some((text) => text.includes(`${PREFERENCE}.metrics.ftp`))).toBe(true);
    card.root.unmount();

    const notifications = await render('notification-settings');
    const notificationText = leaves(notifications.root.toJSON());
    expect(notificationText).toContain(`${PREFERENCE}.notifications.sectionPr`);
    expect(notificationText).toContain(`${PREFERENCE}.notifications.fitnessMilestone`);
    expect(notificationText).not.toContain('privacyAccepted');
    notifications.root.unmount();
  });
});

describe('the settings layout', () => {
  it('draws each control of a settings pane with its label beside it', async () => {
    const { root } = await render('display-settings');
    const select = host(root, 'select', 'setting-veloq-theme-preference');
    const nodes = [select, ...ancestors(select)];
    expect(
      nodes.some((node) => node.props['data-kit'] === 'field' && node.props['data-beside'])
    ).toBe(true);
    root.unmount();
  });

  it('draws the detection text fields with their labels beside them', async () => {
    const { root } = await render('detection-settings');
    const field = host(root, 'input', 'detection-minMatchPct');
    const nodes = [field, ...ancestors(field)];
    expect(
      nodes.some((node) => node.props['data-kit'] === 'field' && node.props['data-beside'])
    ).toBe(true);
    root.unmount();
  });

  it('lists no phone-only screen in the navigation and names them in one line', async () => {
    const { root } = await render('display-settings');
    const links = root.root.findAll(
      (node) => node.type === 'a' && String(node.props.href).includes('sensor-settings')
    );
    expect(links).toHaveLength(0);
    expect(root.root.findAllByProps({ id: 'settings-phone-only' })).toHaveLength(1);
    expect(leaves(root.toJSON())).toContain('connectPage.settings.phoneOnlyLine');
    root.unmount();
  });

  it('titles the chosen pane as a second-level heading and keeps headings out of the navigation', async () => {
    const { root } = await render('display-settings');
    const title = host(root, 'h2', 'settings-title');
    expect(title.children).toContain('connectPage.settings.rows.display');
    const nav = host(root, 'nav', 'settings-list');
    const headings = nav.findAll(
      (node) => typeof node.type === 'string' && /^h[1-6]$/.test(node.type)
    );
    expect(headings).toHaveLength(0);
    const groups = nav.findAll((node) => node.props.role === 'group');
    expect(groups).toHaveLength(4);
    for (const group of groups) {
      expect(host(root, 'div', group.props['aria-labelledby'])).toBeTruthy();
    }
    root.unmount();
  });

  it('lays the hub landing under one title, with the note beneath it and the profile and status as cards', async () => {
    const { root } = await render(null);
    host(root, 'h2', 'settings-title');
    const shown = leaves(root.toJSON());
    expect(shown.indexOf('connectPage.settings.paneNote')).toBeGreaterThan(-1);
    expect(shown.indexOf('connectPage.settings.paneNote')).toBeLessThan(
      shown.indexOf('connectPage.settings.profile')
    );
    expect(
      root.root.findAll(
        (node) =>
          node.type === 'section' && node.props['aria-label'] === 'connectPage.settings.profile'
      )
    ).toHaveLength(1);
    expect(
      root.root.findAll(
        (node) =>
          node.type === 'section' &&
          node.props['aria-label'] === 'connectPage.settings.libraryStatus'
      )
    ).toHaveLength(1);
    root.unmount();
  });
});

describe('the import and export pane', () => {
  const inPane = (root: ReactTestRenderer, id: string) => {
    const hit = root.root.findAll((n) => n.props.id === id && typeof n.type === 'string');
    return hit.length > 0 && ancestors(hit[0]!).some((a) => a.props.id === 'settings-pane');
  };

  it('holds the import control and the export button inside the settings pane', async () => {
    const { root } = await render('import-export');
    expect(inPane(root, 'import-file')).toBe(true);
    expect(inPane(root, 'export-start')).toBe(true);
    const link = root.root.findAll(
      (n) => n.type === 'a' && n.props.href === '#/settings/import-export'
    )[0]!;
    expect(link.props['aria-current']).toBe(true);
    root.unmount();
  });

  it('is not mounted on the landing', async () => {
    const { root } = await render(null);
    expect(root.root.findAll((n) => n.props.id === 'export-start')).toHaveLength(0);
    expect(root.root.findAll((n) => n.props.id === 'import-file')).toHaveLength(0);
    root.unmount();
  });

  it('is linked from the backup pane', async () => {
    const { root } = await render('backup-settings');
    const links = root.root.findAll(
      (n) =>
        n.type === 'a' &&
        n.props.href === '#/settings/import-export' &&
        ancestors(n).some((a) => a.props.id === 'settings-pane')
    );
    expect(links.length).toBeGreaterThan(0);
    root.unmount();
  });
});
