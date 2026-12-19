import React from 'react';
import { render, waitFor, fireEvent, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DisplaySettings } from '@/features/settings/components/DisplaySettings';
import { MapsSection } from '@/features/settings/components/MapsSection';
import {
  MapPreferencesProvider,
  useMapPreferences,
} from '@/features/settings/stores/MapPreferencesContext';
import { NotificationSection } from '@/features/settings/components/NotificationSection';
import { SummaryCardSection } from '@/features/settings/components/SummaryCardSection';
import { SCREEN_HEADERS } from '@/shared/app/screenHeaders';
import { StyleSheet, Text, type TextStyle, type ViewStyle } from 'react-native';
import SettingsScreen from '@/app/(tabs)/settings';
import { useAuthStore } from '@/shared/app/AuthStore';
import { spacing, colors, darkColors } from '@/theme';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import AboutScreen from '@/app/about';
import {
  FfiProviderState,
  FfiSourceKind,
  type FfiAccountScreenData,
  type FfiProvider,
} from 'veloqrs';
import { accountScreen, provider } from '@/__tests__/__shared__/accountScreen';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

import { holdSources } from '../../../__shared__/librarySources';
jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ isOnline: true, offlineIndicator: 'none' }),
}));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => require('@/__tests__/__shared__/i18nMock').fallbackOrKey(),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(async () => null),
      setSetting: jest.fn(async () => {}),
      removeSetting: jest.fn(async () => {}),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => null),
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/shared/app/useAthlete', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useAthlete', [
    () => ({ useAthlete: () => ({ data: undefined }) }),
    () => ({ useAthlete: () => ({ athlete: null }) }),
  ])
);

jest.mock('@/features/stats', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats', [
    () => ({ usePaceCurve: () => ({ data: undefined }) }),
    () => jest.requireActual('@/features/stats'),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [
      () => jest.requireActual('@/shared/app/navigation'),
      () => ({
        ...jest.requireActual('@/shared/app/navigation'),
        navigateTo: (...a: unknown[]) => mockNavigateTo(...a),
      }),
    ],
    1
  )
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-router',
    [
      () => jest.requireActual('expo-router'),
      () => ({
        ...jest.requireActual('expo-router'),
        useSegments: () => ['settings'],
        // The hub reads the storage total on focus, and no navigator is mounted to focus it.
        useFocusEffect: () => undefined,
        useIsFocused: () => true,
        Stack: require('@/__tests__/__shared__/nativeHeaderStandIn').Stack,
      }),
    ],
    1
  )
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'outdoors', terrain3DMode: 'off' },
        }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage/librarySize', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage/librarySize',
    [
      () => jest.requireActual('@/shared/storage/librarySize'),
      () => ({
        getAppStorageSize: jest.fn().mockResolvedValue(0),
      }),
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
        getLastBackupTimestamp: jest.fn().mockReturnValue(null),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/components/EditScreensRow', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/EditScreensRow',
    [
      () => jest.requireActual('@/features/settings/components/EditScreensRow'),
      () => ({
        EditScreensRow: () => null,
      }),
    ],
    1
  )
);

