import { Platform } from 'react-native';
import { debug } from '@/shared/debug/debug';
import { useSensorStore } from '../store';
import { SCANNED_SERVICES } from './bleAccess';
import {
  SCAN_RETRY_BACKOFF_MS,
  activeConnections,
  advertisementHeard,
  bleState,
  recoveredSilent,
  seeking,
  silentWatch,
  traceLink,
  type ActiveConnection,
  type MonitorLink,
} from './bleState';
import {
  SENSOR_NO_DATA_MS,
  sensorConnectionHealth,
  stuckBroadcastAction,
} from './connectionHealth';
import type { KnownSensor } from '../types';

const log = debug.create('Sensors');

/** How often a live connection is re-checked against the no-data watchdog. */
export const HEALTH_TICK_MS = 2000;

/**
 * What the watchdog asks of the connection code, which depends on this module
 * for its timers and scans. `sensorManager` supplies them once, at load.
 */
interface WatchdogActions {
  noteBleError: (error: unknown) => boolean;
  /** Retry after the timed backoff, for a sensor no scan can find. */
  reconnectLater: (sensor: KnownSensor) => void;
  /** Pend a platform connect for a sensor a scan has just heard. */
  pendConnect: (sensor: KnownSensor) => void;
  /** End the link but keep the sensor's store entry. */
  dropLink: (id: string) => void;
  /** Connect again at once with a fresh service table. */
  connectFresh: (sensor: KnownSensor) => Promise<void>;
}

let actions: WatchdogActions = {
  noteBleError: () => false,
  reconnectLater: () => {},
  pendConnect: () => {},
  dropLink: () => {},
  connectFresh: () => Promise.resolve(),
};

export function configureWatchdog(provided: WatchdogActions): void {
  actions = provided;
}

/** Forget a failed search scan, so the next one runs without waiting out the pause. */
export function resetSeekBackoff(): void {
  bleState.seekScanFailedAt = null;
}

/**
 * Write the sensor's derived status into the store. Called when a sample
 * lands and on every watchdog tick, so the row follows the link rather than
 * the GATT handshake.
 */
export function publishHealth(sensor: KnownSensor, active: ActiveConnection): void {
  const now = Date.now();
  const status = sensorConnectionHealth({
    attempt: active.attempt,
    subscribedAt: active.subscribedAt,
    lastSampleAt: active.lastSampleAt,
    now,
  });
  const existing = useSensorStore.getState().connections[sensor.id];
  if (existing?.status === status) return;
  if (status === 'noData') {
    const since = active.lastSampleAt ?? active.subscribedAt ?? now;
    log.warn(`Sensor sent nothing for ${now - since} ms: ${sensor.name}`);
    traceLink(sensor, 'watchdogFired', { ms: now - since });
  }
  const { stuck, ...rest } = existing ?? {};
  useSensorStore.getState().setConnection(sensor.id, {
    ...rest,
    status,
    name: sensor.name,
    kinds: sensor.kinds,
    ...(status === 'noData' && stuck ? { stuck } : {}),
  });
}

/**
 * A notification arrived, whatever it carried. The link is what is being
 * timed here, so an unparseable frame counts: it still proves data flows.
 */
export function noteSample(sensor: KnownSensor, active: ActiveConnection, link: MonitorLink): void {
  const now = Date.now();
  active.lastSampleAt = now;
  link.samples++;
  recoveredSilent.delete(sensor.id);
  if (link.samples === 1) {
    traceLink(sensor, 'firstSample', {
      characteristic: link.characteristic,
      ms: now - link.registeredAt,
    });
  }
  publishHealth(sensor, active);
}

export function seekSensor(sensor: KnownSensor): void {
  if (!useSensorStore.getState().connections[sensor.id]) return;
  useSensorStore.getState().setConnectionStatus(sensor.id, 'reconnecting');
  traceLink(sensor, 'seeking');
  seeking.set(sensor.id, sensor);
  startSeekScan();
}

/**
 * The one place the native scan is stopped, so the record of which scan runs
 * never outlives the scan it names.
 */
export function stopNativeScan(): void {
  bleState.nativeScan = 'none';
  bleState.manager?.stopDeviceScan();
}

/**
 * Search for a sensor that is being looked for. Nothing starts over a scan that
 * is running: the athlete's own scan serves the search through `noteSeen`, and
 * when it ends `stopScan` comes back here.
 */
