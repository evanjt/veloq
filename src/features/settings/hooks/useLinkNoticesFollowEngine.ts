import { useEffect } from 'react';
import { remote } from 'veloqrs';

import { isEngineReady } from '@/shared/native/engine';
import { useEngineSubscription } from '@/shared/native/useEngineSubscription';
import { keepLinkNotices } from '../lib/notifications/notificationService';

/**
 * Take the notices of computers no longer linked out of the schedule, wherever
 * the athlete is in the app.
 *
 * A computer that unlinks itself is announced on `remoteConnections` and is
 * gone from the link record by then. Without this, only the two Linked devices
 * screens and a link wake reconciled, so a computer unlinked while the phone
 * showed another screen was still announced as linked a day later. This runs
 * once when the engine opens and again on each announcement.
 */
export function useLinkNoticesFollowEngine(): void {
  const trigger = useEngineSubscription(['remoteConnections']);

  useEffect(() => {
    if (!isEngineReady()) return;
    try {
      const { browsers } = remote.linkedDevicesScreen(0, 0);
      void keepLinkNotices(browsers.map(({ device }) => device.id));
    } catch {
      // An engine that cannot answer leaves the schedule as it was.
    }
  }, [trigger]);
}
