import { Platform } from 'react-native';
import { FfiHealthReadRequest, engine, settings } from 'veloqrs';

import { readAppleHealthIfEnabled } from './appleHealthSource';
import { pullHealthConnect } from './healthConnectPull';
import { cancelHealthReads } from './healthReadGate';

/** Carry out one request the athlete made of the health read from the jobs page. */
function carryOut(request: FfiHealthReadRequest): void {
  if (request === FfiHealthReadRequest.Cancel) {
    void cancelHealthReads();
  } else if (Platform.OS === 'ios') {
    void readAppleHealthIfEnabled();
  } else {
    void pullHealthConnect();
  }
}

/**
 * Take the requests the engine queues for the health read. Only the app can ask the
 * platform, so Run now and Cancel on the job's row arrive here as requests.
 */
export function followHealthReadRequests(): () => void {
  return engine.subscribe('syncSettled', () => {
    try {
      settings.takeHealthReadRequests().forEach(carryOut);
    } catch {
      // empty-on-error: a request lost with the engine closed is asked for again.
    }
  });
}
