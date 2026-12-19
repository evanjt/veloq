import React from 'react';
import { FlatList, Platform, ScrollView, StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';

import { settingsStyles } from '@/features/settings/components/settingsStyles';
import { headerLargeTitle } from '@/shared/app/screenHeaders';
import { resetScreenChrome, screenChrome } from '../__shared__/screenChromeHarness';

jest.mock('@tanstack/react-query', () =>
  require('../__shared__/screenChromeHarness').reactQueryMock()
);
jest.mock('@/shared/app', () =>
  require('../__shared__/screenChromeHarness').chromeMock('@/shared/app')
);
jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/screenChromeHarness').chromeMock('@/shared/app/navigation')
);
jest.mock('@/shared/native/engine', () =>
  require('../__shared__/screenChromeHarness').chromeMock('@/shared/native/engine')
);
jest.mock('@/features/routes/hooks/useSectionRescan', () =>
  require('../__shared__/screenChromeHarness').chromeMock(
    '@/features/routes/hooks/useSectionRescan'
  )
);
jest.mock('@/features/settings', () =>
  require('../__shared__/screenChromeHarness').chromeMock('@/features/settings')
);
jest.mock('@/features/settings/components', () =>
  require('../__shared__/screenChromeHarness').chromeMock('@/features/settings/components')
);
jest.mock('@/features/sensors', () =>
  require('../__shared__/screenChromeHarness').chromeMock('@/features/sensors')
);
jest.mock('@/shared/app/useAthlete', () =>
  require('../__shared__/screenChromeHarness').chromeMock('@/shared/app/useAthlete')
);
jest.mock('@/shared/storage/librarySize', () =>
  require('../__shared__/screenChromeHarness').chromeMock('@/shared/storage/librarySize')
);
jest.mock('@/features/routes/hooks/useNamedCorridors', () =>
  require('../__shared__/screenChromeHarness').chromeMock(
    '@/features/routes/hooks/useNamedCorridors'
  )
);
jest.mock('@/features/routes/lib/sectionDisplayNames', () =>
  require('../__shared__/screenChromeHarness').chromeMock(
    '@/features/routes/lib/sectionDisplayNames'
  )
);
jest.mock('@/features/recording/components/PermissionUpgradeBanner', () =>
  require('../__shared__/screenChromeHarness').chromeMock(
    '@/features/recording/components/PermissionUpgradeBanner'
  )
);
jest.mock('@/features/recording/hooks/useRecordingLibrary', () =>
  require('../__shared__/screenChromeHarness').chromeMock(
    '@/features/recording/hooks/useRecordingLibrary'
  )
);

jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

const SELF_PADDED_ROUTES = [
  'detection-settings',
  'recording-settings',
  'recording-data-fields',
  'sensor-settings',
];

// The gap each screen's own content style sets under its last row. A screen drawn through
// `SettingsScreen` keeps the settings column's gap below its last card, and that is all.
const SETTINGS_END_GAP = settingsStyles.scrollContent.paddingBottom;
const OWN_END_GAP: Record<string, number> = {
  'detection-settings': SETTINGS_END_GAP,
  'recording-settings': SETTINGS_END_GAP,
  'recording-data-fields': SETTINGS_END_GAP,
  'sensor-settings': SETTINGS_END_GAP,
};

const LARGE_TITLE_ROUTES = [
  'about',
  'account',
  'backup-history',
  'backup-settings',
  'cache-settings',
  'display-settings',
  'licenses',
  'map-settings',
  'named-corridors',
  'notification-settings',
  'summary-card-settings',
];

// Settings is a tab root, titled through the tab headers, and collapses its title the same way.
const SCROLL_SCREENS = [...LARGE_TITLE_ROUTES, '(tabs)/settings'];

const RECORDINGS_ROUTES = ['recordings/index'];

function renderRoute(route: string) {
  Platform.OS = 'ios';
  const Screen: React.ComponentType = require(`@/app/${route}`).default;
  return render(<Screen />);
}

