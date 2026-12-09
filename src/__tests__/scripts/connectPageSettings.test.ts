/**
 * Scenario: the connect page's settings address (`#/settings/<screen>`) names
 * one of the phone's settings screens, or one the phone keeps to itself.
 *
 * Expected behaviour: a screen the page reads opens its form on the right, a
 * screen the phone keeps to itself says so and carries no control, and an
 * address that names nothing the phone lists is the page's "not on the
 * browser yet" state. The left list and the right pane are one table, so a
 * row in the list always opens a pane that is not the unknown one.
 */

import {
  IMPORT_EXPORT_SCREEN,
  DISPLAY_NOTE,
  ON_THE_PHONE,
  PANE_NOTE,
  SETTINGS_GROUPS,
  pane,
  paneControls,
  profileRows,
  readsScreen,
  unitSystem,
} from '../../../web/connect/settings';
import { km, kmh, setUnitSystem } from '../../../web/connect/format';

describe('settings pane', () => {
  vaultIt('opens a screen the page reads as its readable form', () => {
    expect(pane('display-settings')).toEqual({
      kind: 'readable',
      title: 'connectPage.settings.rows.display',
      note: DISPLAY_NOTE,
    });
  });

  vaultIt(
    'opens a pane that writes everything it shows with no note, and a read-only one with the note',
    () => {
      expect(pane('thresholds-settings')).toMatchObject({ kind: 'readable', note: null });
      expect(pane('detection-settings')).toMatchObject({ kind: 'readable', note: null });
      expect(pane('map-settings')).toMatchObject({ kind: 'readable', note: PANE_NOTE });
    }
  );

  vaultIt('answers a screen the phone keeps to itself with the reason and no controls', () => {
    const result = pane('sensor-settings');

    expect(result.kind).toBe('phone');
    expect(Object.keys(result).sort()).toEqual(['kind', 'title', 'why']);
    if (result.kind === 'phone') expect(result.why.length).toBeGreaterThan(0);
  });

  vaultIt('shows the hub when no screen is named and the not-yet state for an unknown one', () => {
    expect(pane(null)).toEqual({ kind: 'hub' });
    expect(pane('')).toEqual({ kind: 'hub' });
    expect(pane('no-such-screen')).toEqual({ kind: 'unknown' });
  });

  vaultIt('opens every row the left list shows as a readable pane', () => {
    for (const group of SETTINGS_GROUPS) {
      for (const row of group.rows) {
        expect(pane(row.screen).kind).toBe('readable');
      }
    }
  });

  vaultIt('gives every phone-only entry that names a screen a phone pane', () => {
    for (const entry of ON_THE_PHONE) {
      if (entry.screen) expect(pane(entry.screen).kind).toBe('phone');
    }
  });

  vaultIt('lists each screen under one place only', () => {
    const screens = [
      ...SETTINGS_GROUPS.flatMap((group) => group.rows.map((row) => row.screen)),
      ...ON_THE_PHONE.flatMap((entry) => (entry.screen ? [entry.screen] : [])),
    ];

    expect(new Set(screens).size).toBe(screens.length);
  });
});

