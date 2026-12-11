/**
 * Scenario: the support card drew its own container, header and dismiss row,
 * so it read as a different design from the other offers on the feed.
 *
 * Expected behaviour: it is drawn on `OfferCard`, with the review, idea and
 * forum answers, and the tip panel still opens from its toggle.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { SupportCard } from '@/features/home/components/SupportCard';
import { OfferCard } from '@/shared/ui/OfferCard';
import { openLaunchSession } from '../../__shared__/launchSession';

jest.mock('react-native-iap', () => ({
  useIAP: () => ({
    connected: false,
    products: [],
    fetchProducts: jest.fn(),
    requestPurchase: jest.fn(),
    finishTransaction: jest.fn(),
  }),
  ErrorCode: { UserCancelled: 'user-cancelled' },
}));

jest.mock('@/shared/app/SupportStore', () => ({
  useSupportStore: (selector: (s: unknown) => unknown) =>
    selector({
      isLoaded: true,
      shouldShow: () => true,
      neverShowAgain: jest.fn(),
      remindLater: jest.fn(),
      recordAction: jest.fn(),
    }),
}));

jest.mock('@/shared/app/supportLinks', () => ({
  ...jest.requireActual('@/shared/app/supportLinks'),
  outsideTipUrl: () => 'https://example.test/sponsor',
}));

jest.mock('expo-web-browser', () => ({
  ...jest.requireActual('expo-web-browser'),
  openBrowserAsync: jest.fn(),
}));

beforeEach(() => {
  openLaunchSession();
});

it('draws the support card on OfferCard and still opens the tip panel', async () => {
  const { UNSAFE_getByType } = await render(<SupportCard holdsAsk />);

  expect(UNSAFE_getByType(OfferCard)).toBeTruthy();
  expect(screen.getByText('support.review')).toBeTruthy();
  expect(screen.getByText('support.remindLater')).toBeTruthy();
  expect(screen.getByText('support.neverShow')).toBeTruthy();

  expect(screen.queryByTestId('support-card-sponsor-button')).toBeNull();
  await fireEvent.press(screen.getByTestId('support-card-tip-toggle'));
  expect(screen.getByTestId('support-card-sponsor-button')).toBeTruthy();
});
