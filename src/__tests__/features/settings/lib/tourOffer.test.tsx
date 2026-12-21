import {
  afterLeftoverAnswered,
  afterOfferDeclined,
  afterTourClosed,
  NO_TOUR_OFFER,
  offerEnded,
  tourOffer,
  type TourOfferFacts,
} from '@/features/settings/lib/tour/tourOffer';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { TourOfferCard } from '@/features/settings/components/TourOfferCard';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { setSetting } from '@/shared/storage';
import { openLaunchSession } from '@/__tests__/__shared__/launchSession';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    ],
    1
  )
);

jest.mock('expo-constants', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-constants',
    [
      () => jest.requireActual('expo-constants'),
      () => ({
        ...jest.requireActual('expo-constants'),
        __esModule: true,
        default: { expoConfig: { version: '0.4.0' } },
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        getSetting: jest.fn().mockResolvedValue(null),
        setSetting: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/useAthlete', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useAthlete',
    [
      () => jest.requireActual('@/shared/app/useAthlete'),
      () => ({ useAthlete: () => mockAthlete }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup'),
      () => ({
        isAutoBackupEnabled: () => false,
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/notifications/notificationService', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/notifications/notificationService',
    [
      () => jest.requireActual('@/features/settings/lib/notifications/notificationService'),
      () => ({
        requestNotificationPermission: jest.fn(),
      }),
    ],
    1
  )
);

const unseen: TourOfferFacts = {
  tourEligible: true,
  lastSeenVersion: null,
  record: NO_TOUR_OFFER,
  settledThisSession: false,
  tourSetupSlides: ['notifications', 'backup'],
  quietPeriod: false,
};

const mockAthlete: { data: { garminSyncsActivities?: boolean } } = { data: {} };

async function laterSession(): Promise<void> {
  await act(async () => {
    openLaunchSession();
  });
}

async function press(testID: string): Promise<void> {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
}

async function closeTour(): Promise<void> {
  await act(async () => {
    await useWhatsNewStore.getState().dismissTour('0.4.0');
  });
}

afterAll(settleVariants);

describe('tourOffer', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('expo-constants', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/settings/lib/autobackup', 0);
    useVariant('@/features/settings/lib/notifications/notificationService', 0);
  });

  /**
   * Scenario: the tour no longer opens on sign-in. A feed card offers it, Not now
   * can be pressed on it, and a tour can close with a setup slide left unanswered.
   *
   * Expected behaviour: the card offers the tour until it is taken or declined
   * twice, never twice in one session. A tour closed with a setup slide
   * unanswered brings the card back once, in a later session, for those slides
   * only, and after that nothing returns. Inside the quiet period the card offers
   * the tour without its notification slide, which is owed once the quiet period
   * ends, and no leftover card shows until then.
   */

  describe('the tour offer', () => {
    it('offers nothing where no tour may open, such as demo', () => {
      expect(tourOffer({ ...unseen, tourEligible: false })).toBeNull();
    });

    it('ends the offer at the second Not now', () => {
      const record = afterOfferDeclined(afterOfferDeclined(NO_TOUR_OFFER));
      expect(offerEnded(record)).toBe(true);
      expect(tourOffer({ ...unseen, record })).toBeNull();
    });
  });

  describe('the setup slides a tour left unanswered', () => {
    const seen: TourOfferFacts = { ...unseen, lastSeenVersion: '0.4.0' };

    it('returns once: answered or declined, and nothing returns after another tour', () => {
      const answered = afterLeftoverAnswered(afterTourClosed(NO_TOUR_OFFER));
      expect(tourOffer({ ...seen, record: answered })).toBeNull();
      expect(tourOffer({ ...seen, record: afterTourClosed(answered) })).toBeNull();
    });
  });

  describe('the tour offered in the quiet period', () => {
    const quiet: TourOfferFacts = { ...unseen, quietPeriod: true };

    it('owes the notification slide alone once the quiet period ends, and not before', () => {
      const record = afterTourClosed({ ...NO_TOUR_OFFER, answers: { backup: 'on' } });
      const seen: TourOfferFacts = { ...quiet, lastSeenVersion: '0.4.0', record };
      expect(tourOffer(seen)).toBeNull();
      expect(tourOffer({ ...seen, quietPeriod: false })).toEqual({
        kind: 'leftover',
        slides: ['notifications'],
      });
    });
  });
});

describe('tourOfferCard', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('expo-constants', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('@/features/settings/lib/notifications/notificationService', 1);
  });

  /**
   * Scenario: a first sign-in no longer opens the tour. The feed card offers it,
   * the athlete may decline it, and a tour may close with the backup slide
   * unanswered.
   *
   * Expected behaviour: the card offers the tour from the first session. Inside
   * the quiet period the tour leaves out the notification slide, which the card
   * offers alone once the quiet period ends. Not now hides it until a later session, and a second Not now ends the
   * offer and marks the tour seen. A tour closed with the backup slide unanswered
   * brings the card back once, in a later session, opening the tour at that slide
   * only; after that nothing returns. A backup turned on in the tour owes nothing.
   */

  beforeEach(() => {
    jest.mocked(setSetting).mockClear();
    mockAthlete.data = {};
    useDebugStore.setState({ experimentalFeatures: {} });
    openLaunchSession();
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: false, authMethod: 'apiKey' });
    useWhatsNewStore.setState({
      isLoaded: true,
      lastSeenVersion: null,
      tourState: null,
      launchModal: null,
      restoreOffer: null,
      tourOffer: NO_TOUR_OFFER,
    });
  });

  it('offers the tour on a first sign-in inside the quiet period, without the notification slide', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    openLaunchSession(true);
    await render(<TourOfferCard />);
    expect(screen.getByText('whatsNew.tourOfferTitle')).toBeTruthy();
    await press('tour-offer-open');
    expect(useWhatsNewStore.getState().tourState).toMatchObject({
      mode: 'tutorial',
      only: null,
      held: ['notifications', 'garmin'],
    });
  });

  it('keeps the Garmin slide in the tour for an athlete whose intervals.icu uses Garmin', async () => {
    mockAthlete.data = { garminSyncsActivities: true };
    useAuthStore.setState({ authMethod: 'oauth' });
    openLaunchSession(true);
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    expect(useWhatsNewStore.getState().tourState).toMatchObject({
      only: null,
      held: ['notifications'],
    });
  });

  it('owes the Garmin slide after a tour that left it unanswered, to a Garmin athlete only', async () => {
    mockAthlete.data = { garminSyncsActivities: true };
    useDebugStore.setState({
      experimentalFeatures: { garminUpdate: true },
    });
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    await act(async () => {
      useWhatsNewStore.getState().answerSetup('notifications', 'never');
      useWhatsNewStore.getState().answerSetup('backup', 'on');
    });
    await closeTour();
    await laterSession();
    await press('tour-offer-open');
    expect(useWhatsNewStore.getState().tourState).toMatchObject({ only: ['garmin'], held: [] });
  });

  it('owes no Garmin slide while the Garmin experimental switch is off', async () => {
    mockAthlete.data = { garminSyncsActivities: true };
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    await act(async () => {
      useWhatsNewStore.getState().answerSetup('notifications', 'never');
      useWhatsNewStore.getState().answerSetup('backup', 'on');
    });
    await closeTour();
    await laterSession();
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
  });

  it('owes the notification slide alone after a quiet-period tour, once the quiet period ends', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    openLaunchSession(true);
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    await act(async () => {
      useWhatsNewStore.getState().answerSetup('backup', 'on');
    });
    await closeTour();

    await act(async () => {
      openLaunchSession(true);
    });
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();

    await laterSession();
    expect(screen.getByText('whatsNew.setupLeftoverTitleOne')).toBeTruthy();
    await press('tour-offer-open');
    expect(useWhatsNewStore.getState().tourState).toMatchObject({
      mode: 'tutorial',
      only: ['notifications'],
      held: [],
    });
    await closeTour();

    await laterSession();
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
  });

  it('offers nothing in demo', async () => {
    useAuthStore.setState({ isDemoMode: true });
    await render(<TourOfferCard />);
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
  });

  it('waits a session after Not now, and the second Not now ends the offer', async () => {
    await render(<TourOfferCard />);
    await press('tour-offer-dismiss');
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
    expect(useWhatsNewStore.getState().lastSeenVersion).toBeNull();

    await laterSession();
    expect(screen.getByTestId('tour-offer-card')).toBeTruthy();
    await press('tour-offer-dismiss');
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
    expect(setSetting).toHaveBeenCalledWith('veloq-whats-new-seen', '0.4.0');

    await laterSession();
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
  });

  it('brings the card back once for a backup slide the tour left unanswered', async () => {
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    await closeTour();
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();

    await laterSession();
    expect(screen.getByText('whatsNew.setupLeftoverTitleOne')).toBeTruthy();
    await press('tour-offer-open');
    expect(useWhatsNewStore.getState().tourState).toMatchObject({
      mode: 'tutorial',
      only: ['backup'],
    });
    await closeTour();

    await laterSession();
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
  });

  it('ends the leftover card at Not now', async () => {
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    await closeTour();
    await laterSession();
    await press('tour-offer-dismiss');
    await laterSession();
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
  });

  it('owes nothing when backup was turned on in the tour', async () => {
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    await act(async () => {
      useWhatsNewStore.getState().answerSetup('backup', 'on');
    });
    await closeTour();
    await laterSession();
    expect(screen.queryByTestId('tour-offer-card')).toBeNull();
  });

  it('returns to the notification slide too on an account that can receive pushes', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    await closeTour();

    await laterSession();
    expect(screen.getByText('whatsNew.setupLeftoverTitleTwo')).toBeTruthy();
    await press('tour-offer-open');
    expect(useWhatsNewStore.getState().tourState).toMatchObject({
      mode: 'tutorial',
      only: ['notifications', 'backup'],
    });
  });

  it('never returns for notifications once Never remind me again was pressed', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    await render(<TourOfferCard />);
    await press('tour-offer-open');
    await act(async () => {
      useWhatsNewStore.getState().answerSetup('notifications', 'never');
    });
    await closeTour();

    await laterSession();
    await press('tour-offer-open');
    expect(useWhatsNewStore.getState().tourState).toMatchObject({ only: ['backup'] });
  });
});
