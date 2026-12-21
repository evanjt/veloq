import { lifecycle } from '@/shared/app/lifecycleSteps';

import { forgetTrackFetchDismissal } from './trackFetchNotice';

/** The routes feature's part of the library wipe. */
export function registerRoutesLifecycle(): void {
  lifecycle.wipe.parallel.register('routes-track-fetch-notice', () => forgetTrackFetchDismissal());
}
