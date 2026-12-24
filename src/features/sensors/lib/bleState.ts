import { recordSensorLink, type SensorLinkEvent } from './sensorLinkTrace';
import type { KnownSensor } from '../types';
import type { BleManager, Device, State, Subscription } from 'react-native-ble-plx';
import type { BleAccess } from './bleAccess';

/**
 * The module-level values the connection code reassigns. They sit on one
 * object because an imported binding cannot be assigned from another module.
 */
export const bleState: {
  manager: BleManager | null;
  unavailable: boolean;
  /** The adapter as the manager last heard it, null until the manager exists. */
  adapterState: State | null;
  /** The last Android permission outcome, null until one is asked for. iOS answers through the adapter. */
  access: BleAccess | null;
  adapterWaiters: ((state: State) => void)[];
  releaseTimer: ReturnType<typeof setTimeout> | null;
  /**
   * Which scan the native manager runs now: the athlete's from the Sensors
   * screen, the search for a sensor, or none. Only `stopNativeScan` clears it, and
   * a search starts only when nothing runs, so a stop always says what it stopped.
   */
  nativeScan: 'none' | 'athlete' | 'search';
  /**
   * When the search scan last failed to run. The silence watch asks for a scan on
   * every health tick, so without a pause a scan that cannot start (location
   * services off below Android 12) is retried every tick for as long as the link
   * is silent.
   */
  seekScanFailedAt: number | null;
} = {
  manager: null,
  unavailable: false,
  adapterState: null,
  access: null,
  adapterWaiters: [],
  releaseTimer: null,
  nativeScan: 'none',
  seekScanFailedAt: null,
};

/** One characteristic monitor, counted so the trace can say what it carried. */
export interface MonitorLink {
  characteristic: string;
  registeredAt: number;
  samples: number;
}

export interface ActiveConnection {
  sensor: KnownSensor;
  device: Device;
  monitors: MonitorLink[];
  subscriptions: Subscription[];
  disconnectSub: Subscription | null;
  cancelled: boolean;
  /** `first` for the initial connect, `retry` once a reconnect drove it. */
  attempt: 'first' | 'retry';
  /** When the monitors were registered, null while they are being registered. */
  subscribedAt: number | null;
  /** When this sensor last delivered a notification, null if it never has. */
  lastSampleAt: number | null;
  healthTimer: ReturnType<typeof setInterval> | null;
}

export const activeConnections = new Map<string, ActiveConnection>();

/**
 * The pending reconnect per sensor, so a deliberate disconnect can cancel it.
 * It used to be a field on `ActiveConnection`, which is deleted before the
 * reconnect is ever scheduled, so nothing held the handle and the `clearTimeout`
 * that read it could never fire.
 */
export const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Bumped by every teardown, so a connect still in flight can see that the
 * sensor it is connecting was disconnected while it awaited. Without it the
 * landing connect recreated the entry after the ride ended, and the next
 * ride's `connectKnownSensors` returned early against it.
 */
export const connectGenerations = new Map<string, number>();

/** A screen that keeps the paired sensors connected while it is open. */
export type SensorHolder = 'entry' | 'session';

/**
 * The screens holding the paired sensors: the record entry screen from the
 * moment it opens, and the recording screen. Emptied by
 * `disconnectAllSensors`, which ends the session.
 */
export const holders = new Set<SensorHolder>();

/** Sensors the athlete disconnected for this session, which no hold connects again. */
export const droppedForSession = new Set<string>();

/** Sensors the Sensors screen connected to confirm a pairing. */
export const pairingConnections = new Set<string>();

/**
 * The connect running for each sensor, with the generation it started in. A
 * second connect to a device that is connecting makes the platform cancel the
 * first, so a request for a sensor with one in flight joins it. A teardown
 * moves the generation on, and a request after that starts its own.
 */
export const pendingConnects = new Map<string, { generation: number; done: Promise<void> }>();

/**
 * Sensors a direct connect could not find. Android's pending connect completes
 * only for a device the stack has an address type for, one bonded or seen by a
 * scan since boot, so a filtered scan runs until each is seen and the connect
 * is pended then. A scan is bounded by the session: ending the sensor's link
 * removes it from here.
 */
export const seeking = new Map<string, KnownSensor>();

/**
 * Linked sensors whose subscription has been silent, awaiting an advertisement:
 * a watch advertises only while it broadcasts, so hearing one means a broadcast
 * that is stuck rather than off.
 */
export const silentWatch = new Set<string>();

/** Of those, the ones whose advertisement has been heard since the current subscription. */
export const advertisementHeard = new Set<string>();

/** Sensors already reconnected with a fresh service table for their current silence. */
export const recoveredSilent = new Set<string>();

/**
 * Sensors a ride wants while the radio is off or refused. Retrying against
 * an adapter that is off fails every time, so they wait here for it to come
 * on rather than backing off for the whole ride.
 */
export const parkedSensors = new Map<string, KnownSensor>();

/** Write one event about this sensor's link into the trace the debug screen reads. */
export function traceLink(
  sensor: KnownSensor,
  kind: SensorLinkEvent['kind'],
  fields?: Pick<SensorLinkEvent, 'characteristic' | 'ms' | 'count' | 'detail'>
): void {
  recordSensorLink({ sensorId: sensor.id, sensorName: sensor.name, kind, ...fields });
}

/**
 * How long the last hold may be let go before the sensors are disconnected.
 * Start replaces the entry screen with the recording screen, and which of the
 * two runs its effect first is up to the navigator, so the recording screen's
 * hold has this long to land before anything is torn down.
 */
export const SENSOR_RELEASE_GRACE_MS = 2000;

/** How long after a failed search scan the next is held back. */
export const SCAN_RETRY_BACKOFF_MS = 20_000;
