import { useEffect, useState } from 'react';

import { getCrashLog } from '@/shared/debug/crashLog';

import type { CrashLogState } from '../components/CrashLogSheet';

/** The on-device crash log, read once when the sheet opens, or `null` while it is being read. */
export function useCrashLog(): CrashLogState | null {
  const [state, setState] = useState<CrashLogState | null>(null);

  useEffect(() => {
    let live = true;
    getCrashLog().then(
      (entries) => {
        if (live) setState({ status: 'ready', entries });
      },
      () => {
        if (live) setState({ status: 'unreadable' });
      }
    );
    return () => {
      live = false;
    };
  }, []);

  return state;
}
