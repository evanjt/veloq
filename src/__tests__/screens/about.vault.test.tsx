import React from 'react';
import { Image } from 'react-native';
import { act, render, fireEvent } from '@testing-library/react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import AboutScreen from '@/app/about';
import { DataAttribution } from '@/features/settings';
import { openExternal } from '@/shared/app/openExternal';
import { VELOQ_TERMS_URL } from '@/shared/app/supportLinks';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { FooterSection } from '@/features/settings/components/FooterSection';
import { SupportSection } from '@/features/settings/components/SupportSection';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@/shared/app/openExternal', () => ({ openExternal: jest.fn() }));
jest.mock('expo-constants', () => ({
  ...jest.requireActual('expo-constants'),
  __esModule: true,
  default: {
    get expoConfig() {
      return mockExpoConfig;
    },
  },
}));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => {}),
}));
jest.mock('react-native-iap', () => ({
  useIAP: () => ({
    connected: false,
    products: [],
    fetchProducts: jest.fn(),
    requestPurchase: jest.fn(),
    finishTransaction: jest.fn(),
  }),
  getAvailablePurchases: jest.fn(async () => []),
  ErrorCode: {},
}));

const appIcon = require('../../assets/icon.png');

const mockExpoConfig: { version: string; extra: Record<string, unknown> } = {
  version: '0.9.3',
  extra: {},
};

const DEVELOPER_IDS = [
  'settings-version-text',
  'settings-experimental-dashboard-link',
  'settings-debug-switch',
  'settings-developer-dashboard-link',
  'support-crash-log',
];

/**
 * Scenario: About drew a generic glyph on a tint where the app icon belongs,
 * and hand-built its own copy of the data attribution block.
 *
 * Expected behaviour: About shows the app icon asset itself and mounts the one
 * attribution component.
 */
describe('aboutAppIconAndAttribution', () => {
  describe('the About header', () => {
    it('shows the app icon asset rather than a glyph', async () => {
      const screen = await render(<AboutScreen />);
      const glyphs = screen.UNSAFE_queryAllByType(MaterialCommunityIcons);
      expect(glyphs.filter((g) => g.props.name === 'bike-fast')).toHaveLength(0);
      const images = screen.UNSAFE_queryAllByType(Image);
      expect(images.some((i) => i.props.source === appIcon)).toBe(true);
    });
  });

  describe('the data attribution block', () => {
    beforeEach(() => {
      useAuthStore.setState({ authMethod: 'oauth', isAuthenticated: true, athleteId: 'i1' });
    });
    afterEach(() => {
      useAuthStore.setState({ authMethod: null, isAuthenticated: false, athleteId: null });
    });

    it('is the one component on About', async () => {
      const screen = await render(<AboutScreen />);
      expect(screen.UNSAFE_queryAllByType(DataAttribution)).toHaveLength(1);
    });
  });
});

/**
 * Scenario: an athlete whose library is filled from files, with no intervals.icu
 * account, opens About. It still listed the intervals.icu links and named four
 * platforms, two of which Veloq never connects to.
 *
 * Expected behaviour: About shows the intervals.icu group and the data attribution
 * only while an intervals.icu account is connected, and the attribution names no
 * platform. An intervals.icu library keeps both.
 */
describe('About by the intervals.icu account the library holds', () => {
  afterEach(() => {
    useAuthStore.setState({ authMethod: null, isAuthenticated: false, athleteId: null });
  });

  it('shows no intervals.icu group and no data attribution to a files library', async () => {
    useAuthStore.setState({ authMethod: 'files', isAuthenticated: true, athleteId: null });
    const { queryByTestId, queryByText, UNSAFE_queryAllByType } = await render(<AboutScreen />);
    expect(queryByText('intervals.icu')).toBeNull();
    expect(queryByTestId('about-link-privacy')).toBeNull();
    expect(queryByTestId('about-link-terms')).toBeNull();
    expect(queryByTestId('about-link-api-terms')).toBeNull();
    expect(UNSAFE_queryAllByType(DataAttribution)).toHaveLength(0);
  });

  it('keeps the intervals.icu group for an OAuth session', async () => {
    useAuthStore.setState({ authMethod: 'oauth', isAuthenticated: true, athleteId: 'i1' });
    const { getByTestId, getByText } = await render(<AboutScreen />);
    expect(getByText('intervals.icu')).toBeTruthy();
    expect(getByTestId('about-link-privacy')).toBeTruthy();
  });
});

