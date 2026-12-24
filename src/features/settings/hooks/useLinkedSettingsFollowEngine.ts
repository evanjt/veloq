import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { storeInitialisers } from '@/features/settings/lib/backup/backup';
import { useEngineSubscription } from '@/shared/native/useEngineSubscription';
import { getSetting } from '@/shared/storage';
import { LINK_WRITABLE_SETTINGS } from '@/shared/storage/settingsRegistry';

/**
 * Keep the stores for the settings a linked browser can write current.
 *
 * Those stores read their row once at launch. The browser writes through the
 * engine, which announces the `settings` channel, and on each announcement this
 * re-reads each key the link can write, runs the reload the registry names for
 * the ones whose stored value moved, and refreshes the AsyncStorage copy a
 * signed-out launch reads before the engine opens.
 */
export function useLinkedSettingsFollowEngine(): void {
  const trigger = useEngineSubscription(['settings']);
  const first = useRef(trigger);
  const seen = useRef(new Map<string, string | null>());

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const current = new Map<string, string | null>();
      for (const { key } of LINK_WRITABLE_SETTINGS) current.set(key, await getSetting(key));
      if (cancelled) return;
      const before = seen.current;
      seen.current = current;
      if (trigger === first.current) return;
      const reloads = new Set<string>();
      for (const { key, reload, mirrorToAsyncStorage } of LINK_WRITABLE_SETTINGS) {
        const value = current.get(key) ?? null;
        if (before.has(key) && before.get(key) === value) continue;
        reloads.add(reload);
        if (mirrorToAsyncStorage && value !== null) await AsyncStorage.setItem(key, value);
      }
      for (const [name, reload] of storeInitialisers()) {
        if (reloads.has(name)) await reload();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [trigger]);
}
