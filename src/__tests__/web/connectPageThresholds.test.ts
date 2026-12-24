/**
 * Scenario: the browser's thresholds table shows each figure with the source
 * it is read from and the value every other source gives.
 *
 * Expected behaviour: the figure in force comes first with its source, each
 * other source's value follows in the order the phone listed them, a figure no
 * source gives has no reading, and values are written in the unit system shown.
 */

import {
  thresholdReadings,
  thresholdText,
  thresholdUnit,
  type Figure,
} from '../../../web/connect/thresholdSettings';

const RIDE_FTP: Figure = {
  field: 'ftp',
  value: 250,
  source: 'file',
  others: [{ value: 260, source: 'garmin' }],
};
const RUN_PACE: Figure = {
  field: 'thresholdPace',
  value: 1000 / 285,
  source: 'sportSettings',
  others: [],
};
const SWIM_PACE: Figure = {
  field: 'thresholdPace',
  value: 100 / 110,
  source: 'sportSettings',
  others: [],
};
const NO_FTP: Figure = { field: 'ftp', value: null, source: null, others: [] };

describe('thresholdReadings', () => {
  it('lists the figure in force and then each other source in the phone order', () => {
    expect(thresholdReadings(RIDE_FTP, 'Ride', 'metric')).toEqual([
      { text: '250', source: 'file' },
      { text: '260', source: 'garmin' },
    ]);
  });

  it('keeps a value equal to the figure in force', () => {
    const same = { ...RIDE_FTP, others: [{ value: 250, source: 'garmin' as const }] };
    expect(thresholdReadings(same, 'Ride', 'metric').map((r) => r.text)).toEqual(['250', '250']);
  });

  it('has no reading for a figure no source gives', () => {
    expect(thresholdReadings(NO_FTP, 'Ride', 'metric')).toEqual([]);
  });

  it('lists another source when the figure in force is unset', () => {
    const only = { ...NO_FTP, others: [{ value: 255, source: 'garmin' as const }] };
    expect(thresholdReadings(only, 'Ride', 'metric')).toEqual([{ text: '255', source: 'garmin' }]);
  });

  it("writes another source's pace in the unit system shown", () => {
    const pace = { ...RUN_PACE, others: [{ value: 1000 / 270, source: 'garmin' as const }] };
    expect(thresholdReadings(pace, 'Run', 'metric').map((r) => r.text)).toEqual(['4:45', '4:30']);
  });
});

describe('a body weight in pounds for an imperial athlete', () => {
  const WEIGHT: Figure = {
    field: 'weightKg',
    value: 80,
    source: 'garmin',
    others: [],
  };

  it('shows the stored kilograms as pounds', () => {
    expect(thresholdText(WEIGHT, 'profile', 'imperial')).toBe('176.4');
    expect(thresholdText(WEIGHT, 'profile', 'metric')).toBe('80');
  });
});

describe('threshold pace of a swim', () => {
  it('shows the stored speed as minutes and seconds per 100 m, and the same figure per 100 yd imperial', () => {
    const stored = { ...SWIM_PACE, value: 100 / 105 };
    expect(thresholdText(stored, 'Swim', 'metric')).toBe('1:45');
    expect(thresholdText(stored, 'Swim', 'imperial')).toBe('1:36');
  });

  it('keeps a run pace per kilometre or mile', () => {
    expect(thresholdText(RUN_PACE, 'Run', 'metric')).toBe('4:45');
    expect(thresholdText(RUN_PACE, 'Run', 'imperial')).toBe('7:39');
  });

  it('is captioned with the unit a pace is shown in', () => {
    expect(thresholdUnit('thresholdPace', 'Swim', 'metric')).toBe('/100m');
    expect(thresholdUnit('thresholdPace', 'Swim', 'imperial')).toBe('/100yd');
    expect(thresholdUnit('thresholdPace', 'Run', 'metric')).toBe('/km');
    expect(thresholdUnit('thresholdPace', 'Run', 'imperial')).toBe('/mi');
    expect(thresholdUnit('ftp', 'Ride', 'metric')).toBe('W');
  });
});
