import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { typography } from '@/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DeveloperSection } from '@/features/settings/components/DeveloperSection';
import { ExperimentalFeatures } from '@/features/settings/components/ExperimentalFeatures';
import { EXPERIMENTAL_FEATURES } from '@/features/settings/lib/experimentalFeatures';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { navigateTo } from '@/shared/app/navigation';
import { EXPANDABLE_TEXT_LINES } from '@/shared/ui/ExpandableText';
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

  describe('the experimental row in the developer group', () => {
    vaultIt('is there with no taps, and has no master switch', async () => {
      const screen = await render(<DeveloperSection />);
      const row = screen.getByTestId('settings-nav-experimental');
      expect(screen.queryByTestId('settings-experimental-switch')).toBeNull();

      await fireEvent.press(row);
      expect(navigateTo).toHaveBeenCalledWith('/experimental');
    });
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
    vaultIt(
      'opens with a note above the first switch that the features are unfinished previews',
      async () => {
        const screen = await renderPage();

        expect(screen.getByText('t(experimental.previewNote)')).toBeTruthy();
        const tree = JSON.stringify(screen.toJSON());
        expect(tree.indexOf('experimental-preview-note')).toBeGreaterThanOrEqual(0);
        expect(tree.indexOf('experimental-preview-note')).toBeLessThan(
          tree.indexOf(`experimental-switch-${EXPERIMENTAL_FEATURES[0].key}`)
        );
      }
    );

    vaultIt('lists every feature with its blurb and its switch', async () => {
      const screen = await renderPage();

      for (const feature of EXPERIMENTAL_FEATURES) {
        expect(screen.getByText(`t(${feature.titleKey})`)).toBeTruthy();
        expect(screen.getByTestId(`experimental-switch-${feature.key}`)).toBeTruthy();
      }
    });

    vaultIt('clamps each blurb to the expandable passage line count', async () => {
      const screen = await renderPage();

      for (const feature of EXPERIMENTAL_FEATURES) {
        const blurb = screen.getByTestId(`experimental-blurb-${feature.key}-text`);
        expect(blurb.props.children).toBe(`t(${feature.blurbKey})`);
        expect(blurb.props.numberOfLines).toBe(EXPANDABLE_TEXT_LINES);
      }
    });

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

    vaultIt('says so, with no link, for a feature the library has no example of', async () => {
      withEngine({});
      const screen = await renderPage();

      expect(await screen.findByTestId('experimental-no-example-sectionCorrelations')).toBeTruthy();
      expect(screen.queryByTestId('experimental-link-sectionCorrelations')).toBeNull();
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

vaultDescribe('footerDebugSwitch', () => {
  /**
   * Scenario: once unlocked, the debug mode switch on About is a control a screen
   * reader has to name and a tap on its label has to reach.
   *
   * Expected behaviour: it is one switch named by its title, and pressing the row
   * turns debug mode on.
   */

  describe('the debug mode switch', () => {
    beforeEach(() => {
      useDebugStore.setState({ unlocked: true, enabled: false });
    });

    it('is hidden until unlocked', async () => {
      useDebugStore.setState({ unlocked: false, enabled: false });
      const { queryByRole } = await render(<DeveloperSection />);

      expect(queryByRole('switch')).toBeNull();
    });

    it('is named by its title once unlocked', async () => {
      const { getByRole } = await render(<DeveloperSection />);

      const control = getByRole('switch', { name: 't(settings.debugMode)' });
      expect(control.props.accessibilityState).toMatchObject({ checked: false });
    });

    it('turns debug mode on from a press on the row', async () => {
      const { getByRole } = await render(<DeveloperSection />);

      await fireEvent.press(getByRole('switch', { name: 't(settings.debugMode)' }));

      expect(useDebugStore.getState().enabled).toBe(true);
    });
  });
});
