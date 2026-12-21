import { lifecycle } from '@/shared/app/lifecycleSteps';

import { cancelQueuedActivityPushes } from './activityPushJobs';
import { forgetInsightFingerprint } from './insightFingerprint';
import { clearTaskRuns } from './taskRunLog';
import { useInsightsStore } from '../store';

/** The insights feature's part of the library wipe. */
export function registerInsightsLifecycle(): void {
  const { wipe } = lifecycle;
  wipe.parallel.register('insights-task-runs', () => clearTaskRuns());
  wipe.parallel.register('insights-fingerprint', () => forgetInsightFingerprint());
  // Once the token is released, so no push for this athlete lands after it.
  wipe.afterwards.register(
    'insights-activity-pushes',
    async () => {
      await cancelQueuedActivityPushes();
    },
    10
  );
  wipe.afterwards.register('insights-store', () => useInsightsStore.getState().reset(), 80);
}
