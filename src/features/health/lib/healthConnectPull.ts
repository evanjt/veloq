import { Platform } from 'react-native';
import { FfiSourceKind, settings } from 'veloqrs';

import { HEALTH_CONNECT_AVAILABLE } from './healthConnectAvailable';
import { readHealthConnect } from './healthConnectRead';
import { stampHealthSource } from './healthSourceStamp';

let running: Promise<void> | null = null;

/** Whether the library holds a connected Health Connect source row. */
function healthConnectEnabled(): boolean {
  try {
    return (settings.getLibrarySources() ?? []).some(
      (source) => source.kind === FfiSourceKind.HealthConnect && source.enabled
    );
  } catch {
    // empty-on-error: an engine that cannot answer holds no source to read.
    return false;
  }
}

/**
 * The Health Connect read an app open and a pull run. It reads on Android while
 * the source is offered by the build and its row is connected, and nothing
 * otherwise. A read still running answers the next ask, so a pull during the
 * open read adds no second one, and a failed read is left for the next open or
 * pull. A read that ran stamps the source's row with a success or a reason; one
 * skipped stamps nothing.
 */
export function pullHealthConnect(): Promise<void> {
  if (Platform.OS !== 'android' || !HEALTH_CONNECT_AVAILABLE || !healthConnectEnabled()) {
    return Promise.resolve();
  }
  if (running) return running;
  const read = readHealthConnect()
    .then(() => stampHealthSource(FfiSourceKind.HealthConnect))
    // empty-on-error: a failed read is stamped and left for the next open or pull
    .catch((error: unknown) => stampHealthSource(FfiSourceKind.HealthConnect, { error }))
    .finally(() => {
      if (running === read) running = null;
    });
  running = read;
  return read;
}
