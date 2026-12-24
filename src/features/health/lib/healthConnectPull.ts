import { Platform } from 'react-native';
import { FfiSourceKind, settings } from 'veloqrs';

import { HEALTH_CONNECT_AVAILABLE } from './healthConnectAvailable';
import { healthConnectInstalled, readHealthConnect } from './healthConnectRead';
import { HealthReadCancelled } from './healthReadGate';
import {
  HealthPermissionWithdrawn,
  reportHealthReadStarted,
  stampHealthSource,
} from './healthSourceStamp';

/** True when the read left no route it could not ask for. */
let running: Promise<boolean> | null = null;
let runningAsks = false;

/** The library's connected Health Connect source row, or none. */
function healthConnectSource() {
  try {
    return (settings.getLibrarySources() ?? []).find(
      (source) => source.kind === FfiSourceKind.HealthConnect && source.enabled
    );
  } catch {
    // empty-on-error: an engine that cannot answer holds no source to read.
    return undefined;
  }
}

/**
 * The Health Connect read an app open and a pull run. It reads on Android while
 * the source is offered by the build and its row is connected, and nothing
 * otherwise. A read still running answers the next ask, so a pull during the
 * open read adds no second one, and a failed read is left for the next open or
 * pull. A read that ran stamps the source's row with a success or a reason; one
 * skipped stamps nothing, as does a phone without Health Connect, except a row
 * a restore placed that the athlete has not
 * yet allowed on this phone, which is stamped with the withdrawn permission.
 *
 * `askForRoutes` is set by a read the athlete started, which may show the
 * platform's route dialog. Asked for while a read that could not ask runs, it
 * reads again once that one ends, unless that one left no route to ask for.
 */
export function pullHealthConnect({ askForRoutes = false } = {}): Promise<void> {
  if (Platform.OS !== 'android' || !HEALTH_CONNECT_AVAILABLE) return Promise.resolve();
  const source = healthConnectSource();
  if (!source) return Promise.resolve();
  if (source.needsAccess) {
    return healthConnectInstalled().then((installed) => {
      if (installed) {
        stampHealthSource(FfiSourceKind.HealthConnect, { error: new HealthPermissionWithdrawn() });
      }
    });
  }
  if (running) {
    const current = running;
    if (!askForRoutes || runningAsks) return current.then(() => undefined);
    return current.then((settled) => (settled ? undefined : pullHealthConnect({ askForRoutes })));
  }
  runningAsks = askForRoutes;
  reportHealthReadStarted(FfiSourceKind.HealthConnect);
  const read = readHealthConnect({ askForRoutes })
    .then((withheld) => {
      if (withheld === null) return true;
      stampHealthSource(FfiSourceKind.HealthConnect);
      return withheld === false;
    })
    // empty-on-error: a failed read is stamped and left for the next open or pull
    .catch((error: unknown) => {
      if (error instanceof HealthReadCancelled) return false;
      stampHealthSource(FfiSourceKind.HealthConnect, { error });
      return false;
    })
    .finally(() => {
      if (running === read) running = null;
    });
  running = read;
  return read.then(() => undefined);
}
