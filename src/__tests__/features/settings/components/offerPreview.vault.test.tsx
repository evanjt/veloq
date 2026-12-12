/**
 * Scenario: the developer screen raises an offer card with stand-in content,
 * since demo mode has none of the state the real cards wait on.
 *
 * Expected behaviour: every ask the session can hand out except the support
 * card, which the screen already raises, has a preview, and each preview draws
 * its own card.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { OFFER_PREVIEWS, OfferPreview } from '@/features/settings/components/OfferPreview';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));

const CARD_TEST_IDS = {
  restore: 'restore-offer-card',
  backupMoved: 'backup-moved-card',
  sectionsChanged: 'sections-changed-card',
  seriesConsent: 'stream-consent-card',
  tourOffer: 'tour-offer-card',
  notifications: 'notifications-card',
  garmin: 'garmin-offer-card',
  whatsNew: 'whats-new-update-card',
} as const;

describe('OfferPreview', () => {
  it('has a preview for every offer card', () => {
    expect(Object.keys(OFFER_PREVIEWS).sort()).toEqual(Object.keys(CARD_TEST_IDS).sort());
  });

  it.each(Object.entries(CARD_TEST_IDS))('draws the %s card from stand-in content', (ask, id) => {
    const { getByTestId } = render(<OfferPreview ask={ask as keyof typeof CARD_TEST_IDS} />);
    expect(getByTestId(id)).toBeTruthy();
  });
});
