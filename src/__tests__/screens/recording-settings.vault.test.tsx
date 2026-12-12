// Mock split: @/shared/ui, expo-router and the recording stores differ at load from the variants recording-settings.test.tsx already switches between
import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import RecordingSettingsScreen from '@/app/recording-settings';
import { navigateTo } from '@/shared/app/navigation';
import { formatAutoPauseDelay } from '@/features/recording';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').fallbackOrKey(),
    () => require('../__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: { textSecondary: '#888' } }),
  useMetricSystem: () => true,
}));

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/features/recording/components/UploadPermissionNotice', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/UploadPermissionNotice',
    [
      () => ({
        UploadPermissionNotice: () => null,
      }),
      () => jest.requireActual('@/features/recording/components/UploadPermissionNotice'),
    ]
  )
);

jest.mock('@tanstack/react-query', () =>
  require('../__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => jest.requireActual('@tanstack/react-query'),
    () => {
      const actual = jest.requireActual('@tanstack/react-query');
      const queryClient = new actual.QueryClient();
      return { ...actual, useQueryClient: () => queryClient };
    },
  ])
);

const go = navigateTo as jest.MockedFunction<typeof navigateTo>;

const INLINE_CONTROLS = [
  'settings-gps-mode-high',
  'settings-accuracy-filter-value',
  'settings-keep-awake',
  'settings-auto-pause',
  'settings-auto-pause-delay-value',
  'settings-threshold-cycling',
  'settings-auto-upload',
  'settings-strength-summary',
];

afterAll(settleVariants);

describe('recordingSettingsHub', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/features/recording/components/UploadPermissionNotice', 0);
    useVariant('@tanstack/react-query', 0);
  });

  /**
   * Scenario: recording settings split GPS, auto-pause and upload into three pages
   * of one to three controls each, and repeated the settings index's Sensors row
   * and its Units row.
   *
   * Expected behaviour: the hub is one screen. Its GPS, auto-pause and upload
   * controls sit on it in groups, and it has no Sensors or Units row. Data fields
   * keeps its own page.
   */

  beforeEach(() => {
    go.mockClear();
    useRecordingPreferences.setState({
      autoPauseEnabled: true,
      autoPauseDurationMs: 3000,
      autoUploadEnabled: true,
      gpsAccuracyMode: 'high',
      keepAwakeEnabled: true,
    });
  });

  describe('recording settings hub', () => {
    it('has no Sensors or Units row', async () => {
      const view = await render(<RecordingSettingsScreen />);
      expect(view.queryByTestId('settings-sensors-link')).toBeNull();
      expect(view.queryByTestId('settings-units-link')).toBeNull();
    });

    it.each(INLINE_CONTROLS)('shows %s on the hub itself', async (testID) => {
      const view = await render(<RecordingSettingsScreen />);
      expect(view.getByTestId(testID)).toBeTruthy();
    });

    it('opens data fields on its own page', async () => {
      const view = await render(<RecordingSettingsScreen />);
      fireEvent.press(view.getByTestId('settings-data-fields-link'));
      expect(go).toHaveBeenCalledWith('/recording-data-fields');
    });

    it('formats the auto-pause delay in one place', () => {
      expect(formatAutoPauseDelay(3000, 'seconds')).toBe('3.0 seconds');
    });
  });
});

describe('recordingSettingsThresholdLabels', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/recording/components/UploadPermissionNotice', 1);
    useVariant('@tanstack/react-query', 1);
  });

  /**
   * Scenario: the auto-pause threshold list in recording settings.
   *
   * Expected behaviour: the third row, which the recorder applies to every sport
   * outside cycling and running, is labelled through a locale key rather than
   * the literal "Walking".
   */

  describe('recording settings threshold labels', () => {
    it('labels the catch-all row as walking and every other sport', async () => {
      const { getByTestId } = await render(<RecordingSettingsScreen />);
      const row = getByTestId('settings-threshold-walking');
      expect(within(row).queryByText('recording.settingsAutoPauseWalkingAndOther')).not.toBeNull();
    });

    it('names both accuracy filter controls', async () => {
      const { getByRole, getByTestId } = await render(<RecordingSettingsScreen />);
      expect(getByRole('button', { name: 'recording.accuracyFilterDecrease' })).toBe(
        getByTestId('settings-accuracy-filter-minus')
      );
      expect(getByRole('button', { name: 'recording.accuracyFilterIncrease' })).toBe(
        getByTestId('settings-accuracy-filter-plus')
      );
    });

    it('names every switch by the label beside it', async () => {
      const hub = await render(<RecordingSettingsScreen />);
      for (const name of [
        'recording.keepAwake',
        'recording.settingsAutoPause',
        'recording.autoUpload',
        'recording.strengthSummary',
      ]) {
        expect(hub.getByRole('switch', { name })).toBeTruthy();
      }
    });
  });
});
