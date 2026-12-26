import { useCallback, useEffect, useRef, useState } from 'react';
import { FfiGarminUpdateState, FfiSwapOutcome } from 'veloqrs';

import { usePermissionUpgrade } from '@/features/recording';
import { garminSwapUndo, garminUpdateSend, garminUpdateState } from '@/shared/native/garminSwap';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { queryClient } from '@/shared/query/QueryProvider';
import { queryKeys } from '@/shared/query/queryKeys';

import { garminSwapNotice, type GarminSwapNotice } from '../lib/garminSwapNotice';

/**
 * The update of a lift's Garmin copy on intervals.icu: whether the phone's sets
 * are owed there, the tap that sends them and the undo. Nothing is sent without
 * the tap. A refusal for lack of write permission asks for the grant, and a
 * grant sends the update once more, so one tap finishes the job.
 */
export function useGarminUpdate(activityId: string) {
  const [state, setState] = useState<FfiGarminUpdateState>(FfiGarminUpdateState.Hidden);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<GarminSwapNotice | null>(null);
  const running = useRef(false);
  const { upgradePermissions } = usePermissionUpgrade();

  const refresh = useCallback(async () => {
    try {
      return await garminUpdateState(activityId);
    } catch {
      return FfiGarminUpdateState.Hidden;
    }
  }, [activityId]);

  useEffect(() => {
    let live = true;
    refresh().then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [refresh]);

  const run = useCallback(
    async (action: 'swap' | 'undo') => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setNotice(null);
      try {
        const move = action === 'swap' ? garminUpdateSend : garminSwapUndo;
        let result = await move(activityId);
        if (result.outcome === FfiSwapOutcome.PermissionBlocked && action === 'swap') {
          const upgraded = await upgradePermissions();
          if (upgraded.granted) result = await move(activityId);
        }
        const next = garminSwapNotice(result.outcome, action);
        setNotice(next);
        setState(await refresh());
        if (next.rereads) {
          requestSyncRefresh();
          await queryClient.invalidateQueries({ queryKey: queryKeys.activities.infinite.all });
        }
      } catch {
        setNotice(garminSwapNotice(FfiSwapOutcome.Failed, action));
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [activityId, refresh, upgradePermissions]
  );

  const update = useCallback(() => {
    void run('swap');
  }, [run]);
  const undo = useCallback(() => {
    void run('undo');
  }, [run]);

  return { state, busy, notice, update, undo };
}
