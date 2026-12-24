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
  SETTING_ROWS,
  searchRows,
  settingRowHref,
  profileRows,
} from '../../../web/connect/settings';
import { km, kmh, setUnitSystem } from '../../../web/connect/format';

describe('settings pane controls', () => {
  it('credits a name and weight to the source that gave each', () => {
    const rows = profileRows({
      name: 'Ada',
      nameSource: 'profile',
      weightKg: 71.4,
      weightSource: 'garmin',
    });

    expect(rows.find((row) => row.key === 'name')?.source).toBe(
      'connectPage.settings.thresholds.source.profile'
    );
    expect(rows.find((row) => row.key === 'weight')?.source).toBe(
      'connectPage.settings.thresholds.source.garmin'
    );
  });

  it('credits units the engine resolved from the device to the device', () => {
    const rows = profileRows({ unitSystem: 'imperial', unitSystemSource: 'device' });

    expect(rows.find((row) => row.key === 'units')).toMatchObject({
      value: 'imperial',
      source: 'connectPage.settings.source.device',
    });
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

describe('the settings rows table', () => {
  const words = (row: { id: string }) => ({ label: row.id, value: null });

  it('finds rows by label or value, and none for text that matches nothing', () => {
    expect(searchRows('units', (row) => ({ label: row.id, value: null })).map((r) => r.id)).toEqual(
      ['units']
    );
    const byValue = searchRows('dark', (row) => ({
      label: row.id,
      value: row.id === 'theme' ? 'Dark' : null,
    }));
    expect(byValue.map((row) => row.id)).toEqual(['theme']);
    expect(searchRows('zzzz', words)).toEqual([]);
    expect(searchRows('   ', words)).toHaveLength(SETTING_ROWS.length);
  });

  it('addresses a row by its section and its id', () => {
    const [first] = SETTING_ROWS;
    expect(settingRowHref(first!)).toBe(`#/settings/${first!.screen}?row=${first!.id}`);
  });
});
