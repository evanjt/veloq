import {
  ALL_DATA_FIELDS,
  MAX_DATA_FIELDS,
  chosenLayouts,
  defaultDataFields,
  fieldsForMode,
  groupDataFields,
  latestSportInMode,
} from '@/features/recording/lib/dataFields';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
}));

describe('defaultDataFields', () => {
  vaultIt.each(['Run', 'TrailRun', 'Walk', 'Hike'] as const)(
    'gives %s pace and no power',
    (sport) => {
      const fields = defaultDataFields(sport);
      expect(fields).toContain('pace');
      expect(fields).not.toContain('speed');
      expect(fields).not.toContain('power');
      expect(fields).toEqual(['pace', 'distance', 'heartrate', 'movingTime']);
    }
  );

  it('gives an indoor ride moving time, not the elapsed clock the header already shows', () => {
    expect(defaultDataFields('VirtualRide')).toEqual([
      'heartrate',
      'power',
      'cadence',
      'movingTime',
    ]);
    expect(defaultDataFields('VirtualRide')).not.toContain('timer');
  });

  vaultIt('keeps speed and power for a ride', () => {
    expect(defaultDataFields('Ride')).toEqual(['speed', 'distance', 'heartrate', 'power']);
  });

  vaultIt('drops power for an outdoor sport that does not measure it', () => {
    const fields = defaultDataFields('NordicSki');
    expect(fields).toContain('speed');
    expect(fields).not.toContain('power');
  });

  vaultIt('gives an indoor run pace in place of power', () => {
    const fields = defaultDataFields('Treadmill');
    expect(fields).toContain('pace');
    expect(fields).not.toContain('power');
    expect(defaultDataFields('VirtualRide')).toContain('power');
  });

  vaultIt('never exceeds the cap', () => {
    for (const sport of ['Ride', 'Run', 'Swim', 'Yoga', 'VirtualRow'] as const) {
      expect(defaultDataFields(sport).length).toBeLessThanOrEqual(MAX_DATA_FIELDS);
    }
  });
});

describe('fieldsForMode', () => {
  vaultIt('falls back to the sport default when nothing is stored', () => {
    expect(fieldsForMode({}, 'gps', 'Run')).toEqual(defaultDataFields('Run'));
  });

  vaultIt('prefers the stored layout over the sport default', () => {
    expect(fieldsForMode({ gps: ['speed'] }, 'gps', 'Run')).toEqual(['speed']);
  });

  it('trims a stored layout past the cap', () => {
    expect(fieldsForMode({ gps: ALL_DATA_FIELDS }, 'gps', 'Ride')).toEqual(
      ALL_DATA_FIELDS.slice(0, MAX_DATA_FIELDS)
    );
  });
});

describe('latestSportInMode', () => {
  vaultIt('gives the mode its most recent sport, skipping other modes', () => {
    expect(latestSportInMode('gps', ['Yoga', 'Run', 'Ride'])).toBe('Run');
  });

  vaultIt('gives null when the athlete has never recorded that mode', () => {
    expect(latestSportInMode('indoor', ['Run', 'Ride'])).toBeNull();
    expect(latestSportInMode('gps', [])).toBeNull();
  });
});

describe('the field picker groups', () => {
  vaultIt('places every field in exactly one group', () => {
    const placed = groupDataFields(ALL_DATA_FIELDS).flatMap((group) => group.fields);
    expect([...placed].sort()).toEqual([...ALL_DATA_FIELDS].sort());
  });

  vaultIt('leaves no empty group behind when a field is excluded', () => {
    const groups = groupDataFields(['power']);
    expect(groups).toEqual([{ key: 'power', fields: ['power'] }]);
    expect(groups.every((group) => group.fields.length > 0)).toBe(true);
  });

  vaultIt('keeps the order of the fields it is given within a group', () => {
    expect(groupDataFields(['elevationGain', 'distance'])).toEqual([
      { key: 'distanceAndClimbing', fields: ['elevationGain', 'distance'] },
    ]);
  });
});

describe('the field cap', () => {
  vaultIt('is even, so the half-width tiles fill whole rows', () => {
    expect(MAX_DATA_FIELDS % 2).toBe(0);
    expect(MAX_DATA_FIELDS).toBeLessThan(ALL_DATA_FIELDS.length);
  });

  vaultIt('stores at most the cap when every field is set', () => {
    useRecordingPreferences.getState().setDataFields('gps', [...ALL_DATA_FIELDS]);
    expect(useRecordingPreferences.getState().dataFields.gps).toEqual(
      ALL_DATA_FIELDS.slice(0, MAX_DATA_FIELDS)
    );
  });

  it('edits a run tile from the run default rather than the ride one', () => {
    useRecordingPreferences.setState({ dataFields: {} });
    useRecordingPreferences.getState().setSlotField('gps', 3, 'cadence', 'Run');
    expect(useRecordingPreferences.getState().dataFields.gps).toEqual([
      'pace',
      'distance',
      'heartrate',
      'cadence',
    ]);
  });
});

describe('a layout stored before defaults followed the sport', () => {
  it('gives way to the sport default when it matches the old default', async () => {
    const { getSetting } = jest.requireMock('@/shared/storage');
    getSetting.mockResolvedValueOnce(
      JSON.stringify({
        dataFields: {
          gps: ['speed', 'distance', 'heartrate', 'power'],
          indoor: ['heartrate', 'calories'],
        },
      })
    );
    await useRecordingPreferences.getState().initialise();
    const { dataFields } = useRecordingPreferences.getState();
    expect(fieldsForMode(dataFields, 'gps', 'Run')).toEqual(defaultDataFields('Run'));
    expect(dataFields.indoor).toEqual(['heartrate', 'calories']);
  });
});

describe('the elapsed timer tile', () => {
  vaultIt('is not offered by the field picker', () => {
    expect(ALL_DATA_FIELDS).not.toContain('timer');
  });

  vaultIt('is in no sport default, and the manual default shows moving time', () => {
    for (const sport of ['Ride', 'Run', 'Swim', 'Yoga', 'VirtualRide', 'Workout'] as const) {
      expect(defaultDataFields(sport)).not.toContain('timer');
    }
    expect(defaultDataFields('Workout')).toEqual(['movingTime', 'distance']);
  });

  vaultIt('reads back as moving time from a stored layout', () => {
    expect(
      chosenLayouts({ gps: ['speed', 'timer', 'heartrate'], manual: ['distance', 'timer'] })
    ).toEqual({ gps: ['speed', 'movingTime', 'heartrate'], manual: ['distance', 'movingTime'] });
  });

  vaultIt('drops a stored timer when moving time is already a tile', () => {
    expect(chosenLayouts({ gps: ['movingTime', 'speed', 'timer'] })).toEqual({
      gps: ['movingTime', 'speed'],
    });
  });

  vaultIt('still gives way to the sport default for a never-chosen legacy layout', () => {
    expect(chosenLayouts({ manual: ['timer', 'distance'] })).toEqual({});
  });
});
