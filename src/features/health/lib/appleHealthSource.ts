/**
 * Apple Health as a library source. The row in the engine's sources list holds
 * the authorised state, and the read runs only while that row is enabled: when
 * the library opens and when the athlete pulls.
 *
 * The platform and the engine's store calls are ports a native build registers,
 * so nothing here holds a native import. Without a registered reader the source
 * reads nothing.
 */
import { Platform } from 'react-native';
import { FfiSourceAdd, FfiSourceKind, settings } from 'veloqrs';

import { APPLE_HEALTH_AVAILABLE } from './appleHealthAvailable';
import { appleHealthAnchorStore } from './appleHealthAnchor';
import { syncAppleWellness } from './appleHealthWellness';
import type { AppleWellnessEngine, AppleWellnessPlatform } from './appleHealthWellness';
import {
  appleWellnessEngine,
  nativeAppleWellness,
  requestAppleWellnessAccess,
} from './appleHealthWellnessNative';
import { appleWellnessStore } from './appleHealthWellnessState';
import {
  appleHealthEngine,
  nativeAppleHealth,
  requestAppleHealthAccess,
} from './appleHealthNative';
import { syncAppleHealth, type AppleNativePlatform } from './appleHealthSync';
import {
  cancelHealthReads,
  guarded,
  HealthReadCancelled,
  runHealthRead,
  type HealthReadTicket,
} from './healthReadGate';
import type { HealthConnectEngine } from './healthConnectSync';
import {
  HealthPermissionWithdrawn,
  reportHealthReadStarted,
  stampHealthSource,
} from './healthSourceStamp';
import { formatLocalDate } from '@/shared/time/localDay';

interface AppleHealthReader {
  platform: AppleNativePlatform;
  engine: HealthConnectEngine;
}

interface AppleWellnessReader {
  platform: AppleWellnessPlatform;
  engine: AppleWellnessEngine;
}

let reader: AppleHealthReader | null = nativeAppleHealth
  ? { platform: nativeAppleHealth, engine: appleHealthEngine }
  : null;
let wellnessReader: AppleWellnessReader | null = nativeAppleWellness
  ? { platform: nativeAppleWellness, engine: appleWellnessEngine }
  : null;

export function registerAppleHealthReader(next: AppleHealthReader | null): void {
  reader = next;
}

export function registerAppleWellnessReader(next: AppleWellnessReader | null): void {
  wellnessReader = next;
}

/** Connect the source once the athlete has granted the read. False when it already was. */
export function authoriseAppleHealth(): boolean {
  return !FfiSourceAdd.Unchanged.instanceOf(
    settings.addLibrarySource(FfiSourceKind.AppleHealth, null, null)
  );
}

/**
 * Add Apple Health as a source, or allow access to one already held: show the
 * sheet for the workout types, then the one for the wellness types while the
 * library has wellness on, connect the source and register the workout read when
 * the build holds one. False when the workout sheet was not answered or the source
 * was already connected.
 */
export async function connectAppleHealth(): Promise<boolean> {
  if (!(await requestAppleHealthAccess())) return false;
  // The sheet may now allow more history, so the next read starts from the whole of it.
  await appleHealthAnchorStore.clear();
  await appleWellnessStore.restart();
  // A restore carries the switch but not this phone's grant.
  if (await appleWellnessStore.isEnabled()) await requestAppleWellnessAccess();
  const added = authoriseAppleHealth();
  if (added && nativeAppleHealth)
    registerAppleHealthReader({ platform: nativeAppleHealth, engine: appleHealthEngine });
  return added;
}

/** Whether the athlete has wellness on for the source. */
export function isAppleWellnessOn(): Promise<boolean> {
  return appleWellnessStore.isEnabled();
}

function connectedSource() {
  try {
    return (settings.getLibrarySources() ?? []).find(
      (s) => s.kind === FfiSourceKind.AppleHealth && s.enabled
    );
  } catch {
    // empty-on-error: an engine that cannot answer holds no source to read.
    return undefined;
  }
}

/**
 * Turn wellness on for the source: show the sheet for the wellness types, and
 * keep the switch only when it was answered. False when it was not.
 */
export async function enableAppleWellness(): Promise<boolean> {
  if (!(await requestAppleWellnessAccess())) return false;
  return (await appleWellnessStore.setEnabled(true)) !== false;
}

/** Turn wellness off; the days already stored stay, and a later read starts at the watermark. */
export async function disableAppleWellness(): Promise<void> {
  await appleWellnessStore.setEnabled(false);
}

let firstReadEmpty = false;

/**
 * Whether the last workout read was the source's first and found no workout. iOS does not
 * say a read was refused, so an empty first read is the only sign the sheet gave nothing.
 * Waits for a read still running.
 */
export async function appleHealthFirstReadEmpty(): Promise<boolean> {
  // empty-on-error: a failed read is reported to the caller that started it, and this only waits for it to end.
  await reading?.catch(() => undefined);
  return firstReadEmpty;
}

