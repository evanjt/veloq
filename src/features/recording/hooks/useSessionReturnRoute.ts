import { useEffect, useState } from 'react';
import { strength } from 'veloqrs';

import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { onStrengthWatchOutcome } from '@/features/recording/lib/strengthWatch';
import { sessionReturnRoute } from '@/features/recording/lib/sessionReturnRoute';
import type { RoutePath } from '@/shared/app/navigation';
import { useEngineOpenCount } from '@/shared/native/useEngineReady';

/**
 * Where a way back into the session under way leads, from every input the rule takes: the ride in
 * the recording store, whether the library already holds it, and the live strength workout the
 * engine holds. The engine is read again when `readKey` changes, when the engine opens and on
 * each change the watch makes, so a workout started from another screen is found. Null when
 * there is nothing to return to.
 */
export function useSessionReturnRoute(readKey?: unknown): RoutePath | null {
  const status = useRecordingStore((s) => s.status);
  const activityType = useRecordingStore((s) => s.activityType);
  const savedToLibrary = useRecordingStore((s) => s.savedToLibrary);
  const opened = useEngineOpenCount();
  const [strengthLive, setStrengthLive] = useState(false);

  useEffect(() => {
    const read = () => setStrengthLive(strength.getLiveFocusState() != null);
    const soon = setTimeout(read, 0);
    const stopWatching = onStrengthWatchOutcome(read);
    return () => {
      clearTimeout(soon);
      stopWatching();
    };
  }, [readKey, opened]);

  return sessionReturnRoute({ status, activityType, savedToLibrary, strengthLive });
}
