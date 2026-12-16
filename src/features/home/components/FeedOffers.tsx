/**
 * The offers and notices at the head of the feed, in one place.
 *
 * The session's one ask is `launchSurfaces`' to choose, in `ASK_ORDER`, from
 * the eligibility each offer's data reports here. Only the card the verdict
 * names mounts, so at most one of them draws. Then come the notices that take
 * no ask's slot: What's New after an update and recordings waiting to upload.
 */
import React from 'react';

import {
  GarminOfferCard,
  NotificationsCard,
  RestoreOfferCard,
  RestoredPacksCard,
  SectionsChangedCard,
  StreamConsentCard,
  TourOfferCard,
  WhatsNewCard,
  useFeedAsk,
  useGarminOffer,
} from '@/features/settings';
import { PendingUploadsCard } from '@/features/recording';

import { SupportCard } from './SupportCard';

export function FeedOffers() {
  const garmin = useGarminOffer();
  const ask = useFeedAsk(garmin.offer !== null);

  return (
    <>
      {/* What a restore found is not an ask. The restore offer draws it while it holds the slot. */}
      {ask === 'restore' ? <RestoreOfferCard /> : <RestoredPacksCard />}
      {ask === 'sectionsChanged' ? <SectionsChangedCard /> : null}
      {ask === 'seriesConsent' ? <StreamConsentCard /> : null}
      {ask === 'tourOffer' ? <TourOfferCard /> : null}
      {ask === 'notifications' ? <NotificationsCard /> : null}
      {ask === 'garmin' ? <GarminOfferCard offer={garmin.offer} decline={garmin.decline} /> : null}
      <SupportCard holdsAsk={ask === 'support'} />
      <WhatsNewCard />
      <PendingUploadsCard />
    </>
  );
}