/** A read's failure, held until the source is stamped once at the end of the whole read. */
interface ReadFailure {
  error: unknown;
}

/**
 * How the workout read ended: `failure` is null when it ran to its end. The whole is null
 * when it did not run, because it was cancelled or no reader is registered.
 */
type WorkoutEnd = { failure: ReadFailure | null } | null;

/** The workout read. */
async function readWorkouts(ticket: HealthReadTicket): Promise<WorkoutEnd> {
  if (!reader) return null;
  reportHealthReadStarted(FfiSourceKind.AppleHealth);
  const { platform, engine } = reader;
  try {
    firstReadEmpty = await syncAppleHealth(
      platform,
      guarded(engine, ticket, ['storeHealthSession', 'storeHealthSessions', 'removeHealthSession']),
      guarded(appleHealthAnchorStore, ticket, ['save', 'saveOldest'])
    );
    return { failure: null };
  } catch (error) {
    // A cancelled read leaves the source as the wipe or the removal left it.
    // empty-on-error: a cancelled read is not a failure, the wipe or removal owns the source.
    if (error instanceof HealthReadCancelled) return null;
    // The anchor holds the last good page, so open or pull tries again.
    return { failure: { error } };
  }
}

/**
 * The wellness read, run only while the athlete has wellness on for the source. Resolves its
 * failure, if it had one. A read the wipe or removal cancelled is not a failure; that path owns
 * the source.
 */
async function readWellness(ticket: HealthReadTicket): Promise<ReadFailure | null> {
  if (!wellnessReader) return null;
  try {
    if (!(await appleWellnessStore.isEnabled())) return null;
    const { platform, engine } = wellnessReader;
    await syncAppleWellness(
      platform,
      guarded(engine, ticket, ['storeHealthPlatformReadings']),
      guarded(appleWellnessStore, ticket, ['save', 'saveKinds', 'saveOldest', 'saveZones']),
      formatLocalDate(new Date())
    );
    return null;
  } catch (error) {
    // empty-on-error: a cancelled read is not a failure, the wipe or removal owns the source.
    if (error instanceof HealthReadCancelled) return null;
    // The watermark holds the last good day, so open or pull tries again.
    return { error };
  }
}

/**
 * Stamp the source once for the whole read: a success, or the reason. The workout failure keeps
 * its own reason. A read whose workouts did not run stamps nothing.
 */
function stampRead(workouts: WorkoutEnd, wellness: ReadFailure | null): void {
  if (!workouts) return;
  if (workouts.failure || wellness) {
    stampHealthSource(
      FfiSourceKind.AppleHealth,
      workouts.failure ?? undefined,
      wellness ?? undefined
    );
  } else stampHealthSource(FfiSourceKind.AppleHealth);
}

/**
 * Whether the platform reads a type the sheet never asked for, so Allow access asks again rather
 * than the read failing on the first workout that carries it. A platform that cannot say, or
 * fails to, does not hold the read back.
 */
async function newTypesNeedAccess(): Promise<boolean> {
  try {
    return (await reader?.platform.accessNeeded?.()) === true;
  } catch {
    // empty-on-error: the read itself reports what it meets.
    return false;
  }
}

let reading: Promise<boolean> | null = null;

/**
 * Run the read on iOS when the source is connected and the build offers it: the
 * workouts, then the wellness while it is on. A source a restore placed that
 * the athlete has not allowed on this phone is skipped and stamped. Resolves true when the workout
 * read ran to its end, and false when none ran or it failed; the anchor stays at
 * the last stored page, so the next read resumes. A failed read of either kind
 * never stops the other. The source is stamped once, when both have ended, with the workout
 * failure first. A read still running answers the next ask.
 */
export async function readAppleHealthIfEnabled(): Promise<boolean> {
  if (Platform.OS !== 'ios' || !APPLE_HEALTH_AVAILABLE) return false;
  const source = connectedSource();
  if (!source) return false;
  if (reading) return reading;
  const run = runHealthRead(async (ticket) => {
    // Inside the ticket, so a cancel or removal during the check still sees this read.
    const needsAccess = source.needsAccess || (await newTypesNeedAccess());
    if (ticket.cancelled) return false;
    if (needsAccess) {
      stampHealthSource(FfiSourceKind.AppleHealth, { error: new HealthPermissionWithdrawn() });
      return false;
    }
    const workouts = await readWorkouts(ticket);
    // A cancelled read leaves the wellness unread too.
    const wellness = ticket.cancelled ? null : await readWellness(ticket);
    stampRead(workouts, wellness);
    return workouts !== null && workouts.failure === null;
  }).finally(() => {
    if (reading === run) reading = null;
  });
  reading = run;
  return run;
}

/** Disconnect the source and forget the anchor, so a re-add reads the whole history. */
export async function removeAppleHealth(): Promise<void> {
  await cancelHealthReads();
  await settings.removeLibrarySource(FfiSourceKind.AppleHealth);
  await appleHealthAnchorStore.clear();
  await appleWellnessStore.clear();
}
