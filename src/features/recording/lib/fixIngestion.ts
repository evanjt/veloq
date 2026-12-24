import type * as Location from 'expo-location';

import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { fixAltitude, getAccuracyRejectThreshold } from './gpsConfig';
import { gpsFixKept } from './gpsQuality';
import { autoPauseDetector, evaluateAutoPause } from './manualPause';

/**
 * The one path a GPS fix takes into the recording, whether it came from the foreground watch
 * or from a background batch. A fix the verdict discards goes no further. A kept fix is
 * published raw, so auto-pause has a speed signal while the ride is paused, and is recorded
 * as a point only while the ride is recording.
 *
 * `drivesAutoPause` is for a caller with no store subscription reading the raw fix: it asks
 * auto-pause to judge the fix before the point is recorded, as a fix may itself pause or
 * resume the ride.
 *
 * `batch` is a fix from a background batch, which arrives late: the batch's clock is read once by
 * its caller, so the fix is placed by the standing offset and not read again.
 *
 * Returns whether the fix was kept.
 */
export function ingestFix(
  coords: Location.LocationObjectCoords,
  timestamp: number,
  { drivesAutoPause = false, batch = false }: { drivesAutoPause?: boolean; batch?: boolean } = {}
): boolean {
  if (!gpsFixKept(coords.accuracy, getAccuracyRejectThreshold())) return false;

  const point = {
    latitude: coords.latitude,
    longitude: coords.longitude,
    altitude: fixAltitude(coords),
    accuracy: coords.accuracy,
    speed: coords.speed,
    heading: coords.heading,
    timestamp,
  };
  const store = useRecordingStore.getState();
  // The fix is placed on the phone's clock once, here, so the point, the raw speed, the pause
  // stamps and the plan share one clock.
  const offsetBefore = store.fixClock.offset;
  const { at, accept } = store.placeFix(timestamp, { batch });
  if (useRecordingStore.getState().fixClock.offset !== offsetBefore) {
    autoPauseDetector()?.restartStop();
  }
  store.setRawLocationFix(point, at);
  if (drivesAutoPause) evaluateAutoPause();
  // Read again: this fix may itself have resumed the ride.
  if (accept && useRecordingStore.getState().status === 'recording') {
    store.addGpsPoint(point, { batch, clockRead: true });
  }
  return true;
}