jest.mock('@/features/settings', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings',
    [
      () => jest.requireActual('@/features/settings'),
      () => ({
        mapsHubSubtitle: () => 'Map style',
        AccountInitials: jest.requireActual('@/features/settings/components/AccountInitials')
          .AccountInitials,
        accountSubtitle: jest.requireActual('@/features/settings/lib/accountSubtitle')
          .accountSubtitle,
        OfflineRow: () => null,
        useMapPreferences: (...args: unknown[]) =>
          jest
            .requireMock('@/features/settings/stores/MapPreferencesContext')
            .useMapPreferences(...args),
        useDashboardPreferences: jest.requireActual(
          '@/features/settings/stores/summaryCardPreferences'
        ).useDashboardPreferences,
        useNotificationPreferences: jest.requireActual(
          '@/features/settings/stores/NotificationPreferencesStore'
        ).useNotificationPreferences,
        useLastBackupTimestamp: () => null,
        useAccountScreen: () => ({ data: mockAccount, reload: () => undefined }),
        useExperimental: (key: string) => mockExperimental[key] === true,
        useAutoBackupEnabled: () => true,
        useBackupPausedForKey: () => false,
        BackgroundJobsHeaderItem: jest.requireActual(
          '@/features/settings/components/BackgroundJobsHeaderItem'
        ).BackgroundJobsHeaderItem,
        EditScreensRow: () => null,
        RemoteLinkHeaderItem: jest.requireActual(
          '@/features/settings/components/RemoteLinkHeaderItem'
        ).RemoteLinkHeaderItem,
        ActivityHistoryRow: () =>
          jest
            .requireActual('react')
            .createElement(jest.requireActual('@/shared/ui/NavRow').NavRow, {
              icon: 'history',
              title: 'settings.activityHistory',
              subtitle: 'Last 90 days',
              onPress: () => {},
              testID: 'settings-nav-sync',
            }),
        RecordingPermissionSection: jest.requireActual(
          '@/features/settings/components/RecordingPermissionSection'
        ).RecordingPermissionSection,
        useAppStorageBytes: jest.requireActual('@/features/settings/hooks/useAppStorageBytes')
          .useAppStorageBytes,
        settingsStyles: jest.requireActual('@/features/settings/components/settingsStyles')
          .settingsStyles,
        SettingsCard: jest.requireActual('@/features/settings/components/SettingsCard')
          .SettingsCard,
        SupportSection: () => null,
        FooterSection: () => null,
        DeveloperSection: () => null,
      }),
      () => ({
        mapsHubSubtitle: () => '',
        AccountInitials: jest.requireActual('@/features/settings/components/AccountInitials')
          .AccountInitials,
        accountSubtitle: jest.requireActual('@/features/settings/lib/accountSubtitle')
          .accountSubtitle,
        OfflineRow: () => null,
        useMapPreferences: (...args: unknown[]) =>
          jest
            .requireMock('@/features/settings/stores/MapPreferencesContext')
            .useMapPreferences(...args),
        useDashboardPreferences: jest.requireActual(
          '@/features/settings/stores/summaryCardPreferences'
        ).useDashboardPreferences,
        useNotificationPreferences: jest.requireActual(
          '@/features/settings/stores/NotificationPreferencesStore'
        ).useNotificationPreferences,
        useLastBackupTimestamp: () => null,
        useAccountScreen: () => ({ data: undefined, reload: () => undefined }),
        useExperimental: () => false,
        useAutoBackupEnabled: () => true,
        useBackupPausedForKey: () => false,
        ActivityHistoryRow: () => null,
        EditScreensRow: () => null,
        BackgroundJobsHeaderItem: jest.requireActual(
          '@/features/settings/components/BackgroundJobsHeaderItem'
        ).BackgroundJobsHeaderItem,
        RemoteLinkHeaderItem: jest.requireActual(
          '@/features/settings/components/RemoteLinkHeaderItem'
        ).RemoteLinkHeaderItem,
        RecordingPermissionSection: () => null,
        useAppStorageBytes: jest.requireActual('@/features/settings/hooks/useAppStorageBytes')
          .useAppStorageBytes,
        settingsStyles: jest.requireActual('@/features/settings/components/settingsStyles')
          .settingsStyles,
        SettingsCard: jest.requireActual('@/features/settings/components/SettingsCard')
          .SettingsCard,
        SupportSection: () => null,
        FooterSection: () => null,
        DataAttribution: jest.requireActual('@/features/settings/components/DataAttribution')
          .DataAttribution,
        DeveloperSection: jest.requireActual('@/features/settings/components/DeveloperSection')
          .DeveloperSection,
      }),
    ],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => {
        const actual = jest.requireActual('@/shared/app');
        return {
          ...actual,
          useTheme: () => ({ ...actual.useTheme(), isDark: mockIsDark }),
          useMetricSystem: () => true,
        };
      },
    ],
    1
  )
);

function LoadedMaps() {
  const { isLoaded } = useMapPreferences();
  return isLoaded ? <MapsSection /> : null;
}

const SPOKES: [route: string, element: () => React.ReactElement][] = [
  [
    'display-settings',
    () => (
      <DisplaySettings
        themePreference="system"
        onThemeChange={jest.fn()}
        unitPreference="metric"
        onUnitChange={jest.fn()}
        formDisplay="auto"
        onFormDisplayChange={jest.fn()}
        computedFigures
        onComputedFiguresChange={jest.fn()}
        profileFormAsPercent={null}
        resolvedUnitSystem={null}
        primarySport="Running"
        onSportChange={jest.fn()}
        language="en-GB"
      />
    ),
  ],
  [
    'map-settings',
    () => (
      <MapPreferencesProvider>
        <LoadedMaps />
      </MapPreferencesProvider>
    ),
  ],
  ['summary-card-settings', () => <SummaryCardSection />],
  ['notification-settings', () => <NotificationSection />],
];

