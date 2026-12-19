import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { settings } from 'veloqrs';
import { accountScreen } from '@/__tests__/__shared__/accountScreen';
import AccountScreen from '@/app/account';
import GarminConnectorScreen from '@/app/garmin-connector';
import { GarminOfferCard } from '@/features/settings/components/GarminOfferCard';
import { WhatsNewModal } from '@/features/settings/components/whatsNew/WhatsNewModal';
import {
  getAllSlides,
  getTutorialSlidesFor,
  getTutorialSetupSlides,
} from '@/features/settings/components/whatsNew/slides';
import {
  experimentalOnCount,
  garminAccountShown,
  surfaceShown,
  isExperimentalOn,
} from '@/features/settings/lib/experimental';
import { sourceFor } from '@/shared/app/source';
import { useDebugStore, initialiseDebugStore } from '@/features/settings/stores/DebugStore';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { getSetting, setSetting } from '@/shared/storage';

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock('@/features/auth', () => ({
  ...jest.requireActual('@/features/auth'),
  useOAuthLogin: () => ({ handleOAuthLogin: jest.fn(), isLoading: false }),
}));
jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => {}),
  removeSetting: jest.fn(async () => {}),
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTab: jest.fn(),
  navigateTo: jest.fn(),
  goBack: jest.fn(),
}));
jest.mock('@shopify/react-native-skia', () => {
  const { View } = require('react-native');
  const Nothing = () => null;
  return {
    Skia: { Path: { MakeFromSVGString: () => ({}) } },
    Canvas: View,
    RoundedRect: Nothing,
    Rect: Nothing,
    Path: Nothing,
    Circle: Nothing,
    Line: Nothing,
    DashPathEffect: Nothing,
    vec: (x: number, y: number) => ({ x, y }),
  };
});
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@/features/settings/lib/cutoverShowMe', () => ({
  cutoverHasChangesToShow: () => true,
}));
jest.mock('@/shared/native/useActivityCount', () => ({ useActivityCount: () => 3 }));
jest.mock('@/shared/app/useAthlete', () => ({
  ...jest.requireActual('@/shared/app/useAthlete'),
  useAthlete: () => ({ data: { garminSyncsActivities: mockGarminSyncs } }),
}));
jest.mock('@/features/routes/hooks/useEngine', () => ({
  ...jest.requireActual('@/features/routes/hooks/useEngine'),
  useSectionSummaries: () => ({ summaries: [{ id: 'col-du-test' }] }),
  useGroupSummaries: () => ({ summaries: [{ groupId: 'harbour-loop' }] }),
}));
jest.mock('@/features/settings/components/ProfileAccountSection', () => ({
  ProfileAccountSection: () => null,
}));
jest.mock('@/features/settings/hooks/useGarminOffer', () => ({
  ...jest.requireActual('@/features/settings/hooks/useGarminOffer'),
  useGarminOffer: () => ({ offer: { count: 4 }, holdsAsk: true, decline: jest.fn() }),
}));
jest.mock('@/features/settings/components/GarminConnector', () => {
  const { Text } = require('react-native');
  return { GarminConnector: () => <Text testID="garmin-connector-body">garmin.title</Text> };
});

let mockGarminSyncs = true;

const GARMIN_SLIDE_TITLE = 'whatsNew.tutorial.garminTitle';

const ALL = { includeHiddenElements: true };

function setGarmin(on: boolean) {
  useDebugStore.setState({
    experimentalFeatures: { garminUpdate: on },
  });
}

async function openTour(mode: 'tutorial' | 'whatsNew', lastSeenVersion: string | null) {
  useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
  useWhatsNewStore.setState({
    isLoaded: true,
    lastSeenVersion,
    tourState: null,
    launchModal: null,
  });
  await render(
    <MapPreferencesProvider>
      <WhatsNewModal />
    </MapPreferencesProvider>
  );
  await act(async () => {
    useWhatsNewStore.getState().startTour(mode);
  });
}

const TOURS = [
  { name: 'the App Tour', mode: 'tutorial', lastSeenVersion: null },
  { name: "What's New for an upgrader", mode: 'whatsNew', lastSeenVersion: '0.3.8' },
  { name: 'every feature', mode: 'whatsNew', lastSeenVersion: '0.0.1' },
] as const;