describe('settings pane controls', () => {
  const read = (entries: Record<string, string | null>) => ({
    values: Object.entries(entries).map(([key, value]) => ({ key, value })),
    refused: [],
  });

  vaultIt('draws a readable pane from the read as controls with the value shown', () => {
    const controls = paneControls(
      'display-settings',
      read({ 'veloq-theme-preference': 'dark', 'veloq-wellness-smoothing': null })
    );

    const theme = controls.find((control) => control.key === 'veloq-theme-preference');
    expect(theme).toMatchObject({ kind: 'choice', value: 'dark' });
    expect(theme?.kind === 'choice' && theme.options.map((option) => option.value)).toEqual([
      'system',
      'light',
      'dark',
    ]);
    expect(controls.length).toBeGreaterThan(0);
    const smoothing = controls.find((control) => control.key === 'veloq-wellness-smoothing');
    expect(smoothing?.kind).toBe('text');
  });

  vaultIt('draws every display setting with its default when the phone holds none', () => {
    const controls = paneControls('display-settings', read({}));

    expect(controls.map((control) => control.key)).toEqual([
      'veloq-theme-preference',
      'veloq-language-preference',
      'veloq-unit-preference',
      'veloq-primary-sport',
      'veloq-wellness-smoothing',
    ]);
    const theme = controls.find((control) => control.key === 'veloq-theme-preference');
    expect(theme).toMatchObject({ value: 'system', isDefault: true });
    const units = controls.find((control) => control.key === 'veloq-unit-preference');
    expect(units).toMatchObject({ value: 'auto', isDefault: true });
    expect(controls.every((control) => control.scope === 'phone')).toBe(true);
  });

  vaultIt('marks a stored value as not the default', () => {
    const [theme] = paneControls('display-settings', read({ 'veloq-theme-preference': 'dark' }));

    expect(theme).toMatchObject({ value: 'dark', isDefault: false });
  });

  vaultIt('shows a setting the phone has not set as unset, not as a made-up value', () => {
    const controls = paneControls('display-settings', read({ 'veloq-primary-sport': null }));
    const sport = controls.find((control) => control.key === 'veloq-primary-sport');

    expect(sport).toMatchObject({ value: null, isDefault: true });
  });

  vaultIt('draws no stored object as a text control', () => {
    for (const screen of ['map-settings', 'summary-card-settings', 'notification-settings']) {
      expect(paneControls(screen, read({}))).toEqual([]);
    }
  });

  vaultIt('has no controls for a screen the page does not draw from settings', () => {
    expect(paneControls('linked-devices', read({}))).toEqual([]);
    expect(paneControls('sensor-settings', read({}))).toEqual([]);
    expect(paneControls('display-settings', undefined)).toEqual([]);
  });

  it('names the phone as the source of units when it chose them', () => {
    const rows = profileRows({ measurementPreference: 'meters' }, [
      { key: 'veloq-unit-preference', value: 'imperial' },
    ]);

    expect(rows.find((row) => row.key === 'units')).toMatchObject({
      value: 'imperial',
      source: 'phone',
    });
  });

  it('names intervals.icu as the source of units when the phone has no choice', () => {
    for (const phone of [[], [{ key: 'veloq-unit-preference', value: 'auto' }]]) {
      const rows = profileRows({ measurementPreference: 'feet' }, phone);
      expect(rows.find((row) => row.key === 'units')).toMatchObject({
        value: 'imperial',
        source: 'intervals',
      });
    }
    expect(profileRows({}, []).find((row) => row.key === 'units')).toMatchObject({
      value: 'metric',
      source: 'intervals',
    });
  });

  it('points weight at the thresholds table and omits rows with no value', () => {
    const rows = profileRows({ name: 'Ada', weightKg: 71.4 }, []);

    expect(rows.find((row) => row.key === 'weight')).toMatchObject({
      value: '71.4 kg',
      link: 'thresholds-settings',
    });
    expect(rows.find((row) => row.key === 'units')).toMatchObject({ link: 'display-settings' });
    expect(profileRows({}, []).some((row) => row.key === 'name' || row.key === 'weight')).toBe(
      false
    );
  });

  it('resolves the unit system from the phone preference, then the profile', () => {
    expect(unitSystem('imperial', undefined)).toBe('imperial');
    expect(unitSystem('metric', 'feet')).toBe('metric');
    expect(unitSystem('auto', 'feet')).toBe('imperial');
    expect(unitSystem(null, 'meters')).toBe('metric');
    expect(unitSystem(null, undefined)).toBe('metric');
  });

  vaultIt('reads every readable row but the import pane, which draws its own', () => {
    for (const group of SETTINGS_GROUPS) {
      for (const row of group.rows) {
        expect(readsScreen(row.screen)).toBe(row.screen !== IMPORT_EXPORT_SCREEN);
      }
    }
  });
});

describe('figures by unit system', () => {
  afterEach(() => setUnitSystem('metric'));

  it('writes distance and speed in miles when the phone says imperial', () => {
    setUnitSystem('imperial');

    expect(km(16093.44)).toBe('10.0 mi');
    expect(kmh(10)).toBe('22.4 mph');
  });

  it('writes kilometres by default and keeps null as null', () => {
    expect(km(10000)).toBe('10.0 km');
    expect(kmh(10)).toBe('36.0 km/h');
    setUnitSystem('imperial');
    expect(km(null)).toBeNull();
  });
});
