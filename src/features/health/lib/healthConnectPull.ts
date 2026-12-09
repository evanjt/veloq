import { Platform } from 'react-native';
import { FfiSourceKind, settings } from 'veloqrs';

import { readHealthConnect } from './healthConnectRead';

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
 * the source row is connected, and nothing otherwise. A read still running
 * answers the next ask, so a pull during the open read adds no second one, and
 * a failed read is left for the next open or pull.
 */
export function pullHealthConnect(): Promise<void> {
  if (Platform.OS !== 'android' || !healthConnectEnabled()) return Promise.resolve();
  if (running) return running;
  const read = readHealthConnect()
    // empty-on-error: a failed read is left for the next open or pull
    .catch(() => undefined)
    .finally(() => {
      if (running === read) running = null;
    });
  running = read;
  return read;
}