function expectLargeTitleOnIosOnly(route: string) {
  expect(headerLargeTitle(route, 'ios')).toBe(true);
  expect(headerLargeTitle(route, 'android')).toBe(false);
}

const platformOS = Platform.OS;

afterEach(() => {
  Platform.OS = platformOS;
});

/**
 * Scenario: the settings screens that pad their own scroll content take a collapsing large title on
 * iOS. `contentInsetAdjustmentBehavior: 'automatic'` already adds the home-indicator inset there, so
 * a bottom padding that adds it again leaves a doubled gap under the last row. They are stack
 * screens, where the tab bar does not draw, so there is no bar to clear either.
 *
 * Expected behaviour: rendered on iOS under a bottom safe area, the scroll view lets the system
 * inset its content, and its bottom padding is the gap its own content style sets under the last
 * row, with neither the safe-area inset nor a tab bar added to it.
 */
describe('settings screens that pad their own bottom', () => {
  beforeEach(() => resetScreenChrome('selfPadded'));

  it.each(SELF_PADDED_ROUTES)('%s takes a large title on iOS', (route) => {
    expectLargeTitleOnIosOnly(route);
  });

  it.each(SELF_PADDED_ROUTES)(
    '%s insets the system way and pads nothing for a tab bar',
    async (route) => {
      screenChrome.segments = [route];
      const { UNSAFE_getAllByType } = await renderRoute(route);

      const scroll = UNSAFE_getAllByType(ScrollView)[0];
      expect(scroll.props.contentInsetAdjustmentBehavior).toBe('automatic');
      expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingBottom ?? 0).toBe(
        OWN_END_GAP[route]
      );
    }
  );
});

/**
 * Scenario: the plain list and form screens under the native header take a collapsing large title
 * on iOS, which only holds when each screen's scroll view lets the system inset its content.
 *
 * Expected behaviour: each of these routes sets `largeTitle` in `SCREEN_HEADERS`, and rendered on
 * iOS its first scroll view has `contentInsetAdjustmentBehavior: 'automatic'`.
 */
describe('large-title list and form screens', () => {
  beforeEach(() => resetScreenChrome('largeTitle'));

  it.each(LARGE_TITLE_ROUTES)('%s takes a large title on iOS', (route) => {
    expectLargeTitleOnIosOnly(route);
  });

  it.each(SCROLL_SCREENS)('%s lets the system inset its scroll view on iOS', async (route) => {
    const { UNSAFE_getAllByType } = await renderRoute(route);

    const scroll = UNSAFE_getAllByType(ScrollView)[0];
    expect(scroll.props.contentInsetAdjustmentBehavior).toBe('automatic');
  });
});

/**
 * Scenario: the recordings list sits under a native header that takes a collapsing large title on
 * iOS. `contentInsetAdjustmentBehavior: 'automatic'` adds the home-indicator inset, and the list is
 * a stack screen where the tab bar does not draw.
 *
 * Expected behaviour: rendered on iOS under a bottom safe area, the list lets the system inset its
 * content and adds no bottom padding of its own.
 */
describe('recordings list', () => {
  beforeEach(() => {
    resetScreenChrome('recordings');
    screenChrome.segments = ['recordings'];
  });

  it.each(RECORDINGS_ROUTES)('takes a large title on iOS', (route) => {
    expectLargeTitleOnIosOnly(route);
  });

  it.each(RECORDINGS_ROUTES)(
    'insets the system way and pads nothing for a tab bar',
    async (route) => {
      const { UNSAFE_getByType } = await renderRoute(route);

      const list = UNSAFE_getByType(FlatList);
      expect(list.props.contentInsetAdjustmentBehavior).toBe('automatic');
      expect(StyleSheet.flatten(list.props.contentContainerStyle).paddingBottom).toBe(0);
    }
  );
});
