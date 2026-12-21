/**
 * Scenario: settings list rows drew their own frame, so some lacked the
 * tap-target floor and drew a second chevron or a border of their own. Rows
 * outside the shared Row drew their own chevron at 20, 22 and 24 pt, and rows
 * that run an action wore the chevron that promises another screen.
 *
 * Expected behaviour: each list row renders the shared Row, whose root is at
 * least the tap-target height and has no border. A row that opens another
 * screen draws the shared chevron and nothing else draws one; a row that
 * leaves for a web page draws the open-in-new glyph instead; a row that acts
 * where it stands, above all a destructive one, draws none.
 */

import { Platform } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { CacheManagementPanel } from '@/features/settings/components/CacheManagementPanel';
import { SupportSection } from '@/features/settings/components/SupportSection';
import { useAuthStore } from '@/shared/app/AuthStore';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: jest.fn(),
}));
jest.mock('@/features/routes/hooks/useSectionRescan', () => ({
  useSectionRescan: () => ({
    forceRescan: jest.fn(),
    cancelScan: jest.fn(),
    isScanning: false,
    stillRunning: false,
    result: null,
    failed: false,
    refusal: null,
    clearResult: jest.fn(),
  }),
}));
jest.mock('@/features/settings/components', () => ({
  ...jest.requireActual('@/features/settings/components'),
  BackgroundJobsActivityBar: () => null,
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ cancelQueries: jest.fn(async () => {}), clear: jest.fn() }),
}));

describe('settings list rows', () => {
  it('does not run the clear-cache action in demo mode', async () => {
    const onClearCache = jest.fn();
    const { getByTestId } = await render(
      <CacheManagementPanel isDark={false} isDemoMode onClearCache={onClearCache} />
    );
    await fireEvent.press(getByTestId('settings-clear-cache'));
    expect(onClearCache).not.toHaveBeenCalled();
  });
});

describe('chevrons on the settings screens', () => {
  it('draws the GitHub Sponsors row as the sponsor link, with its trailing icon and no row above it', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    const platform = Platform.OS;
    Platform.OS = 'android';
    const tree = await render(<SupportSection />);
    Platform.OS = platform;
    const sponsor = tree.getByTestId('support-sponsor-button');
    expect(sponsor.findAll((node) => node.props.testID === 'row-external').length).toBeGreaterThan(
      0
    );
    expect(tree.getAllByText('support.sponsorGitHub')).toHaveLength(1);
    expect(
      sponsor.findAll((node) => node.props.children === 'support.sponsorGitHub').length
    ).toBeGreaterThan(0);
  });
});
