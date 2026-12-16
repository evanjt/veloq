/**
 * Scenario: the athlete edits a threshold figure in the browser's table, which
 * shows each value with where the phone got it.
 *
 * Expected behaviour: a changed positive number is the write that sets the
 * figure from today; a blank cell clears only a figure the athlete set, on the
 * day it holds from; a value the engine would refuse, or the value already
 * shown, is no write; undo restores the athlete's earlier figure when it held
 * from the day written, and otherwise clears that day. A sport's zone edges are
 * written as one list, a blank cell clears only edges the athlete set, and a
 * list the engine would refuse is no write.
 */

import {
  THRESHOLD_FIELDS,
  thresholdUndo,
  thresholdText,
  thresholdWrite,
  zonesText,
  zonesUndo,
  zonesWrite,
  type Figure,
} from '../../../web/connect/thresholdSettings';
import { SOURCE_KEYS } from '../../../web/connect/figureSources';

const TODAY = '2026-03-14';
const FILE_FTP: Figure = { field: 'ftp', value: 240, source: 'file', effectiveFrom: null };
const OWN_FTP: Figure = {
  field: 'ftp',
  value: 262,
  source: 'athlete',
  effectiveFrom: '2026-01-01',
};
const RUN_PACE: Figure = {
  field: 'thresholdPace',
  value: 1000 / 285,
  source: 'athlete',
  effectiveFrom: '2026-01-01',
};
const NO_FTP: Figure = { field: 'ftp', value: null, source: null, effectiveFrom: null };

describe('thresholdWrite', () => {
  it('sets a changed positive number for the sport and field from today', () => {
    expect(thresholdWrite(FILE_FTP, 'Ride', '255', TODAY)).toEqual({
      ok: true,
      method: 'settings.setThreshold',
      params: { sport: 'Ride', field: 'ftp', value: 255, effectiveFrom: TODAY },
    });
    expect(thresholdWrite(OWN_FTP, 'Ride', '270', TODAY)).toEqual({
      ok: true,
      method: 'settings.setThreshold',
      params: { sport: 'Ride', field: 'ftp', value: 270, effectiveFrom: TODAY },
    });
  });

  it('sets a figure no source gives yet', () => {
    expect(thresholdWrite(NO_FTP, 'Run', ' 301.5 ', TODAY)).toEqual({
      ok: true,
      method: 'settings.setThreshold',
      params: { sport: 'Run', field: 'ftp', value: 301.5, effectiveFrom: TODAY },
    });
  });

  it('clears a figure the athlete set, on the day it holds from, when the cell is blank', () => {
    expect(thresholdWrite(OWN_FTP, 'Ride', '  ', TODAY)).toEqual({
      ok: true,
      method: 'settings.setThreshold',
      params: { sport: 'Ride', field: 'ftp', value: null, effectiveFrom: '2026-01-01' },
    });
  });

  it('writes nothing for a blank cell over a figure the athlete did not set', () => {
    expect(thresholdWrite(FILE_FTP, 'Ride', '', TODAY)).toEqual({ ok: false, error: null });
    expect(thresholdWrite(NO_FTP, 'Ride', '', TODAY)).toEqual({ ok: false, error: null });
  });

  it('writes nothing for the value already shown', () => {
    expect(thresholdWrite(FILE_FTP, 'Ride', '240', TODAY)).toEqual({ ok: false, error: null });
    expect(thresholdWrite(OWN_FTP, 'Ride', '262.0', TODAY)).toEqual({ ok: false, error: null });
  });

  it.each(['0', '-5', 'abc', 'Infinity', '12 W'])('refuses %p with the page words', (raw) => {
    expect(thresholdWrite(FILE_FTP, 'Ride', raw, TODAY)).toEqual({
      ok: false,
      error: 'connectPage.settings.thresholds.invalid',
    });
  });
});

describe('thresholdWrite for a chosen day and a pace', () => {
  it('sets the figure from the day given', () => {
    const write = thresholdWrite(FILE_FTP, 'Ride', '255', '2025-11-02');
    expect(write.ok && write.params.effectiveFrom).toBe('2025-11-02');
  });

  it('writes 4:30 per kilometre as metres per second', () => {
    const write = thresholdWrite(RUN_PACE, 'Run', '4:30', TODAY, 'metric');
    expect(write.ok).toBe(true);
    if (!write.ok) return;
    expect(write.params.field).toBe('thresholdPace');
    expect(write.params.value).toBeCloseTo(3.7037, 3);
  });

  it('reads a mile pace over the mile', () => {
    const write = thresholdWrite(RUN_PACE, 'Run', '7:15', TODAY, 'imperial');
    expect(write.ok && write.params.value).toBeCloseTo(1609.344 / 435, 2);
  });

  it('refuses a pace that is not minutes and seconds', () => {
    expect(thresholdWrite(RUN_PACE, 'Run', '4.5', TODAY, 'metric')).toEqual({
      ok: false,
      error: 'connectPage.settings.thresholds.invalidPace',
    });
  });

  it('writes nothing for the pace already shown', () => {
    expect(thresholdWrite(RUN_PACE, 'Run', '4:45', TODAY, 'metric')).toEqual({
      ok: false,
      error: null,
    });
  });

  it('clears a pace the athlete set on the day it holds from', () => {
    expect(thresholdWrite(RUN_PACE, 'Run', '', TODAY, 'metric')).toEqual({
      ok: true,
      method: 'settings.setThreshold',
      params: { sport: 'Run', field: 'thresholdPace', value: null, effectiveFrom: '2026-01-01' },
    });
  });
});

