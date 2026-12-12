/**
 * The feed card that offers the Garmin connector after a download brought rides
 * intervals.icu holds back. What it offers is `garminOffer`'s to say, and whether
 * it shows is the feed's choice of the session's one ask. Not now holds it until a later download
 * brings more such rides. Garmin is experimental, so the card is absent unless
 * its switch is on.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/shared/app/navigation';
import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';

import { ExperimentalOnly } from './ExperimentalOnly';
import type { GarminOffer } from '../lib/garmin/garminOffer';

interface Props {
  offer: GarminOffer | null;
  decline: () => void;
}

export function GarminOfferCard(props: Props) {
  return (
    <ExperimentalOnly feature="garminUpdate">
      <GarminOfferCardBody {...props} />
    </ExperimentalOnly>
  );
}

export function GarminOfferCardBody({ offer, decline }: Props) {
  const { t } = useTranslation();

  if (!offer) return null;

  return (
    <OfferCard
      testID="garmin-offer-card"
      icon="watch-variant"
      title={t('garmin.offerTitle', { count: offer.count })}
      dismiss={{
        testID: 'garmin-offer-dismiss',
        label: t('whatsNew.tourOfferDismiss'),
        onPress: decline,
      }}
      actions={[
        {
          testID: 'garmin-offer-connect',
          label: t('garmin.offerConnect'),
          onPress: () => navigateTo('/garmin-connector'),
        },
      ]}
    >
      <OfferLine>{t('garmin.offerBody')}</OfferLine>
    </OfferCard>
  );
}
