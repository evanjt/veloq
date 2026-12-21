import { Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { SupportCard } from '@/features/home/components/SupportCard';
import { SupportSection } from '@/features/settings/components/SupportSection';
import { GITHUB_SPONSORS_URL } from '@/shared/app/supportLinks';
import { openLaunchSession } from '@/__tests__/__shared__/launchSession';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({
      useIAP: (options: { onPurchaseError?: (e: { code: string; message: string }) => void }) => {
        store.onPurchaseError = options.onPurchaseError;
        return {
          connected: store.connected,
          products: store.products,
          fetchProducts: jest.fn(async () => undefined),
          requestPurchase: jest.fn(),
          finishTransaction: jest.fn(),
        };
      },
      getAvailablePurchases: jest.fn(async () => []),
      ErrorCode: {
        UserCancelled: 'user-cancelled',
        ItemUnavailable: 'item-unavailable',
        BillingUnavailable: 'billing-unavailable',
      },
    }),
    () => ({
      useIAP: (...args: unknown[]) => {
        mockUseIAP(...args);
        return {
          connected: false,
          products: [],
          fetchProducts: jest.fn(),
          requestPurchase: jest.fn(),
          finishTransaction: jest.fn(),
        };
      },
      ErrorCode: { UserCancelled: 'user-cancelled' },
    }),
    () => ({
      useIAP: () => ({
        connected: false,
        products: [],
        fetchProducts: jest.fn(),
        requestPurchase: jest.fn(),
        finishTransaction: jest.fn(),
      }),
      ErrorCode: { UserCancelled: 'user-cancelled' },
    }),
  ])
);

