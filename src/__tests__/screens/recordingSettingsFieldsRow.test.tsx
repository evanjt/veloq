/**
 * Scenario: an athlete who has recorded a GPS sport opens recording settings and reads the
 * data-fields row, which counts the fields chosen for GPS.
 *
 * Expected behaviour: once a GPS sport is recorded the row names that sport beside its count,
 * the same wording the data-fields page uses. With no GPS sport recorded it keeps the mode's
 * wording, since there is no sport to name.
 */
import React from 'react';
import { render, within } from '@testing-library/react-native';

import RecordingSettingsScreen from '@/app/recording-settings';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';

jest.mock('@tanstack/react-query', () => {
  const actual = jest.requireActual('@tanstack/react-query');
  const queryClient = new actual.QueryClient();
  return { ...actual, useQueryClient: () => queryClient };
});
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: { textSecondary: '#888' } }),
  useMetricSystem: () => true,
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: jest.fn(),
  goBack: jest.fn(),
}));
jest.mock('@/features/recording/hooks/usePermissionUpgrade', () => ({
  usePermissionUpgrade: () => ({
    upgradePermissions: jest.fn(),
    isUpgrading: false,
    error: null,
  }),
}));

function fieldsRow(view: ReturnType<typeof render>) {
  return within(view.getByTestId('settings-data-fields-link'));
}

beforeEach(() => {
  useRecordingPreferences.setState({ recordedActivityTypes: [], dataFields: {} });
});

describe('recording settings data-fields row', () => {
  it('names the recorded GPS sport beside its count', async () => {
    useRecordingPreferences.setState({ recordedActivityTypes: ['Run'] });
    const view = await render(<RecordingSettingsScreen />);
    expect(
      fieldsRow(view).getByText(/recording\.fieldsSelectedFor:.*activityTypes\.Run/)
    ).toBeTruthy();
    expect(fieldsRow(view).queryByText(/fieldsSelectedInMode/)).toBeNull();
  });

  vaultIt('keeps the mode wording when no GPS sport is recorded', async () => {
    const view = await render(<RecordingSettingsScreen />);
    expect(fieldsRow(view).getByText(/recording\.fieldsSelectedInMode:/)).toBeTruthy();
    expect(fieldsRow(view).queryByText(/fieldsSelectedFor/)).toBeNull();
  });

  vaultIt('names the first GPS sport recorded when several are', async () => {
    useRecordingPreferences.setState({ recordedActivityTypes: ['Ride', 'Run'] });
    const view = await render(<RecordingSettingsScreen />);
    expect(
      fieldsRow(view).getByText(/recording\.fieldsSelectedFor:.*activityTypes\.Ride/)
    ).toBeTruthy();
    expect(fieldsRow(view).queryByText(/activityTypes\.Run/)).toBeNull();
  });
});
