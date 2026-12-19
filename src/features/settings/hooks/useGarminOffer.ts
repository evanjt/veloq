import { useCallback, useEffect, useState } from 'react';

import { useAthlete } from '@/shared/app/useAthlete';
import { useHeldBackInLastDownload } from '@/shared/native/useSyncStatus';

import { useGarminAccountShown } from '../lib/experimental';
import { afterGarminOfferDeclined, garminOffer, type GarminOffer } from '../lib/garmin/garminOffer';
import {
  isGarminConnected,
  readGarminOfferDeclinedAt,
  saveGarminOfferDeclinedAt,
} from '../lib/garmin/garminConnector';

/**
 * Whether the athlete's intervals.icu syncs Garmin activities, from the athlete
 * record, or null when the record does not say.
 */
export function useGarminSyncs(): boolean | null {
  const { data: athlete } = useAthlete();
  return athlete?.garminSyncsActivities ?? null;
}

/** Whether the athlete's intervals.icu uses Garmin, from the athlete record. */
export function useUsesGarmin(): boolean {
  return useGarminSyncs() === true;
}

/**
 * The Garmin offer for the library's Garmin surfaces, none while the Garmin account
 * is not shown to it. The feed card takes the held-back kind, the first-sync standby
 * the usesGarmin kind, and the Sources list the linkInIntervals kind.
 */
export function useGarminOffer(): {
  offer: GarminOffer | null;
  decline: () => void;
} {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [declinedAt, setDeclinedAt] = useState<number | null | undefined>(undefined);
  const heldBack = useHeldBackInLastDownload();
  const garminSyncs = useGarminSyncs();

  useEffect(() => {
    let live = true;
    void (async () => {
      const [kept, declined] = await Promise.all([
        isGarminConnected(),
        readGarminOfferDeclinedAt(),
      ]);
      if (!live) return;
      setConnected(kept);
      setDeclinedAt(declined);
    })();
    return () => {
      live = false;
    };
  }, []);

  const switchedOn = useGarminAccountShown();
  const offer =
    declinedAt === undefined || !switchedOn
      ? null
      : garminOffer({ connected, heldBack, declinedAt, garminSyncs });

  const decline = useCallback(() => {
    const next = afterGarminOfferDeclined(heldBack, declinedAt ?? null);
    setDeclinedAt(next);
    void saveGarminOfferDeclinedAt(next);
  }, [heldBack, declinedAt]);

  return { offer, decline };
}
