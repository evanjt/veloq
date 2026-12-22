/**
 * Scenario: the foreground watch and a background batch both hand a GPS fix to the recording.
 * Expected behaviour: one path judges it. A fix looser than the reject threshold is dropped
 * before anything reads it, a kept fix is published raw, and it becomes a recorded point only
 * while the ride is recording.
 */

import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { ingestFix } from '@/features/recording/lib/fixIngestion';
import type * as Location from 'expo-location';

function coords(accuracy: number | null): Location.LocationObjectCoords {
  return {
    latitude: 46.5,
    longitude: 6.6,
    altitude: 400,
    accuracy,
    altitudeAccuracy: 5,
    heading: 90,
    speed: 5,
  };
}

describe('ingestFix', () => {
  beforeEach(() => {
    useRecordingStore.getState().reset();
    useRecordingPreferences.setState({ accuracyRejectThreshold: 30 });
  });

  it('records a kept fix while recording', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1000);
    useRecordingStore.setState({ status: 'recording', startTime: 1 });
    expect(ingestFix(coords(8), 1000)).toBe(true);
    expect(useRecordingStore.getState().streams.time).toHaveLength(1);
  });

  it('drops a fix looser than the threshold before it is published', () => {
    useRecordingStore.setState({ status: 'recording', startTime: 1 });
    expect(ingestFix(coords(31), 1000)).toBe(false);
    expect(useRecordingStore.getState().streams.time).toHaveLength(0);
    expect(useRecordingStore.getState().rawSpeed).toBeNull();
  });

  it('keeps a fix at the threshold and a fix with no accuracy', () => {
    useRecordingStore.setState({ status: 'recording', startTime: 1 });
    expect(ingestFix(coords(30), 1000)).toBe(true);
    expect(ingestFix(coords(null), 2000)).toBe(true);
  });

  it('publishes a kept fix raw without recording it while paused', () => {
    useRecordingStore.setState({ status: 'paused', startTime: 1 });
    expect(ingestFix(coords(8), 1000)).toBe(true);
    expect(useRecordingStore.getState().streams.time).toHaveLength(0);
    expect(useRecordingStore.getState().rawSpeed?.value).toBe(5);
  });
});