const mockNavigateTo = jest.fn();

let mockAccount: FfiAccountScreenData | undefined;

let mockExperimental: Record<string, boolean> = {};

function inRenderOrder(tree: unknown): string[] {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== 'object') {
      return;
    }
    const el = node as { props?: Record<string, unknown>; children?: unknown };
    const id = el.props?.testID;
    if (typeof id === 'string' && /^settings-(group|nav)-/.test(id)) {
      found.push(id);
    }
    walk(el.children);
  };
  walk(tree);
  return found;
}

let mockIsDark = false;

function headerLook(screen: Awaited<ReturnType<typeof render>>, text: string) {
  // The About hero repeats the app name above its group headings, so the last match is the group's.
  const style = StyleSheet.flatten(
    screen.getAllByRole('header', { name: text }).at(-1)?.props.style
  ) as TextStyle;
  return {
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    letterSpacing: style.letterSpacing,
    lineHeight: style.lineHeight,
    textTransform: style.textTransform,
    color: style.color,
  };
}

function renderDisplay() {
  return render(
    <DisplaySettings
      themePreference="system"
      onThemeChange={jest.fn()}
      unitPreference="metric"
      onUnitChange={jest.fn()}
      formDisplay="auto"
      onFormDisplayChange={jest.fn()}
      computedFigures
      onComputedFiguresChange={jest.fn()}
      profileFormAsPercent={null}
      resolvedUnitSystem={null}
      primarySport="Running"
      onSportChange={jest.fn()}
      language="en-GB"
    />
  );
}

afterAll(settleVariants);

describe('computed figures row', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('expo-router', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/storage/librarySize', 0);
    useVariant('@/features/settings/lib/autobackup', 0);
    useVariant('@/features/settings/components/EditScreensRow', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/shared/app', 0);
  });

  it('keeps the padding of its sibling rows so the label and switch stay off the card edge', () => {
    const { getByTestId } = renderDisplay();
    const target = StyleSheet.flatten(getByTestId('settings-computed-figures').props.style);
    expect(target.paddingLeft).toBe(spacing.md);
  });
});

