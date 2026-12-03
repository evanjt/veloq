/**
 * Scenario: the settings index carried the developer tools beside the athlete's
 * own settings: Experimental, the Debug switch, the developer dashboard, the
 * crash log, and the version line that unlocks them.
 *
 * Expected behaviour: the index holds none of these rows, and About holds all of them.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import AboutScreen from '@/app/about';
import { FooterSection } from '@/features/settings/components/FooterSection';
import { SupportSection } from '@/features/settings/components/SupportSection';
import { useDebugStore } from '@/features/settings/stores/DebugStore';

const DEVELOPER_IDS = [
  'settings-version-text',
  'settings-experimental-dashboard-link',
  'settings-debug-switch',
  'settings-developer-dashboard-link',
  'support-crash-log',
];

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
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
