import { useEffect, useState } from 'react';
import { fitness, type FfiStartableEntry } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';
import { refreshPlannedWorkouts } from '@/features/home/light';
import { formatLocalDate } from '@/shared/time/localDay';

function read(): FfiStartableEntry[] {
  return fitness.startableEntries(formatLocalDate(new Date()));
}

/**
 * What Start can begin: today's sessions and races, then this week's on no day, from the one
 * engine read. The first paint reads at once, since an engine not open yet answers empty and the
 * subscriptions recover it. Opening asks the engine to refresh today, and a stored calendar, a
 * settled sync, a changed source or an edited plan re-read it.
 */
export function useStartableEntries(): FfiStartableEntry[] {
  const [entries, setEntries] = useState<FfiStartableEntry[]>(read);

  useEffect(() => {
    const engine = getEngine();
    if (!engine) return undefined;
    const reread = () => setEntries(read());
    const off = [
      engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
        if (payloadKind(payload) === 'calendar') reread();
      }),
      engine.subscribe('activities', reread),
      engine.subscribe('settings', reread),
      engine.subscribe('calendar', reread),
    ];
    const today = formatLocalDate(new Date());
    refreshPlannedWorkouts(today, today);
    return () => off.forEach((fn) => fn());
  }, []);

  return entries;
}