describe('spokeTitleNotRepeated', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('expo-router', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/storage/librarySize', 0);
    useVariant('@/features/settings/lib/autobackup', 0);
    useVariant('@/features/settings/components/EditScreensRow', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: a settings screen opened under its title, then drew the same words
   * again as the header of its first group, so the athlete read "Display" over
   * "DISPLAY".
   *
   * Expected behaviour: no settings screen's content carries a group header that
   * repeats the title its native header already shows.
   */

  describe('settings screens do not repeat their title', () => {
    it.each(SPOKES)('%s draws no group header equal to its title', async (route, element) => {
      const titleKey = SCREEN_HEADERS[route]?.titleKey;
      expect(titleKey).toBeDefined();

      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const screen = await render(
        <QueryClientProvider client={client}>{element()}</QueryClientProvider>
      );

      await waitFor(() => expect(screen.toJSON()).not.toBeNull());
      const headers = screen.queryAllByRole('header').map((node) => node.props.children);
      expect(headers).not.toContain(titleKey);
    });
  });
});

describe('settings', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/features/stats', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('expo-router', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/shared/storage/librarySize', 1);
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('@/features/settings/components/EditScreensRow', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/shared/app', 1);
  });

  beforeEach(() => holdSources(FfiSourceKind.Intervals));

  describe('settingsHubGrouping', () => {
    beforeAll(() => {
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/features/settings', 1);
      useVariant('@/shared/app', 0);
    });

    /**
     * Scenario: the hub grouped by subsystem, so the heatmap toggle sat under Sync
     * because that is what fetches it, and an athlete looking for it went to Maps.
     *
     * Expected behaviour: the groups name what the athlete is doing, not which
     * subsystem owns the screen, no group holds a single row, and every row
     * previews the state of its spoke so the hub answers "what is this set to"
     * without opening anything. A row is titled as the screen it opens is.
     */

    /**
     * Every group heading and every row, in the order they render. A row placed
     * under the wrong heading moves in this list, which a per-row lookup would
     * not catch.
     */

    describe('Settings hub grouping', () => {
      beforeEach(() => {
        mockAccount = undefined;
        mockExperimental = { garminUpdate: true };
      });

      it('has no Data sources row; the connected accounts live with the account card', async () => {
        const screen = await render(<SettingsScreen />);
        expect(screen.queryByTestId('settings-nav-data-sources')).toBeNull();
      });

      const intervals = provider(FfiSourceKind.Intervals);
      const health = provider(FfiSourceKind.HealthConnect);
      const names = (...held: FfiProvider[]) => held.map((p) => p.labelKey).join(', ');
      const keyOwed = provider(FfiSourceKind.Garmin, { state: FfiProviderState.KeyNeeded.new() });
      it.each([
        ['both connected', [intervals, health], names(intervals, health)],
        ['a Garmin key owed', [intervals, keyOwed], `${keyOwed.labelKey}: garmin.keyNeeded`],
      ])(
        'names the connected accounts on the account card with %s',
        async (_name, providers, expected) => {
          mockAccount = accountScreen([FfiSourceKind.Garmin], providers);
          useAuthStore.setState({ authMethod: 'oauth' });
          const screen = await render(<SettingsScreen />);
          const texts = screen.getByTestId('settings-account-row').findAllByType(Text);
          expect(texts.map((n) => n.props.children)).toContain(expected);
        }
      );

      it('puts the background jobs entry in the title bar, not in the list', async () => {
        const screen = await render(<SettingsScreen />);
        const header = within(screen.getByTestId('native-header-right'));
        expect(header.getByTestId('background-jobs-header-item')).toBeTruthy();
        expect(
          within(screen.getByTestId('settings-scrollview')).queryByTestId(
            'background-jobs-header-item'
          )
        ).toBeNull();
      });

      it('groups the rows by what the athlete is doing', async () => {
        const screen = await render(<SettingsScreen />);

        expect(inRenderOrder(screen.toJSON())).toEqual([
          'settings-group-shows',
          'settings-nav-display',
          'settings-nav-maps',
          'settings-nav-summary-card',
          'settings-group-collects',
          'settings-nav-sync',
          'settings-nav-thresholds',
          'settings-nav-recording',
          'settings-nav-sensors',
          'settings-nav-notifications',
          'settings-group-keeps',
          'settings-nav-detection',
          'settings-nav-backup',
          'settings-nav-linked-devices',
          'settings-nav-import-collection',
          'settings-nav-cache',
        ]);
      });

      it('lists linked devices under Library & backup on a fresh install', async () => {
        mockExperimental = {};
        const screen = await render(<SettingsScreen />);
        expect(inRenderOrder(screen.toJSON()).slice(-5)).toEqual([
          'settings-nav-detection',
          'settings-nav-backup',
          'settings-nav-linked-devices',
          'settings-nav-import-collection',
          'settings-nav-cache',
        ]);
      });

      it('titles every row as the header of the screen it opens', async () => {
        const screen = await render(<SettingsScreen />);
        // The activity history row opens a sheet, which has no screen header to match.
        const rows = inRenderOrder(screen.toJSON()).filter(
          (id) => id.startsWith('settings-nav-') && id !== 'settings-nav-sync'
        );

        const mismatched = rows.flatMap((id) => {
          mockNavigateTo.mockClear();
          const row = screen.getByTestId(id);
          fireEvent.press(row);
          const route = String(mockNavigateTo.mock.calls[0]?.[0]).replace(/^\//, '');
          const rowTitle = row.findAllByType(Text)[0].props.children;
          // The suite's translator answers a bare key with the key itself.
          const headerTitle = SCREEN_HEADERS[route]?.titleKey;
          return rowTitle === headerTitle ? [] : [{ id, rowTitle, headerTitle }];
        });
        expect(mismatched).toEqual([]);
      });

      // Thresholds and import have no state to preview, and a fixed description there truncated
      // beside the title, so those two are drawn bare on purpose. Every other spoke shows its state.
      it('gives every spoke but the two with no state a subtitle, so a new row cannot arrive bare', async () => {
        const screen = await render(<SettingsScreen />);
        const spokes = inRenderOrder(screen.toJSON()).filter((id) =>
          id.startsWith('settings-nav-')
        );

        const bare = spokes.filter((id) => {
          const row = screen.getByTestId(id);
          // A row draws its title a second time in a hidden probe, so count distinct texts.
          const texts = row.findAllByType(Text).map((text) => String(text.props.children));
          return new Set(texts).size < 2;
        });
        expect(bare).toEqual(['settings-nav-thresholds', 'settings-nav-import-collection']);
      });

      it('ends the list at its own spacing, with no tab bar to clear on a stack screen', async () => {
        const screen = await render(<SettingsScreen />);
        const content = screen.getByTestId('settings-scrollview').props.contentContainerStyle;

        expect(StyleSheet.flatten(content).paddingBottom).toBe(spacing.xl);
      });
    });
  });

  describe('settingsSectionHeaders', () => {
    beforeAll(() => {
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/features/settings', 2);
      useVariant('@/shared/app', 1);
    });

    /**
     * Scenario: the settings family drew its group headers several ways, at three
     * sizes and weights, and most of them uppercased the translated string in
     * JavaScript over a style that already uppercases.
     *
     * Expected behaviour: every group header on the hub, About and Recording settings
     * shares one size, weight, tracking and transform, and carries the
     * translation unchanged so case stays presentation. In dark, every Display
     * sub-heading shares one colour and one icon size.
     */

    beforeEach(() => {
      mockIsDark = false;
    });

    /** What makes two headers look the same, read off the rendered heading. */

    describe('settings group headers', () => {
      it('draw one way on every settings-family screen, over the translation unchanged', async () => {
        const looks: { screen: string; header: string; look: ReturnType<typeof headerLook> }[] = [];
        const collect = async (
          name: string,
          screen: Awaited<ReturnType<typeof render>>,
          headers: string[]
        ) => {
          for (const header of headers) {
            looks.push({ screen: name, header, look: headerLook(screen, header) });
          }
          await screen.unmount();
        };

        await collect('hub', await render(<SettingsScreen />), [
          'Appearance',
          'Data & recording',
          'Library & backup',
          'about.developer',
        ]);
        await collect('about', await render(<AboutScreen />), [
          'intervals.icu',
          'Veloq',
          'about.dataAttribution',
        ]);

        expect(looks[0].look.textTransform).toBe('uppercase');
        const odd = looks.filter((l) => JSON.stringify(l.look) !== JSON.stringify(looks[0].look));
        expect(odd).toEqual([]);
      });

      it('give every Display sub-heading one colour and one icon size in dark', async () => {
        mockIsDark = true;
        const screen = await renderDisplay();
        const subHeadings = ['settings.appearance', 'settings.units', 'settings.primarySport'];

        const colours = new Set(
          subHeadings.map(
            (s) => (StyleSheet.flatten(screen.getByText(s).props.style) as TextStyle).color
          )
        );
        expect(colours.size).toBe(1);

        const iconSizes = new Set(
          screen
            .UNSAFE_getAllByType(MaterialCommunityIcons)
            .filter((icon) => ['theme-light-dark', 'ruler', 'run'].includes(icon.props.name))
            .map((icon) => icon.props.size)
        );
        expect(iconSizes.size).toBe(1);
      });
    });

    describe('settings row dividers', () => {
      const dividerLooks = (screen: Awaited<ReturnType<typeof render>>) =>
        screen.getAllByTestId('row-divider').map((d) => {
          const style = StyleSheet.flatten(d.props.style) as ViewStyle;
          return { height: style.height, colour: style.backgroundColor, inset: style.marginLeft };
        });

      it.each([
        ['light', false, colors.border],
        ['dark', true, darkColors.border],
      ])(
        'separate the hub and About rows with one soft hairline past the icon in %s',
        async (_n, isDark, colour) => {
          mockIsDark = isDark;
          const expected = { height: StyleSheet.hairlineWidth, colour, inset: 48 };

          const hub = await render(<SettingsScreen />);
          // Groups of three, four and five rows, Support's two, the footer's three and the developer
          // group's two: one divider per pair.
          expect(dividerLooks(hub)).toEqual(Array(2 + 3 + 4 + 1 + 2 + 1).fill(expected));
          await hub.unmount();

          const about = await render(<AboutScreen />);
          // Three intervals.icu rows and six Veloq rows: one divider between each pair.
          expect(dividerLooks(about)).toEqual(Array(2 + 5).fill(expected));
          await about.unmount();
        }
      );
    });
  });
});
