import { lifecycle } from '@/shared/app/lifecycleSteps';

import { appleHealthAnchorStore } from './appleHealthAnchor';
import { removeAppleHealth } from './appleHealthSource';
import { appleWellnessStore } from './appleHealthWellnessState';
import { removeHealthConnect } from './healthConnectRead';
import { forgetHealthConnectSyncState } from './healthConnectSyncState';
import { cancelHealthReads } from './healthReadGate';
import { followHealthReadRequests } from './healthReadRequests';

/** The health feature's part of removing a source and of the library wipe. */
export function registerHealthLifecycle(): void {
  const { session, wipe } = lifecycle;
  followHealthReadRequests();
  wipe.beforeEngine.register('health-reads-cancel', () => cancelHealthReads());
  session.removeAppleHealth.register('health-apple-health', () => removeAppleHealth());
  session.removeHealthConnect.register('health-connect', () => removeHealthConnect());
  wipe.parallel.register('health-apple-anchor', () => appleHealthAnchorStore.clear());
  wipe.parallel.register('health-apple-wellness', () => appleWellnessStore.clear());
  wipe.parallel.register('health-connect-sync', () => forgetHealthConnectSyncState());
}
