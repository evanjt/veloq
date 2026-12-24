/**
 * The ride packs beside a restored record, for every screen that restores one or follows a
 * restore: the offer a restore makes, or one a carrier could not answer earlier, and the card
 * that asks. The offer and its run are held once, so every screen shows the same one.
 */
import React, { useEffect } from 'react';

import { Card } from '@/shared/ui';

import { PackRestoreCard } from '../components/PackRestoreCard';
import {
  acceptShownPackOffer,
  declineShownPackOffer,
  isHeldPackOffer,
  letHeldPacksGo,
} from '../lib/backup/offerBesideRecord';
import { resumeOwedPacksOnDevice } from '../lib/backup/owedPackResume';
import { useWhatsNewStore } from '../stores/WhatsNewStore';

export function useRestoredPacks() {
  const run = useWhatsNewStore((s) => s.packOffer);
  const onPackOffer = useWhatsNewStore((s) => s.showPackOffer);

  useEffect(() => {
    // An offer or run a carrier could not answer earlier, picked up now that it may.
    resumeOwedPacksOnDevice().catch(() => {});
  }, []);

  const packCard = run ? (
    <PackRestoreCard
      pending={run.offer.pending}
      running={run.running}
      progress={run.progress}
      summary={run.summary}
      onAccept={acceptShownPackOffer}
      onDismiss={declineShownPackOffer}
      held={isHeldPackOffer()}
      onLetGo={letHeldPacksGo}
    />
  ) : null;

  return { packCard, onPackOffer };
}

/** The offer as a card of its own. Draws nothing while there is none. */
export function RestoredPacksCard() {
  const { packCard } = useRestoredPacks();
  return packCard ? <Card variant="flat">{packCard}</Card> : null;
}
