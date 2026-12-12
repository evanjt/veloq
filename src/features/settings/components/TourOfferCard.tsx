/**
 * The feed card that offers the tour, which never opens on its own.
 *
 * It offers the whole tour until the tour is taken or declined twice, less the
 * notification slide inside the quiet period, and afterwards, once, the setup
 * slides a tour closed without answering. What it
 * offers is `tourOffer`'s to say, and whether it shows is the feed's choice of the session's one ask.
 */
import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';

import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';

import { useTourOffer } from '../hooks/useFeedAsk';
import type { TourOffer } from '../lib/tour/tourOffer';
import { useWhatsNewStore } from '../stores/WhatsNewStore';

export function TourOfferCard() {
  const takeTourOffer = useWhatsNewStore((s) => s.takeTourOffer);
  const declineTourOffer = useWhatsNewStore((s) => s.declineTourOffer);
  const offer = useTourOffer();
  const currentVersion = Constants.expoConfig?.version ?? '';
  const only = offer?.kind === 'leftover' ? offer.slides : undefined;
  const held = offer?.kind === 'tour' ? offer.held : undefined;

  const open = useCallback(() => takeTourOffer(only, held), [takeTourOffer, only, held]);
  const dismiss = useCallback(
    () => declineTourOffer(currentVersion),
    [declineTourOffer, currentVersion]
  );

  if (!offer) return null;
  return <TourOfferCardView offer={offer} open={open} dismiss={dismiss} />;
}

interface ViewProps {
  offer: TourOffer;
  open: () => void;
  dismiss: () => void;
}

export function TourOfferCardView({ offer, open, dismiss }: ViewProps) {
  const { t } = useTranslation();
  const leftover = offer.kind === 'leftover';
  const title = leftover
    ? t(
        offer.slides.length === 1
          ? 'whatsNew.setupLeftoverTitleOne'
          : 'whatsNew.setupLeftoverTitleTwo'
      )
    : t('whatsNew.tourOfferTitle');

  return (
    <OfferCard
      testID="tour-offer-card"
      icon={leftover ? 'cog-outline' : 'compass-outline'}
      title={title}
      dismiss={{
        testID: 'tour-offer-dismiss',
        label: t('whatsNew.tourOfferDismiss'),
        onPress: dismiss,
      }}
      actions={[
        {
          testID: 'tour-offer-open',
          label: t(leftover ? 'whatsNew.setupLeftoverOpen' : 'whatsNew.tourOfferOpen'),
          onPress: open,
        },
      ]}
    >
      <OfferLine>{t(leftover ? 'whatsNew.setupLeftoverBody' : 'whatsNew.tourOfferBody')}</OfferLine>
    </OfferCard>
  );
}
