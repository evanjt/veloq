/**
 * What `src/shared/native` calls into the features for. Shared code takes these
 * as parameters or registered callbacks, so it imports none of them.
 */
import { pullHealthConnect, readAppleHealthIfEnabled } from '@/features/health';
import { scheduleWidgetSnapshot } from '@/features/home/lib/widgetBridge';
import { createPulledRidePoster } from '@/features/insights/lib/pulledRideNotification';
import {
  garminSourceEnabled,
  restoreGarminKey,
} from '@/features/settings/lib/garmin/garminConnector';
import { isActivityInTray, presentActivityNotification } from '@/features/settings/light';
import type { EngineSyncHooks } from '@/shared/native/useEngineSync';
import type { PulledRideNotifier } from '@/shared/native/usePulledRideNotification';
import { registerHealthPullers } from '@/shared/native/pullSources';

export const engineSyncHooks: EngineSyncHooks = {
  restoreGarminKey: () => restoreGarminKey(),
  garminSourceEnabled,
  scheduleWidgetSnapshot,
};

export const pulledRideNotifier: PulledRideNotifier = {
  createPoster: createPulledRidePoster,
  present: presentActivityNotification,
  isInTray: isActivityInTray,
};

/** Hand the platform health readers to the shared pull; called once at launch. */
export function registerFeatureHooks(): void {
  registerHealthPullers({ pullHealthConnect, readAppleHealthIfEnabled });
}
