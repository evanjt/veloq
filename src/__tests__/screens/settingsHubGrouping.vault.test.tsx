/**
 * Scenario: the hub grouped by subsystem, so the heatmap toggle sat under Sync
 * because that is what fetches it, and an athlete looking for it went to Maps.
 *
 * Expected behaviour: the groups name what the athlete is doing, not which
 * subsystem owns the screen, no group holds a single row, and every row
 * previews the state of its spoke so the hub answers "what is this set to"
 * without opening anything. A row is titled as the screen it opens is.
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import { useAuthStore } from '@/shared/app/AuthStore';
import { SCREEN_HEADERS } from '@/shared/app/screenHeaders';
import { spacing } from '@/theme';

const mockNavigateTo = jest.fn();
let mockGarminState: 'connected' | 'keyNeeded' | 'off' | null = null;
let mockExperimental: Record<string, boolean> = {};
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (...a: unknown[]) => mockNavigateTo(...a),
}));

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useSegments: () => ['settings'],
  Stack: require('../__shared__/nativeHeaderStandIn').Stack,
}));

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { defaultStyle: 'outdoors', terrain3DMode: 'off' },
  }),
}));

jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ athlete: null }) }));

jest.mock('@/shared/storage/gpsStorage', () => ({
  getAppStorageSize: jest.fn().mockResolvedValue(0),
}));

jest.mock('@/features/settings/lib/autobackup', () => ({
  getLastBackupTimestamp: jest.fn().mockReturnValue(null),
}));

jest.mock('@/features/settings/components/EditScreensRow', () => ({
  EditScreensRow: () => null,
}));
jest.mock('@/features/settings', () => ({
  mapsHubSubtitle: () => 'Map style',
  OfflineRow: () => null,
  useMapPreferences: (...args: unknown[]) =>
    jest.requireMock('@/features/settings/stores/MapPreferencesContext').useMapPreferences(...args),
  useDashboardPreferences: jest.requireActual('@/features/settings/stores/summaryCardPreferences')
    .useDashboardPreferences,
  useNotificationPreferences: jest.requireActual(
    '@/features/settings/stores/NotificationPreferencesStore'
  ).useNotificationPreferences,
  useLastBackupTimestamp: () => null,
  useGarminConnectorState: () => mockGarminState,
  useExperimental: (key: string) => mockExperimental[key] === true,
  useAutoBackupEnabled: () => true,
  useBackupPausedForKey: () => false,
  BackgroundJobsHeaderItem: jest.requireActual(
    '@/features/settings/components/BackgroundJobsHeaderItem'
  ).BackgroundJobsHeaderItem,
  EditScreensRow: () => null,
  RemoteLinkHeaderItem: jest.requireActual('@/features/settings/components/RemoteLinkHeaderItem')
    .RemoteLinkHeaderItem,
  ActivityHistoryRow: () =>
    jest.requireActual('react').createElement(jest.requireActual('@/shared/ui/NavRow').NavRow, {
      icon: 'history',
      title: 'settings.activityHistory',
      subtitle: 'Last 90 days',
      onPress: () => {},
      testID: 'settings-nav-sync',
    }),
  RecordingPermissionSection: jest.requireActual(
    '@/features/settings/components/RecordingPermissionSection'
  ).RecordingPermissionSection,
  settingsStyles: jest.requireActual('@/features/settings/components/settingsStyles')
    .settingsStyles,
  SettingsCard: jest.requireActual('@/features/settings/components/SettingsCard').SettingsCard,
  SupportSection: () => null,
  FooterSection: () => null,
}));

/**
 * Every group heading and every row, in the order they render. A row placed
 * under the wrong heading moves in this list, which a per-row lookup would
 * not catch.
 */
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

describe('Settings hub grouping', () => {
  beforeEach(() => {
    mockGarminState = null;
    mockExperimental = { garminUpdate: true };
  });

  it('has no Data sources row; the connected accounts live with the account card', async () => {
    const screen = await render(<SettingsScreen />);
    expect(screen.queryByTestId('settings-nav-data-sources')).toBeNull();
  });

  it.each([
    ['connected', 'settings.authOAuth, garmin.title'],
    ['keyNeeded', 'settings.authOAuth, garmin.title: garmin.keyNeeded'],
    ['off', 'settings.authOAuth'],
  ] as const)(
    'names the connected accounts on the account card when Garmin is %s',
    async (state, expected) => {
      mockGarminState = state;
      useAuthStore.setState({ authMethod: 'oauth' });
      const screen = await render(<SettingsScreen />);
      const texts = screen.getByTestId('settings-account-row').findAllByType(Text);
      expect(texts.map((n) => n.props.children)).toContain(expected);
    }
  );

  it('names only the sign-in while the Garmin experimental switch is off', async () => {
    mockGarminState = 'connected';
    mockExperimental = {};
    useAuthStore.setState({ authMethod: 'oauth' });
    const screen = await render(<SettingsScreen />);
    const texts = screen.getByTestId('settings-account-row').findAllByType(Text);
    expect(texts.map((n) => n.props.children)).toContain('settings.authOAuth');
    expect(texts.map((n) => n.props.children)).not.toContain('settings.authOAuth, garmin.title');
  });

  it('puts the background jobs entry in the title bar, not in the list', async () => {
    const screen = await render(<SettingsScreen />);
    const header = within(screen.getByTestId('native-header-right'));
    expect(header.getByTestId('background-jobs-header-item')).toBeTruthy();
    expect(
      within(screen.getByTestId('settings-scrollview')).queryByTestId('background-jobs-header-item')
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
      'settings-nav-import-collection',
      'settings-nav-cache',
    ]);
  });

  it('lists linked devices under Library & backup only while its switch is on', async () => {
    const off = await render(<SettingsScreen />);
    expect(off.queryByTestId('settings-nav-linked-devices')).toBeNull();
    await off.unmount();

    mockExperimental = { garminUpdate: true, remoteLink: true };
    const on = await render(<SettingsScreen />);
    expect(inRenderOrder(on.toJSON()).slice(-5)).toEqual([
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

  it('gives every spoke a subtitle, so a new row cannot arrive bare', async () => {
    const screen = await render(<SettingsScreen />);
    const spokes = inRenderOrder(screen.toJSON()).filter((id) => id.startsWith('settings-nav-'));

    const bare = spokes.filter((id) => {
      const row = screen.getByTestId(id);
      return row.findAllByType(Text).length < 2;
    });
    expect(bare).toEqual([]);
  });

  it('ends the list at its own spacing, with no tab bar to clear on a stack screen', async () => {
    const screen = await render(<SettingsScreen />);
    const content = screen.getByTestId('settings-scrollview').props.contentContainerStyle;

    expect(StyleSheet.flatten(content).paddingBottom).toBe(spacing.xl);
  });
});
