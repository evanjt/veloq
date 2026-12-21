import { render, screen } from '@testing-library/react-native';
import GarminConnectorScreen from '@/app/garmin-connector';
import { GarminOfferCard } from '@/features/settings/components/GarminOfferCard';
import {
  experimentalOnCount,
  garminAccountShown,
  isExperimentalOn,
} from '@/features/settings/lib/experimental';
import { sourceFor } from '@/shared/app/source';
import { useDebugStore, initialiseDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { goBack } from '@/shared/app/navigation';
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

function stored(value: unknown) {
  (getSetting as jest.Mock)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(JSON.stringify(value));
}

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