function stored(value: unknown) {
  (getSetting as jest.Mock)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(JSON.stringify(value));
}

/**
 * Scenario: an athlete whose intervals.icu uses Garmin, with a Garmin key once
 * connected and rides held back, opens the App Tour, What's New after an
 * upgrade, the account settings, the feed and a link to the Garmin connector.
 *
 * Expected behaviour: Garmin is experimental. With its switch off none of
 * these names Garmin or opens the connector, and the link leaves the screen.
 * With the switch on the slide, the row, the card and the screen are there.
 */
vaultDescribe('experimentalGarminHidden', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ isDemoMode: false });
    jest
      .mocked(settings.getAccountScreenData)
      .mockImplementation((offers) => accountScreen(offers, []));
  });

  vaultDescribe('the Garmin slide', () => {
    afterEach(() => {
      mockGarminSyncs = true;
    });

    it('declares the Garmin experimental feature wherever it is registered', () => {
      const garmin = [...getAllSlides(), ...getTutorialSlidesFor(null)].filter(
        (slide) => slide.setup === 'garmin' || slide.showMeRoute === '/garmin-connector'
      );
      expect(garmin.length).toBeGreaterThan(0);
      for (const slide of garmin) expect(slide.experimental).toBe('garminUpdate');
    });

    it('is no setup slide the tour offer can owe while the switch is off', () => {
      const off = { experimentalFeatures: {} };
      const on = { experimentalFeatures: { garminUpdate: true } };
      expect(getTutorialSetupSlides((slide) => surfaceShown(off, slide))).not.toContain('garmin');
      expect(getTutorialSetupSlides((slide) => surfaceShown(on, slide))).toContain('garmin');
    });

    it.each(TOURS)('is absent from $name while the switch is off', async (tour) => {
      setGarmin(false);
      await openTour(tour.mode, tour.lastSeenVersion);
      expect(screen.getByTestId('whats-new-card')).toBeTruthy();
      expect(screen.queryByText(GARMIN_SLIDE_TITLE, ALL)).toBeNull();
    });

    it.each(TOURS)('is in $name while the switch is on', async (tour) => {
      setGarmin(true);
      await openTour(tour.mode, tour.lastSeenVersion);
      expect(screen.queryByText(GARMIN_SLIDE_TITLE, ALL)).not.toBeNull();
    });

    it('is absent from the App Tour of an athlete whose intervals.icu does not use Garmin, with the switch on', async () => {
      mockGarminSyncs = false;
      setGarmin(true);
      await openTour('tutorial', null);
      expect(screen.queryByText(GARMIN_SLIDE_TITLE, ALL)).toBeNull();
    });

    it('is absent while the master switch is on and the Garmin entry is off', async () => {
      useDebugStore.setState({
        experimentalFeatures: { garminUpdate: false },
      });
      await openTour('tutorial', null);
      expect(screen.queryByText(GARMIN_SLIDE_TITLE, ALL)).toBeNull();
    });
  });

  vaultDescribe('the master switch alone, in a demo', () => {
    beforeEach(() => {
      useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
      useDebugStore.setState({
        experimentalFeatures: {},
      });
    });

    it('shows no Garmin slide in the tour', async () => {
      await openTour('tutorial', null);
      expect(screen.queryByText(GARMIN_SLIDE_TITLE, ALL)).toBeNull();
    });

    it('shows no account row, offer card or connector', async () => {
      await render(<AccountScreen />);
      expect(screen.queryByTestId('settings-nav-garmin', ALL)).toBeNull();
      await render(<GarminOfferCard offer={{ count: 3 }} decline={() => {}} />);
      expect(screen.queryByTestId('garmin-offer-card', ALL)).toBeNull();
      await render(<GarminConnectorScreen />);
      expect(screen.queryByTestId('garmin-connector-body', ALL)).toBeNull();
    });
  });

  vaultDescribe('the account settings', () => {
    it('hold no Garmin row in a demo while the switch is off', async () => {
      setGarmin(false);
      useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
      await render(<AccountScreen />);
      expect(screen.queryByTestId('settings-nav-garmin', ALL)).toBeNull();
      expect(screen.queryByText('garmin.title', ALL)).toBeNull();
    });

    it('keep the demo banner switch alone in a demo while the switch is off', async () => {
      setGarmin(false);
      useAuthStore.setState({ isDemoMode: true });
      await render(<AccountScreen />);
      expect(screen.getByTestId('hide-demo-banner-switch')).toBeTruthy();
      expect(screen.queryByTestId('settings-nav-garmin', ALL)).toBeNull();
    });

    it('offer to add a source while the switch is on', async () => {
      setGarmin(true);
      useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
      await render(<AccountScreen />);
      expect(screen.getByTestId('sources-add')).toBeTruthy();
    });
  });

  vaultDescribe('the feed', () => {
    it('carries no Garmin offer card in a demo while the switch is off', async () => {
      setGarmin(false);
      useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
      await render(<GarminOfferCard offer={{ count: 3 }} decline={() => {}} />);
      expect(screen.queryByTestId('garmin-offer-card', ALL)).toBeNull();
    });

    it('carries the Garmin offer card while the switch is on', async () => {
      setGarmin(true);
      await render(<GarminOfferCard offer={{ count: 3 }} decline={() => {}} />);
      expect(screen.getByTestId('garmin-offer-card')).toBeTruthy();
    });

    it('sends its Connect to the Garmin connector, where the key is entered', async () => {
      setGarmin(true);
      await render(<GarminOfferCard offer={{ count: 3 }} decline={() => {}} />);
      fireEvent.press(screen.getByTestId('garmin-offer-connect'));
      expect(navigateTo).toHaveBeenCalledWith('/garmin-connector');
    });
  });

  vaultDescribe('a link to the Garmin connector', () => {
    it('leaves at once and renders no connector in a demo while the switch is off', async () => {
      setGarmin(false);
      useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
      await render(<GarminConnectorScreen />);
      expect(screen.queryByTestId('garmin-connector-body', ALL)).toBeNull();
      expect(goBack).toHaveBeenCalledTimes(1);
    });

    it('opens the connector while the switch is on', async () => {
      setGarmin(true);
      await render(<GarminConnectorScreen />);
      expect(screen.getByTestId('garmin-connector-body')).toBeTruthy();
      expect(goBack).not.toHaveBeenCalled();
    });
  });
});

