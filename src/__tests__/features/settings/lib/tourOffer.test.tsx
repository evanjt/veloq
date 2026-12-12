import {
  afterLeftoverAnswered,
  afterOfferDeclined,
  afterTourClosed,
  NO_TOUR_OFFER,
  offerEnded,
  setupSlidesAnswerable,
  tourOffer,
  type TourOfferFacts,
} from '@/features/settings/lib/tour/tourOffer';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { TourOfferCard } from '@/features/settings/components/TourOfferCard';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { setSetting } from '@/shared/storage';
import { FeedOffers } from '@/features/home/components/FeedOffers';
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
        backupMovedNoticeDue: () => false,
        subscribeBackupMovedNotice: () => () => undefined,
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
    vaultIt('offers the tour to a signed-in athlete who has never seen it', () => {
      expect(tourOffer(unseen)).toEqual({ kind: 'tour', held: [] });
    });

    it('offers nothing where no tour may open, such as demo', () => {
      expect(tourOffer({ ...unseen, tourEligible: false })).toBeNull();
    });

    vaultIt('offers nothing once the tour has been seen and nothing was left', () => {
      expect(tourOffer({ ...unseen, lastSeenVersion: '0.4.0' })).toBeNull();
    });

    vaultIt('waits for a later session after Not now, then offers once more', () => {
      const record = afterOfferDeclined(NO_TOUR_OFFER);
      expect(offerEnded(record)).toBe(false);
      expect(tourOffer({ ...unseen, record, settledThisSession: true })).toBeNull();
      expect(tourOffer({ ...unseen, record })).toEqual({ kind: 'tour', held: [] });
    });

    it('ends the offer at the second Not now', () => {
      const record = afterOfferDeclined(afterOfferDeclined(NO_TOUR_OFFER));
      expect(offerEnded(record)).toBe(true);
      expect(tourOffer({ ...unseen, record })).toBeNull();
    });
  });

  describe('the setup slides a tour left unanswered', () => {
    const seen: TourOfferFacts = { ...unseen, lastSeenVersion: '0.4.0' };

    vaultIt('brings the card back in a later session for the slides left unanswered', () => {
      const record = afterTourClosed({ ...NO_TOUR_OFFER, answers: { backup: 'on' } });
      expect(tourOffer({ ...seen, record, settledThisSession: true })).toBeNull();
      expect(tourOffer({ ...seen, record })).toEqual({
        kind: 'leftover',
        slides: ['notifications'],
      });
    });

    vaultIt('offers both when neither was answered, in the order the tour shows them', () => {
      const record = afterTourClosed(NO_TOUR_OFFER);
      expect(tourOffer({ ...seen, record })).toEqual({
        kind: 'leftover',
        slides: ['notifications', 'backup'],
      });
    });

    vaultIt('owes nothing when the tour closed with every setup slide answered', () => {
      const record = afterTourClosed({
        ...NO_TOUR_OFFER,
        answers: { notifications: 'never', backup: 'on' },
      });
      expect(tourOffer({ ...seen, record })).toBeNull();
    });

    vaultIt(
      'leaves out a slide answered after the tour closed, or already on in Settings when it closed',
      () => {
        const record = afterTourClosed(NO_TOUR_OFFER);
        expect(
          tourOffer({ ...seen, record: { ...record, answers: { notifications: 'on' } } })
        ).toEqual({ kind: 'leftover', slides: ['backup'] });
        expect(tourOffer({ ...seen, record: afterTourClosed(NO_TOUR_OFFER, ['backup']) })).toEqual({
          kind: 'leftover',
          slides: ['notifications'],
        });
        expect(
          tourOffer({
            ...seen,
            record: afterTourClosed(NO_TOUR_OFFER, ['backup', 'notifications']),
          })
        ).toBeNull();
      }
    );

    vaultIt('keeps an answer given in the tour over what Settings held at the close', () => {
      const record = afterTourClosed({ ...NO_TOUR_OFFER, answers: { backup: 'never' } }, [
        'backup',
      ]);
      expect(record.answers.backup).toBe('never');
    });

    vaultIt('offers only the setup slides the tour carries', () => {
      const record = afterTourClosed(NO_TOUR_OFFER);
      expect(tourOffer({ ...seen, record, tourSetupSlides: ['backup'] })).toEqual({
        kind: 'leftover',
        slides: ['backup'],
      });
    });

    it('returns once: answered or declined, and nothing returns after another tour', () => {
      const answered = afterLeftoverAnswered(afterTourClosed(NO_TOUR_OFFER));
      expect(tourOffer({ ...seen, record: answered })).toBeNull();
      expect(tourOffer({ ...seen, record: afterTourClosed(answered) })).toBeNull();
    });
  });

  describe('the tour offered in the quiet period', () => {
    const quiet: TourOfferFacts = { ...unseen, quietPeriod: true };

    vaultIt('offers the tour without the notification slide, keeping the backup slide', () => {
      expect(tourOffer(quiet)).toEqual({ kind: 'tour', held: ['notifications'] });
    });

    vaultIt('holds nothing back where the tour carries no notification slide', () => {
      expect(tourOffer({ ...quiet, tourSetupSlides: ['backup'] })).toEqual({
        kind: 'tour',
        held: [],
      });
    });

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

  describe('the setup slides an account can answer', () => {
    vaultIt('keeps the notification slide for an account that can receive pushes', () => {
      expect(setupSlidesAnswerable(['notifications', 'backup'], { push: true })).toEqual([
        'notifications',
        'backup',
      ]);
    });

    vaultIt(
      'leaves out the notification slide where pushes cannot arrive, so it is never owed',
      () => {
        const slides = setupSlidesAnswerable(['notifications', 'backup'], { push: false });
        expect(slides).toEqual(['backup']);
        const closed = afterTourClosed(NO_TOUR_OFFER);
        expect(
          tourOffer({
            ...unseen,
            lastSeenVersion: '0.4.0',
            record: closed,
            tourSetupSlides: slides,
          })
        ).toEqual({ kind: 'leftover', slides: ['backup'] });
      }
    );
  });

  describe('the Garmin setup slide', () => {
    vaultIt('is answerable only for an athlete whose intervals.icu uses Garmin', () => {
      const all = ['notifications', 'garmin', 'backup'] as const;
      expect(setupSlidesAnswerable(all, { push: true, garmin: true })).toEqual([...all]);
      expect(setupSlidesAnswerable(all, { push: true, garmin: false })).toEqual([
        'notifications',
        'backup',
      ]);
      expect(setupSlidesAnswerable(all, { push: true })).toEqual(['notifications', 'backup']);
    });

    vaultIt(
      'is held out of the tour for an athlete who cannot answer it, and not owed afterwards',
      () => {
        const slides = setupSlidesAnswerable(['notifications', 'garmin', 'backup'], {
          push: true,
          garmin: false,
        });
        expect(
          tourOffer({ ...unseen, tourSetupSlides: slides, unavailableSlides: ['garmin'] })
        ).toEqual({ kind: 'tour', held: ['garmin'] });
        const closed = afterTourClosed(NO_TOUR_OFFER);
        expect(
          tourOffer({
            ...unseen,
            lastSeenVersion: '0.4.0',
            record: closed,
            tourSetupSlides: slides,
          })
        ).toEqual({ kind: 'leftover', slides: ['notifications', 'backup'] });
      }
    );

    vaultIt('is owed after a tour that left it unanswered', () => {
      const closed = afterTourClosed(NO_TOUR_OFFER);
      expect(
        tourOffer({
          ...unseen,
          lastSeenVersion: '0.4.0',
          record: closed,
          tourSetupSlides: ['garmin'],
        })
      ).toEqual({ kind: 'leftover', slides: ['garmin'] });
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

  vaultIt(
    'offers the tour after the quiet period and opens the whole tour on Take the tour',
    async () => {
      mockAthlete.data = { garminSyncsActivities: true };
      await render(<FeedOffers />);
      expect(screen.getByText('whatsNew.tourOfferTitle')).toBeTruthy();
      await press('tour-offer-open');
      expect(useWhatsNewStore.getState().tourState).toMatchObject({
        mode: 'tutorial',
        only: null,
        held: [],
      });
      expect(screen.queryByTestId('tour-offer-card')).toBeNull();
    }
  );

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