describe('thresholdText', () => {
  vaultIt(
    "shows a pace as minutes and seconds in the athlete's unit and a number otherwise",
    () => {
      expect(thresholdText(RUN_PACE, 'metric')).toBe('4:45');
      expect(thresholdText(RUN_PACE, 'imperial')).toBe('7:39');
      expect(thresholdText(OWN_FTP, 'metric')).toBe('262');
      expect(thresholdText(NO_FTP, 'metric')).toBe('');
    }
  );
});

describe('thresholdUndo', () => {
  it("restores the athlete's earlier figure when it held from the day written", () => {
    expect(thresholdUndo('Ride', OWN_FTP, '2026-01-01')).toEqual({
      method: 'settings.setThreshold',
      params: { sport: 'Ride', field: 'ftp', value: 262, effectiveFrom: '2026-01-01' },
    });
  });

  it("clears the day written when the athlete's figure held from another day", () => {
    expect(thresholdUndo('Ride', OWN_FTP, TODAY)).toEqual({
      method: 'settings.setThreshold',
      params: { sport: 'Ride', field: 'ftp', value: null, effectiveFrom: TODAY },
    });
  });

  it('clears the day written when the earlier figure came from the files or the account', () => {
    for (const source of ['file', 'sportSettings'] as const) {
      expect(thresholdUndo('Ride', { ...FILE_FTP, source }, TODAY)).toEqual({
        method: 'settings.setThreshold',
        params: { sport: 'Ride', field: 'ftp', value: null, effectiveFrom: TODAY },
      });
    }
    expect(thresholdUndo('Run', NO_FTP, TODAY).params.value).toBeNull();
  });
});

describe('the table words', () => {
  vaultIt('names every figure the table enters and every source the engine gives', () => {
    expect(THRESHOLD_FIELDS.map((entry) => entry.field)).toEqual([
      'ftp',
      'thresholdHr',
      'maxHr',
      'restingHr',
      'weightKg',
      'thresholdPace',
    ]);
    expect(Object.keys(SOURCE_KEYS).sort()).toEqual([
      'appleHealth',
      'athlete',
      'estimate',
      'file',
      'garmin',
      'healthConnect',
      'phone',
      'profile',
      'sportSettings',
      'wellness',
    ]);
  });
});

describe('zonesWrite', () => {
  const OWN = [50, 70, 85, 999];

  it('sets the typed edges for the sport and kind, and clears only edges the athlete set', () => {
    expect(zonesWrite('Ride', 'power', [55, 75, 999], 'sportSettings', '50 70; 85')).toEqual({
      ok: true,
      method: 'settings.setZones',
      params: { sport: 'Ride', kind: 'power', upper: [50, 70, 85] },
    });
    expect(zonesWrite('Ride', 'power', OWN, 'athlete', ' ')).toEqual({
      ok: true,
      method: 'settings.setZones',
      params: { sport: 'Ride', kind: 'power', upper: null },
    });
    expect(zonesWrite('Run', 'heartRate', [60, 70], 'default', '')).toEqual({
      ok: false,
      error: null,
    });
  });

  it("is no write for the athlete's own edges as shown, open top left out", () => {
    expect(zonesText(OWN, 'athlete')).toBe('50, 70, 85');
    expect(zonesText(OWN, 'sportSettings')).toBe('');
    expect(zonesWrite('Ride', 'power', OWN, 'athlete', '50, 70, 85')).toEqual({
      ok: false,
      error: null,
    });
  });

  it('refuses a list the engine would refuse', () => {
    for (const raw of ['90, 80', '50, 50', '0, 50', '-5', 'fast', '1 2 3 4 5 6 7 8 9 10 11']) {
      expect(zonesWrite('Ride', 'heartRate', [], 'default', raw)).toEqual({
        ok: false,
        error: 'connectPage.settings.thresholds.zones.invalid',
      });
    }
  });

  it("undoes to the athlete's own edges, or to none", () => {
    expect(zonesUndo('Ride', 'power', OWN, 'athlete').params.upper).toEqual(OWN);
    expect(zonesUndo('Ride', 'power', [55, 999], 'default').params.upper).toBeNull();
  });
});
