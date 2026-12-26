import {
  ALL_DATA_FIELDS,
  MAX_DATA_FIELDS,
  defaultDataFields,
  fieldsForMode,
  layoutCards,
  type SuppliedMetric,
} from '@/features/recording/lib/dataFields';
import type { ActivityType, DataFieldType } from '@/types';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
}));

describe('defaultDataFields', () => {
  it('gives an indoor ride moving time, not the elapsed clock the header already shows', () => {
    expect(defaultDataFields('VirtualRide')).toEqual([
      'heartrate',
      'power',
      'cadence',
      'movingTime',
    ]);
    expect(defaultDataFields('VirtualRide')).not.toContain('timer');
  });
});

describe('defaultDataFields with the sensors the athlete has paired', () => {
  const all: SuppliedMetric[] = ['heartRate', 'power', 'cadence', 'footPod'];
  it.each([
    ['Ride', [], ['speed', 'distance', 'movingTime', 'elevationGain']],
    ['Ride', ['heartRate'], ['speed', 'distance', 'heartrate', 'movingTime']],
    ['Ride', ['heartRate', 'power'], ['speed', 'distance', 'heartrate', 'power']],
    ['Run', [], ['pace', 'distance', 'movingTime', 'elevationGain']],
    ['Run', ['heartRate'], ['pace', 'distance', 'heartrate', 'movingTime']],
    ['VirtualRide', [], ['movingTime', 'lapTime']],
    ['VirtualRide', ['heartRate'], ['heartrate', 'movingTime', 'lapTime']],
    ['VirtualRide', all, ['heartrate', 'power', 'cadence', 'movingTime']],
    ['Treadmill', ['heartRate'], ['heartrate', 'movingTime', 'lapTime']],
    [
      'Treadmill',
      ['heartRate', 'cadence', 'footPod'],
      ['heartrate', 'pace', 'cadence', 'movingTime'],
    ],
    ['Elliptical', [], ['calories', 'movingTime', 'lapTime']],
  ] as [ActivityType, SuppliedMetric[], string[]][])('%s with %j', (sport, supplied, expected) => {
    expect(defaultDataFields(sport, supplied)).toEqual(expected);
  });

  it("is today's list when nothing is said about sensors", () => {
    expect(defaultDataFields('Ride')).toEqual(['speed', 'distance', 'heartrate', 'power']);
  });

  it('never fills a gap with calories', () => {
    for (const sport of ['Ride', 'Run', 'VirtualRide', 'Treadmill'] as ActivityType[]) {
      expect(defaultDataFields(sport, [])).not.toContain('calories');
    }
  });
});

describe('a layout chosen on a ride', () => {
  it('leaves the run layout on its own default', () => {
    useRecordingPreferences.setState({ dataFields: {} });
    useRecordingPreferences.getState().setSlotField('gps', 1, 'elevation', 'Ride');
    const { dataFields } = useRecordingPreferences.getState();
    expect(fieldsForMode(dataFields, 'gps', 'Ride')[1]).toBe('elevation');
    expect(fieldsForMode(dataFields, 'gps', 'Run')[0]).toBe('pace');
  });

  it('reads a layout stored by mode, as 0.4.1 wrote it, for every family', () => {
    const stored = { gps: ['speed', 'distance', 'elevation'] as const };
    const dataFields = { gps: [...stored.gps] };
    expect(fieldsForMode(dataFields, 'gps', 'Ride', [])).toEqual(stored.gps);
    expect(fieldsForMode(dataFields, 'gps', 'Run', [])).toEqual(stored.gps);
  });

  it('keeps a stored layout whatever is paired', () => {
    const dataFields = { gps: ['heartrate', 'power'] as DataFieldType[] };
    expect(fieldsForMode(dataFields, 'gps', 'Ride', [])).toEqual(['heartrate', 'power']);
  });
});

describe('layoutCards', () => {
  it("shows today's two with nothing recorded", () => {
    expect(layoutCards([]).map((c) => c.key)).toEqual(['gps', 'indoor']);
  });
  it('shows two for one family', () => {
    expect(layoutCards(['Ride']).map((c) => c.key)).toEqual(['gps:ride', 'indoor']);
  });
  it('adds a card for a second family', () => {
    expect(layoutCards(['Run', 'Ride']).map((c) => c.key)).toEqual([
      'gps:run',
      'gps:ride',
      'indoor',
    ]);
  });
});

describe('fieldsForMode', () => {
  it('trims a stored layout past the cap', () => {
    expect(fieldsForMode({ gps: ALL_DATA_FIELDS }, 'gps', 'Ride')).toEqual(
      ALL_DATA_FIELDS.slice(0, MAX_DATA_FIELDS)
    );
  });
});

describe('the field cap', () => {
  it('edits a run tile from the run default rather than the ride one', () => {
    useRecordingPreferences.setState({ dataFields: {} });
    useRecordingPreferences.getState().setSlotField('gps', 3, 'cadence', 'Run');
    expect(useRecordingPreferences.getState().dataFields['gps:run']).toEqual([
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
