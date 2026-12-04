/**
 * The one-time ask before a large automatic series download.
 *
 * Past the large-download threshold the engine holds the pass instead of
 * starting it. The card states the activity count and megabytes the engine
 * reports and carries the answer back: Download records a yes, so later passes
 * start without asking, and Not now holds the pass until the retention window
 * next changes. It is a card in the feed rather than a modal, and it is absent
 * whenever the engine is not waiting for an answer or the feed's choice of
 * the session's one ask is another's.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';

import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';

import { useStreamBackfill } from '../hooks/useStreamBackfill';

export function StreamConsentCard() {
  const { t } = useTranslation();
  const { awaitingConsent, estimateRequests, estimateMegabytes, start, stop } = useStreamBackfill();

  if (!awaitingConsent) return null;

  return (
    <OfferCard
      testID="stream-consent-card"
      alert
      icon="cloud-download-outline"
      title={t('feed.streamConsentTitle')}
      dismiss={{
        testID: 'stream-consent-decline',
        label: t('feed.streamConsentDecline'),
        onPress: stop,
      }}
      actions={[
        {
          testID: 'stream-consent-download',
          label: t('feed.streamConsentDownload'),
          onPress: start,
        },
      ]}
    >
      <OfferLine testID="stream-consent-body">
        {t('feed.streamConsentBody', { count: estimateRequests, megabytes: estimateMegabytes })}
      </OfferLine>
    </OfferCard>
  );
}
