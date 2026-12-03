/**
 * Scenario: recording settings split GPS, auto-pause and upload into three pages
 * of one to three controls each, and repeated the settings index's Sensors row
 * and its Units row.
 *
 * Expected behaviour: the hub is one screen. Its GPS, auto-pause and upload
 * controls sit on it in groups, and it has no Sensors or Units row. Data fields
 * keeps its own page.
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import RecordingSettingsScreen from '@/app/recording-settings';
import { navigateTo } from '@/shared/app/navigation';
import { formatAutoPauseDelay } from '@/features/recording';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());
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
jest.mock('@/features/recording/components/UploadPermissionNotice', () => ({
  UploadPermissionNotice: () => null,
}));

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
