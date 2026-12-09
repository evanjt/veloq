/**
 * Each feed offer card drawn from stand-in content, for the developer screen.
 *
 * The real cards wait on state a demo session never has (a backup found, a cut
 * settled, a download held), so what they look like on a device could not be
 * checked there. A preview draws the card's own view with fixed content and
 * answers that do nothing.
 */
import React from 'react';

import type { CutoverCounts } from 'veloqrs';

import { BackupMovedCardView } from './BackupMovedCard';
import { GarminOfferCardBody } from './GarminOfferCard';
import { NotificationsCardView } from './NotificationsCard';
import { RestoreOfferCardView } from './RestoreOfferCard';
import { SectionsChangedCardView } from './SectionsChangedCard';
import { StreamConsentCardView } from './StreamConsentCard';
import { TourOfferCardView } from './TourOfferCard';
import { WhatsNewCardView } from './WhatsNewCard';
import type { LaunchAsk } from '../lib/launchSurfaces';

/** What a preview can raise: every ask but the support card, plus What's New. */
export type PreviewableOffer = Exclude<LaunchAsk, 'support'> | 'whatsNew';

const noop = () => {};

const STAND_IN_COUNTS: CutoverCounts = {
  current: 42,
  proposed: 40,
  new: 3,
  changed: 5,
  gone: 5,
  unchanged: 32,
} as CutoverCounts;

export const OFFER_PREVIEWS: Record<PreviewableOffer, () => React.JSX.Element> = {
  restore: () => (
    <RestoreOfferCardView
      found={{
        source: 'device',
        entry: {
          id: 'preview',
          timestamp: '2026-01-15T08:30:00Z',
          sizeBytes: 12_000_000,
          appVersion: '1.0.0',
          activityCount: 120,
        },
        backend: null,
      }}
      busy={false}
      onRestore={noop}
    />
  ),
  backupMoved: () => <BackupMovedCardView destinations="" choose={noop} dismiss={noop} />,
  sectionsChanged: () => (
    <SectionsChangedCardView
      total={4}
      counts={STAND_IN_COUNTS}
      countsOwed={false}
      staged={null}
      changes=""
      dismiss={noop}
      open={noop}
      openProgress={noop}
    />
  ),
  seriesConsent: () => (
    <StreamConsentCardView estimateRequests={800} estimateMegabytes={60} start={noop} stop={noop} />
  ),
  tourOffer: () => (
    <TourOfferCardView offer={{ kind: 'tour', held: [] }} open={noop} dismiss={noop} />
  ),
  notifications: () => (
    <NotificationsCardView enable={noop} dismiss={noop} enabling={false} blocked={false} />
  ),
  garmin: () => <GarminOfferCardBody offer={{ count: 3 }} decline={noop} />,
  whatsNew: () => <WhatsNewCardView version="1.0.0" slideCount={3} open={noop} dismiss={noop} />,
};

export function OfferPreview({ ask }: { ask: PreviewableOffer }) {
  return OFFER_PREVIEWS[ask]();
}
