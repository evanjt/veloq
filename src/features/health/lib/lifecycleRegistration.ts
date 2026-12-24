import { lifecycle } from '@/shared/app/lifecycleSteps';

import { appleHealthAnchorStore } from './appleHealthAnchor';
import { removeAppleHealth } from './appleHealthSource';
import { appleWellnessStore } from './appleHealthWellnessState';
import { cancelHealthReads } from './healthReadGate';
import { forgetHealthConnectSyncState } from './healthConnectSyncState';

/** The health feature's part of removing a source and of the library wipe. */
export function registerHealthLifecycle(): void {
  const { session, wipe } = lifecycle;
  wipe.beforeEngine.register('health-reads-cancel', () => cancelHealthReads());
  session.removeAppleHealth.register('health-apple-health', () => removeAppleHealth());
  wipe.parallel.register('health-apple-anchor', () => appleHealthAnchorStore.clear());
  wipe.parallel.register('health-apple-wellness', () => appleWellnessStore.clear());
  wipe.parallel.register('health-connect-sync', () => forgetHealthConnectSyncState());
}