jest.mock('@/shared/app/SupportStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/SupportStore', [
    () => ({
      useSupportStore: (selector: (s: unknown) => unknown) =>
        selector({
          isLoaded: true,
          shouldShow: () => true,
          neverShowAgain: jest.fn(),
          remindLater: jest.fn(),
          recordAction: jest.fn(),
        }),
    }),
    () => ({
      useSupportStore: (selector: (s: unknown) => unknown) =>
        selector({
          isLoaded: true,
          shouldShow: () => mockShouldShow,
          neverShowAgain: jest.fn(),
          remindLater: jest.fn(),
          recordAction: jest.fn(),
        }),
    }),
    () => ({
      useSupportStore: (selector: (s: unknown) => unknown) =>
        selector({
          isLoaded: true,
          shouldShow: () => true,
          neverShowAgain: jest.fn(),
          remindLater: jest.fn(),
          recordAction: mockRecordAction,
        }),
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('expo-web-browser', () => ({
  ...jest.requireActual('expo-web-browser'),
  openBrowserAsync: jest.fn(async () => undefined),
}));

jest.mock('@/shared/app/supportLinks', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/supportLinks', [
    () => jest.requireActual('@/shared/app/supportLinks'),
    () => ({
      ...jest.requireActual('@/shared/app/supportLinks'),
      outsideTipUrl: () => 'https://example.test/sponsor',
    }),
  ])
);

type StoreProduct = { id: string; displayPrice: string; productStatusAndroid?: string };

const store: {
  connected: boolean;
  products: StoreProduct[];
  onPurchaseError?: ((e: { code: string; message: string }) => void) | undefined;
} = {
  connected: false,
  products: [],
};

const NOT_FOUND_TIPS: StoreProduct[] = [
  { id: 'tip_small', displayPrice: '', productStatusAndroid: 'not-found' },
  { id: 'tip_medium', displayPrice: '', productStatusAndroid: 'not-found' },
  { id: 'tip_large', displayPrice: '', productStatusAndroid: 'not-found' },
];

const openBrowserAsync = WebBrowser.openBrowserAsync as jest.Mock;

const originalOS = Platform.OS;

const TIPS = [
  { id: 'tip_small', displayPrice: '$1.99' },
  { id: 'tip_medium', displayPrice: '$4.99' },
  { id: 'tip_large', displayPrice: '$9.99' },
];

async function openCardPanel(): Promise<void> {
  const toggle = screen.queryByTestId('support-card-tip-toggle');
  if (toggle) await fireEvent.press(toggle);
}

const mockUseIAP = jest.fn();

let mockShouldShow = false;

const mockRecordAction = jest.fn();

afterAll(settleVariants);

describe('SupportCard.tipOutsideStore', () => {
  beforeAll(() => {
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app/SupportStore', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/supportLinks', 0);
  });

  /**
   * Scenario: the store has no tips to sell (still connecting, a sandbox with no
   * products, a review device), and the feed's support card and the Settings
   * support section fell back to a link that pays the developer outside the store.
   *
   * Expected behaviour: on iOS neither surface offers any way to pay outside the
   * App Store, and the tip controls that would lead only there are gone; the
   * store's own tips still render when it has products. Off iOS the outside link
   * stays the fallback.
   */

  beforeEach(() => {
    openLaunchSession();
    openBrowserAsync.mockClear();
    store.connected = false;
    store.products = [];
  });

  afterEach(() => {
    Platform.OS = originalOS;
  });

  /** Opens the card's tip panel when the card offers one. */

  describe('on iOS with no tips from the store', () => {
    beforeEach(() => {
      Platform.OS = 'ios';
    });

    it('the support card offers no outside link and no empty tip panel', async () => {
      await render(<SupportCard holdsAsk />);
      await openCardPanel();

      expect(screen.getByTestId('support-card')).toBeTruthy();
      expect(screen.queryByTestId('support-card-tip-toggle')).toBeNull();
      expect(screen.queryByTestId('support-card-sponsor-button')).toBeNull();
      expect(screen.queryByText('support.sponsorGitHub')).toBeNull();
    });

    it('the Settings support section offers no outside link and no tip row', async () => {
      await render(<SupportSection />);

      expect(screen.getByTestId('support-section')).toBeTruthy();
      expect(screen.queryByTestId('support-sponsor-button')).toBeNull();
      expect(screen.queryByText('support.sponsorGitHub')).toBeNull();
      expect(screen.queryByText('support.tipTitle')).toBeNull();
      expect(openBrowserAsync).not.toHaveBeenCalledWith(GITHUB_SPONSORS_URL);
    });

    it('offers no tip buttons for products the store did not find', async () => {
      store.connected = true;
      store.products = NOT_FOUND_TIPS;

      await render(<SupportCard holdsAsk />);
      expect(screen.queryByTestId('support-card-tip-toggle')).toBeNull();

      await render(<SupportSection />);
      expect(screen.queryByTestId('support-tip-buttons')).toBeNull();
      expect(screen.queryByTestId('support-sponsor-button')).toBeNull();
    });
  });

  describe('on Android with tips from the store that refuses the purchase', () => {
    beforeEach(() => {
      Platform.OS = 'android';
      store.connected = true;
      store.products = TIPS;
    });

    /**
     * Scenario: a build the store does not know lists tip prices, and the store then
     * refuses the purchase as unavailable.
     *
     * Expected behaviour: the card and Settings swap the tip buttons for the sponsor
     * control, which opens the sponsors page; a cancelled purchase changes nothing.
     */

    it('the support card offers the sponsor control after an unavailable refusal', async () => {
      await render(<SupportCard holdsAsk />);
      await fireEvent.press(screen.getByTestId('support-card-tip-toggle'));
      expect(screen.getByTestId('support-card-tip-buttons')).toBeTruthy();

      await act(async () => {
        store.onPurchaseError?.({ code: 'item-unavailable', message: 'refused' });
      });
      await fireEvent.press(screen.getByTestId('support-card-sponsor-button'));

      expect(screen.queryByTestId('support-card-tip-buttons')).toBeNull();
      expect(openBrowserAsync).toHaveBeenCalledWith(GITHUB_SPONSORS_URL);
    });

    it('the Settings support section offers the sponsor control after an unavailable refusal', async () => {
      await render(<SupportSection />);
      expect(screen.getByTestId('support-tip-buttons')).toBeTruthy();

      await act(async () => {
        store.onPurchaseError?.({ code: 'item-unavailable', message: 'refused' });
      });
      await fireEvent.press(screen.getByTestId('support-sponsor-button'));

      expect(screen.queryByTestId('support-tip-buttons')).toBeNull();
      expect(openBrowserAsync).toHaveBeenCalledWith(GITHUB_SPONSORS_URL);
    });

    it('keeps the tip buttons after a cancelled purchase', async () => {
      await render(<SupportSection />);

      await act(async () => {
        store.onPurchaseError?.({ code: 'user-cancelled', message: 'cancelled' });
      });

      expect(screen.getByTestId('support-tip-buttons')).toBeTruthy();
    });
  });

  describe('on Android with no tips from the store', () => {
    beforeEach(() => {
      Platform.OS = 'android';
    });

    it('the support card falls back to the outside link', async () => {
      await render(<SupportCard holdsAsk />);
      await fireEvent.press(screen.getByTestId('support-card-tip-toggle'));
      await fireEvent.press(screen.getByTestId('support-card-sponsor-button'));

      expect(openBrowserAsync).toHaveBeenCalledWith(GITHUB_SPONSORS_URL);
    });
  });

  describe('on Android with tips the store did not find', () => {
    /**
     * Scenario: a dev build, or a build whose application id Play has no tips for, asks
     * the billing library for the three tip ids. The library returns each one with status
     * `not-found` and no price rather than leaving it out, so the three ids looked
     * sellable and both surfaces drew three blank buttons.
     *
     * Expected behaviour: a tip with no price, or with a status other than `ok`, is not
     * offered. When none is left, both surfaces show the GitHub Sponsors link in its place.
     */

    beforeEach(() => {
      Platform.OS = 'android';
      store.connected = true;
      store.products = NOT_FOUND_TIPS;
    });

    it('the support card offers the outside link in place of blank tip buttons', async () => {
      await render(<SupportCard holdsAsk />);
      await fireEvent.press(screen.getByTestId('support-card-tip-toggle'));

      expect(screen.queryByTestId('support-card-tip-buttons')).toBeNull();
      await fireEvent.press(screen.getByTestId('support-card-sponsor-button'));

      expect(openBrowserAsync).toHaveBeenCalledWith(GITHUB_SPONSORS_URL);
    });

    it('the Settings support section offers the outside link in place of blank tip buttons', async () => {
      await render(<SupportSection />);

      expect(screen.queryByTestId('support-tip-buttons')).toBeNull();
      expect(screen.getByText('support.sponsorGitHub')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('support-sponsor-button'));

      expect(openBrowserAsync).toHaveBeenCalledWith(GITHUB_SPONSORS_URL);
    });

    it('offers only the tip the store can sell beside the ones it did not find', async () => {
      store.products = [
        { id: 'tip_small', displayPrice: '$1.99', productStatusAndroid: 'ok' },
        { id: 'tip_medium', displayPrice: '', productStatusAndroid: 'not-found' },
        { id: 'tip_large', displayPrice: '', productStatusAndroid: 'no-offers-available' },
      ];
      await render(<SupportCard holdsAsk />);
      await fireEvent.press(screen.getByTestId('support-card-tip-toggle'));

      expect(screen.getByText('$1.99')).toBeTruthy();
      expect(screen.queryByTestId('support-card-sponsor-button')).toBeNull();
      expect(screen.getAllByLabelText(/^support\.tip(Small|Medium|Large)/)).toHaveLength(1);
    });
  });
});
