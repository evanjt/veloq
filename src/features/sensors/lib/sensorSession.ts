import { useAuthStore } from '@/shared/app/AuthStore';
import { useSensorStore } from '../store';
import {
  connectKnownSensors,
  disconnectAllSensors,
  holdSensors,
  holdsSensors,
  type SensorHolder,
  requestBlePermissions,
} from './sensorManager';
import { startSimulatedSensors, stopSimulatedSensors } from './simulatedSensors';

/**
 * The sensors' side of the recording session. The session takes the hold on the paired
 * sensors, over the entry screen's when the athlete came from there, and connects any not yet
 * connected, as it starts; it disconnects them as it ends. The screen takes no part, so
 * leaving it mid-ride and returning through the pill changes nothing. Demo mode runs the
 * simulated driver instead of BLE.
 */
export const sensorSessionPort = {
  begin(): void {
    holdSensors('session');
    connectPairedSensorsWhenAllowed('session');
  },
  end(): void {
    stopSimulatedSensors();
    void disconnectAllSensors();
  },
};

/**
 * Connect the paired sensors, or start the simulated driver in demo mode. A
 * refusal is recorded as the sensors' availability, which the recording
 * screens report. Location services off below Android 12 stops a scan, not a
 * connect to a known address. A screen left while the permission was being
 * asked connects nothing.
 */
export function connectPairedSensorsWhenAllowed(holder: SensorHolder): void {
  if (useAuthStore.getState().isDemoMode) {
    startSimulatedSensors();
    return;
  }
  void (async () => {
    // A screen opened without the entry screen (a deep link on a fresh
    // process) finds the store unread, so read it before judging it empty.
    if (!useSensorStore.getState().isLoaded) {
      await useSensorStore.getState().initialise();
      if (!holdsSensors(holder)) return;
    }
    if (useSensorStore.getState().knownSensors.length === 0) return;
    const access = await requestBlePermissions();
    if (!holdsSensors(holder)) return;
    if (access === 'granted' || access === 'needsLocation') void connectKnownSensors();
  })();
}