/**
 * Scenario: each experimental feature's entry is a setting, with no master switch.
 *
 * Expected behaviour: a feature is on exactly when its own choice is true. A choice is stored,
 * comes back after a relaunch, and a damaged row reads as off. A choice made under the retired
 * master switch folds into the choices on first read, so nothing turns on by itself.
 */
describe('debugStoreExperimental', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDebugStore.setState({ experimentalFeatures: {}, isLoaded: false });
  });

  describe('the experimental choices in the debug store', () => {
    it('is on exactly when the feature own choice is true', () => {
      expect(isExperimentalOn({ experimentalFeatures: {} }, 'garminUpdate')).toBe(false);
      expect(
        isExperimentalOn({ experimentalFeatures: { garminUpdate: false } }, 'garminUpdate')
      ).toBe(false);
      expect(
        isExperimentalOn({ experimentalFeatures: { garminUpdate: true } }, 'garminUpdate')
      ).toBe(true);
      expect(
        isExperimentalOn({ experimentalFeatures: { garminUpdate: true } }, 'climbingBests')
      ).toBe(false);
    });

    it('stores each choice with no master flag', async () => {
      await useDebugStore.getState().setExperimentalFeature('garminUpdate', false);

      expect(setSetting).toHaveBeenLastCalledWith(
        'veloq-experimental',
        JSON.stringify({ features: { garminUpdate: false } })
      );
    });

    it('reads the choices back on launch', async () => {
      stored({ features: { climbingBests: true, junk: 'x' } });
      await initialiseDebugStore();

      expect(useDebugStore.getState().experimentalFeatures).toEqual({ climbingBests: true });
    });

    it('drops the choice of a feature that left the experimental page and rewrites the row', async () => {
      stored({ features: { strengthRecorder: true, efficiencyTrends: true, garminUpdate: true } });
      await initialiseDebugStore();

      expect(useDebugStore.getState().experimentalFeatures).toEqual({ garminUpdate: true });
      expect(setSetting).toHaveBeenLastCalledWith(
        'veloq-experimental',
        JSON.stringify({ features: { garminUpdate: true } })
      );
    });

    it('reads a choice stored under a master that was on as on', async () => {
      stored({ enabled: true, features: { garminUpdate: true, climbingBests: false } });
      await initialiseDebugStore();

      expect(useDebugStore.getState().experimentalFeatures).toEqual({
        garminUpdate: true,
        climbingBests: false,
      });
    });

    it('reads a choice stored under a master that was off as off, and writes the folded form back', async () => {
      stored({ enabled: false, features: { climbingBests: true } });
      await initialiseDebugStore();

      expect(useDebugStore.getState().experimentalFeatures).toEqual({ climbingBests: false });
      expect(setSetting).toHaveBeenCalledWith(
        'veloq-experimental',
        JSON.stringify({ features: { climbingBests: false } })
      );
    });

    it('does not rewrite a row already in the folded form', async () => {
      stored({ features: { climbingBests: true } });
      await initialiseDebugStore();

      expect(setSetting).not.toHaveBeenCalledWith('veloq-experimental', expect.anything());
    });

    it('reads a damaged row as off', async () => {
      (getSetting as jest.Mock).mockResolvedValueOnce(null).mockResolvedValueOnce('{not json');
      await initialiseDebugStore();

      expect(useDebugStore.getState().experimentalFeatures).toEqual({});
      expect(useDebugStore.getState().isLoaded).toBe(true);
    });
  });
});

