import { useCallback, useEffect, useState } from 'react';

import { useAthlete } from '@/shared/app/useAthlete';
import { useHeldBackInLastDownload } from '@/shared/native/useSyncStatus';

import { useSurfaceShown } from '../lib/experimental';
import { afterGarminOfferDeclined, garminOffer, type GarminOffer } from '../lib/garmin/garminOffer';
import {
  isGarminConnected,
  readGarminOfferDeclinedAt,
  saveGarminOfferDeclinedAt,
} from '../lib/garmin/garminConnector';

/** Whether the athlete's intervals.icu uses Garmin, from the athlete record. */
export function useUsesGarmin(): boolean {
  const { data: athlete } = useAthlete();
  return athlete?.garminSyncsActivities === true;
}

/** The feed offer to connect Garmin, none while its experimental switch is off. */
export function useGarminOffer(): {
  offer: GarminOffer | null;
  decline: () => void;
} {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [declinedAt, setDeclinedAt] = useState<number | null | undefined>(undefined);
  const heldBack = useHeldBackInLastDownload();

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

  const switchedOn = useSurfaceShown()({ experimental: 'garminUpdate' });
  const offer =
    declinedAt === undefined || !switchedOn
      ? null
      : garminOffer({ connected, heldBack, declinedAt });

  const decline = useCallback(() => {
    const next = afterGarminOfferDeclined(heldBack, declinedAt ?? null);
    setDeclinedAt(next);
    void saveGarminOfferDeclinedAt(next);
  }, [heldBack, declinedAt]);

  return { offer, decline };
}
