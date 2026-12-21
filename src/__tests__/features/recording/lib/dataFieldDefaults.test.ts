import {
  ALL_DATA_FIELDS,
  MAX_DATA_FIELDS,
  defaultDataFields,
  fieldsForMode,
} from '@/features/recording/lib/dataFields';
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
