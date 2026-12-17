import { useEffect } from 'react';
import { getEngine } from '@/shared/native/engine';
import { useEngineReady } from '@/shared/native/useEngineReady';

/**
 * Call `read` when what the linked devices show has changed: a linked client
 * wrote, or a connection came up or ended.
 */
export function useLinkedDeviceChanges(read: () => void): void {
  const ready = useEngineReady();
  useEffect(() => {
    const engine = getEngine();
    if (!ready || !engine) return undefined;
    const offWrote = engine.subscribe('remoteWrote', read);
    const offConnections = engine.subscribe('remoteConnections', read);
    return () => {
      offWrote();
      offConnections();
    };
  }, [ready, read]);
}
