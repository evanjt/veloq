import { StyleSheet } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { typography } from '@/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DeveloperSection } from '@/features/settings/components/DeveloperSection';
import { ExperimentalFeatures } from '@/features/settings/components/ExperimentalFeatures';
import { EXPERIMENTAL_FEATURES } from '@/features/settings/lib/experimentalFeatures';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { navigateTo } from '@/shared/app/navigation';
import { settings } from 'veloqrs';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => `t(${key})` }),
}));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => {}),
}));

function withEngine(examples: { sectionCorrelationSectionId?: string }) {
  (settings.getExperimentalExamples as jest.Mock).mockReturnValue(examples);
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ExperimentalFeatures />
    </QueryClientProvider>
  );
}

describe('footerExperimentalSwitch', () => {
  /**
   * Scenario: the settings footer and the experimental page.
   *
   * Expected behaviour: the page row is always shown in the developer group with no master switch,
   * five taps still reveal the debug switch, and the page lists one row per feature with its blurb,
   * its own switch and a link to it.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    withEngine({});
    useDebugStore.setState({ unlocked: false, enabled: false });
    useDebugStore.setState({ experimentalFeatures: {} });
  });

  describe('the crash log rows', () => {
    it.each(['support.shareCrashLog', 'support.viewCrashLog'])(
      'draw %s in the one hub row text style',
      async (key) => {
        const screen = await render(<DeveloperSection />);
        const style = StyleSheet.flatten(screen.getByText(`t(${key})`).props.style);
        expect(style.fontWeight).toBe(typography.body.fontWeight);
        expect(style.fontSize).toBe(typography.body.fontSize);
      }
    );
  });

  describe('the experimental page', () => {
    it('links each feature to the section the engine names, and the Garmin page', async () => {
      withEngine({ sectionCorrelationSectionId: 'sec-corr' });
      const screen = await renderPage();

      await fireEvent.press(await screen.findByTestId('experimental-link-sectionCorrelations'));
      expect(navigateTo).toHaveBeenLastCalledWith('/section/sec-corr');
      await fireEvent.press(screen.getByTestId('experimental-link-garminUpdate'));
      expect(navigateTo).toHaveBeenLastCalledWith('/garmin-connector');
      await fireEvent.press(screen.getByTestId('experimental-link-climbingBests'));
      expect(navigateTo).toHaveBeenLastCalledWith('/best-efforts');
    });

    it('shows every switch off until tapped, and turns one on without touching the others', async () => {
      const screen = await renderPage();
      for (const feature of EXPERIMENTAL_FEATURES) {
        expect(
          screen.getByTestId(`experimental-switch-${feature.key}`).props.accessibilityState.checked
        ).toBe(false);
      }

      await fireEvent.press(screen.getByTestId('experimental-switch-climbingBests'));

      await waitFor(() =>
        expect(useDebugStore.getState().experimentalFeatures).toEqual({ climbingBests: true })
      );
      expect(
        screen.getByTestId('experimental-switch-sectionCorrelations').props.accessibilityState
          .checked
      ).toBe(false);
    });
  });
});