export function startSeekScan(): void {
  const ble = bleState.manager;
  if (!ble || (seeking.size === 0 && silentWatch.size === 0) || bleState.nativeScan !== 'none')
    return;
  if (
    bleState.seekScanFailedAt !== null &&
    Date.now() - bleState.seekScanFailedAt < SCAN_RETRY_BACKOFF_MS
  )
    return;
  bleState.nativeScan = 'search';
  ble.startDeviceScan(SCANNED_SERVICES, { allowDuplicates: false }, (error, device) => {
    if (error) {
      log.warn('Sensor search scan error:', error.message);
      actions.noteBleError(error);
      bleState.seekScanFailedAt = Date.now();
      stopNativeScan();
      // Without a scan the timed retry is what is left.
      silentWatch.clear();
      const lost = [...seeking.values()];
      seeking.clear();
      for (const sensor of lost) actions.reconnectLater(sensor);
      return;
    }
    bleState.seekScanFailedAt = null;
    if (device) noteSeen(device.id);
  });
}

/** A sensor was advertised: pend the connect of one being looked for. */
export function noteSeen(id: string): void {
  if (silentWatch.delete(id)) {
    advertisementHeard.add(id);
    stopSeekScanIfIdle();
  }
  const sensor = seeking.get(id);
  if (!sensor) return;
  seeking.delete(id);
  stopSeekScanIfIdle();
  if (!useSensorStore.getState().connections[id]) return;
  traceLink(sensor, 'reconnectPending', { detail: Platform.OS });
  actions.pendConnect(sensor);
}

export function stopSeekScanIfIdle(): void {
  if (seeking.size > 0 || silentWatch.size > 0 || bleState.nativeScan !== 'search') return;
  stopNativeScan();
}

/**
 * Publishes the link's health and reads its signal. A link that has carried
 * nothing reads as no data and stays subscribed: tearing it down writes the
 * CCCD off and on over a link another client may share, and a peripheral that
 * starts notifying late is heard by the subscription already in place. The
 * athlete's way to a fresh subscription is `reconnectSensor`.
 */
export function watchdogTick(sensor: KnownSensor): void {
  const active = activeConnections.get(sensor.id);
  if (!active || active.cancelled) return;
  publishHealth(sensor, active);
  readSignal(sensor.id, active);
  judgeSilence(sensor, active);
}

/**
 * A subscription that has sent nothing is watched for the sensor's
 * advertisement. Heard, the broadcast is stuck: the link is made again once with
 * a fresh service table, and if that is silent too the row says so.
 */
function judgeSilence(sensor: KnownSensor, active: ActiveConnection): void {
  const now = Date.now();
  const since = active.lastSampleAt ?? active.subscribedAt ?? now;
  const silentMs = now - since;
  if (silentMs < SENSOR_NO_DATA_MS) return;
  const action = stuckBroadcastAction({
    advertisementSeen: advertisementHeard.has(sensor.id),
    samplesSinceSubscribe: active.monitors.reduce((total, link) => total + link.samples, 0),
    silentMs,
    recoveryTried: recoveredSilent.has(sensor.id),
  });
  if (action === 'wait') {
    if (!advertisementHeard.has(sensor.id)) {
      silentWatch.add(sensor.id);
      startSeekScan();
    }
    return;
  }
  if (action === 'tell') {
    const existing = useSensorStore.getState().connections[sensor.id];
    if (existing && !existing.stuck) {
      traceLink(sensor, 'stuckBroadcast');
      useSensorStore.getState().setConnection(sensor.id, { ...existing, stuck: true });
    }
    return;
  }
  traceLink(sensor, 'stuckRecovery');
  recoveredSilent.add(sensor.id);
  void recoverSilentLink(sensor);
}

async function recoverSilentLink(sensor: KnownSensor): Promise<void> {
  actions.dropLink(sensor.id);
  try {
    await bleState.manager?.cancelDeviceConnection(sensor.id);
  } catch {
    // Already gone, which is the outcome wanted.
  }
  if (!useSensorStore.getState().connections[sensor.id]) return;
  await actions.connectFresh(sensor);
}

/**
 * The received signal strength of an open link, for the row that shows it. A
 * failed read leaves the last reading, since the watchdog is what judges the
 * link.
 */
function readSignal(id: string, active: ActiveConnection): void {
  void Promise.resolve()
    .then(() => active.device.readRSSI())
    .then((device) => {
      if (active.cancelled || device.rssi == null) return;
      useSensorStore.getState().setSignal(id, device.rssi);
    })
    .catch(() => {
      // No reading this tick.
    });
}
