/**
 * The feed card that offers the Garmin connector after a download brought rides
 * intervals.icu holds back. The feed passes it only the held-back offer of
 * `garminOffer`, and whether it shows is the feed's choice of the session's one
 * ask. Not now holds it until a later download brings more such rides. It shows
 * only while the Garmin account is shown to the library (`GarminAccountOnly`).
 * Connect Garmin opens the Garmin connector, where the key is entered.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';

import { openGarminConnector } from '../lib/openGarminConnector';
import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';

import { GarminAccountOnly } from './GarminAccountOnly';

interface Props {
  offer: { count: number } | null;
  decline: () => void;
}

export function GarminOfferCard(props: Props) {
  return (
    <GarminAccountOnly>
      <GarminOfferCardBody {...props} />
    </GarminAccountOnly>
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
          onPress: openGarminConnector,
        },
      ]}
    >
      <OfferLine>{t('garmin.offerBody')}</OfferLine>
    </OfferCard>
  );
}