describe('the data attribution names no platform', () => {
  it('names only the trademark line, with no product list', async () => {
    const { queryByText } = await render(<DataAttribution />);
    for (const platform of ['Garmin', 'Strava', 'Polar', 'Wahoo']) {
      expect(queryByText(platform)).toBeNull();
    }
  });
});

/**
 * Scenario: About printed the terms text beside the link to the terms page, and
 * a map-data credit that the Licences screen lists in full from one source table.
 *
 * Expected behaviour: About prints neither the terms text nor the map credit, and
 * its link to the website's terms page opens the one terms URL.
 */
describe('the About terms and map credit', () => {
  it('prints no terms card and no map-data credit', async () => {
    const { queryByTestId, queryByText } = await render(<AboutScreen />);
    expect(queryByTestId('about-terms')).toBeNull();
    expect(queryByText('about.termsTitle')).toBeNull();
    expect(queryByText('about.terms')).toBeNull();
    expect(queryByText('about.mapAttribution')).toBeNull();
    expect(queryByText('about.mapData')).toBeNull();
  });

  it('opens the website terms page through the one terms URL', async () => {
    const { getByTestId } = await render(<AboutScreen />);
    fireEvent.press(getByTestId('about-link-veloq-terms'));
    expect(openExternal).toHaveBeenCalledWith(VELOQ_TERMS_URL);
  });
});

/**
 * Scenario: About showed the version alone while the settings footer named
 * the commit, so the two screens described one build differently.
 *
 * Expected behaviour: About carries the version line, with the commit when the build has one,
 * and five taps on it unlock the developer rows.
 */
describe('the About version line', () => {
  it('names the commit the build was made from', async () => {
    mockExpoConfig.extra = { buildCommit: 'c0ffee123' };
    const { getByText } = await render(<AboutScreen />);
    expect(getByText(/0\.9\.3 \(c0ffee123\)/)).toBeTruthy();
  });

  it('names the whole version line to a screen reader', async () => {
    mockExpoConfig.extra = { buildCommit: 'a8f276dff' };
    const { getByRole } = await render(<AboutScreen />);
    expect(getByRole('button', { name: /0\.9\.3/ }).props.accessibilityLabel).toBe(
      'about.version 0.9.3 (a8f276dff)'
    );
  });

  it('unlocks the debug switch after five taps and not four', async () => {
    useDebugStore.setState({ unlocked: false, enabled: false });
    mockExpoConfig.extra = {};
    const { getByRole, queryByTestId } = await render(<AboutScreen />);
    const version = getByRole('button', { name: /0\.9\.3/ });

    for (let i = 0; i < 4; i++) await fireEvent.press(version);
    expect(queryByTestId('settings-debug-switch')).toBeNull();

    await fireEvent.press(version);
    expect(queryByTestId('settings-debug-switch')).toBeTruthy();
  });

  it('unlocks when each tap follows the last by a UI-driver gap of 4.4 seconds', async () => {
    jest.useFakeTimers();
    try {
      useDebugStore.setState({ unlocked: false, enabled: false });
      mockExpoConfig.extra = {};
      const { getByRole, queryByTestId } = await render(<AboutScreen />);
      const version = getByRole('button', { name: /0\.9\.3/ });

      for (let i = 0; i < 5; i++) {
        await fireEvent.press(version);
        await act(async () => {
          jest.advanceTimersByTime(4400);
        });
      }
      expect(queryByTestId('settings-debug-switch')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('is the version alone when the build carries no stamp', async () => {
    mockExpoConfig.extra = {};
    const { getByText, queryByText } = await render(<AboutScreen />);
    expect(getByText(/0\.9\.3/)).toBeTruthy();
    expect(queryByText(/0\.9\.3 \(/)).toBeNull();
  });
});

/**
 * Scenario: the settings index carried the developer tools beside the athlete's
 * own settings: Experimental, the Debug switch, the developer dashboard, the
 * crash log, and the version line that unlocks them.
 *
 * Expected behaviour: the index holds none of these rows, and About holds all of them.
 */
describe('developer tools', () => {
  beforeEach(() => {
    useDebugStore.setState({ unlocked: true, enabled: true });
  });

  it('are absent from the settings index', async () => {
    const index = await render(
      <>
        <FooterSection />
        <SupportSection />
      </>
    );

    for (const testID of DEVELOPER_IDS) {
      expect(index.queryByTestId(testID)).toBeNull();
    }
  });

  it('sit on About', async () => {
    const about = await render(<AboutScreen />);

    for (const testID of DEVELOPER_IDS) {
      expect(about.getByTestId(testID)).toBeTruthy();
    }
  });
});