/**
 * Scenario: the Garmin account is public and the update of intervals.icu rides is
 * experimental. With the experimental choices empty, an intervals.icu, Garmin or
 * files library reaches the connector, and only a demo keeps it behind the switch.
 */
describe('garminAccountShown', () => {
  const off = { experimentalFeatures: {} };
  const on = { experimentalFeatures: { garminUpdate: true } };

  it.each(['oauth', 'apiKey', 'garmin', 'files'] as const)(
    'is true for a %s library with the choices empty',
    (authMethod) => {
      expect(garminAccountShown(off, sourceFor({ authMethod }))).toBe(true);
    }
  );

  it('is true before anyone is signed in, for the first screen', () => {
    expect(garminAccountShown(off, null)).toBe(true);
  });

  it('keeps a demo behind the switch', () => {
    const demo = sourceFor({ authMethod: 'demo' });
    expect(garminAccountShown(off, demo)).toBe(false);
    expect(garminAccountShown(on, demo)).toBe(true);
  });
});

describe('experimentalOnCount', () => {
  it('is zero with no choice made', () => {
    expect(experimentalOnCount({ experimentalFeatures: {} })).toBe(0);
  });

  it('is zero when every choice is off', () => {
    expect(
      experimentalOnCount({
        experimentalFeatures: {
          sectionCorrelations: false,
          garminUpdate: false,
          climbingBests: false,
          gradeAdjusted: false,
        },
      })
    ).toBe(0);
  });

  it('counts the features whose choice is on', () => {
    expect(
      experimentalOnCount({
        experimentalFeatures: { sectionCorrelations: true, climbingBests: true },
      })
    ).toBe(2);
  });
});

describe('the Garmin account with the experimental choices empty', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDebugStore.setState({ experimentalFeatures: {} });
  });

  it.each(['oauth', 'garmin', 'files'] as const)(
    'opens the connector for a %s library and does not leave',
    async (authMethod) => {
      useAuthStore.setState({ authMethod, isDemoMode: false });
      await render(<GarminConnectorScreen />);
      expect(screen.getByTestId('garmin-connector-body')).toBeTruthy();
      expect(goBack).not.toHaveBeenCalled();
    }
  );

  it('shows the offer card to an intervals.icu library', async () => {
    useAuthStore.setState({ authMethod: 'oauth', isDemoMode: false });
    await render(<GarminOfferCard offer={{ count: 3 }} decline={() => {}} />);
    expect(screen.getByTestId('garmin-offer-card')).toBeTruthy();
  });
});
