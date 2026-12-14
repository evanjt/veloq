import React from 'react';
import { render, within, fireEvent, act, waitFor } from '@testing-library/react-native';
import RecordingSettingsScreen from '@/app/recording-settings';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { KM_TO_MI, M_TO_FT } from '@/shared/format/format';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@tanstack/react-query', () =>
  require('../__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => {
      const actual = jest.requireActual('@tanstack/react-query');
      const queryClient = new actual.QueryClient();
      return { ...actual, useQueryClient: () => queryClient };
    },
    () => jest.requireActual('@tanstack/react-query'),
  ])
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub').withOverrides(),
    () => require('../__shared__/veloqrsStub'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').keysWithValues(),
    () => require('../__shared__/i18nMock').fallbackOrKey(),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false, colors: { textSecondary: '#888' } }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: false, colors: { textSecondary: '#888' } }),
      useMetricSystem: () => mockIsMetric,
    }),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({
      navigateTo: jest.fn(),
      goBack: jest.fn(),
    }),
    () => ({ navigateTo: jest.fn() }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/features/recording/hooks/usePermissionUpgrade', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/hooks/usePermissionUpgrade',
    [
      () => ({
        usePermissionUpgrade: () => ({
          upgradePermissions: jest.fn(),
          isUpgrading: false,
          error: null,
        }),
      }),
      () => jest.requireActual('@/features/recording/hooks/usePermissionUpgrade'),
      () => ({
        usePermissionUpgrade: () => ({
          upgradePermissions: mockUpgradePermissions,
          isUpgrading: false,
          error: null,
        }),
      }),
    ]
  )
);

jest.mock('@/features/recording', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording', [
    () => jest.requireActual('@/features/recording'),
    () => ({
      useRecordingPreferences: Object.assign(
        (select: (s: unknown) => unknown) =>
          select({
            autoUploadEnabled: true,
            autoPauseEnabled: false,
            keepAwakeEnabled: true,
            gpsAccuracyMode: 'high',
            accuracyRejectThreshold: 20,
            dataFields: {},
            recordedActivityTypes: [],
          }),
        { getState: () => ({ setAutoUpload: jest.fn() }) }
      ),
      UploadPermissionNotice: () => null,
      fieldsForMode: () => [],
      latestSportInMode: () => 'running',
      MAX_DATA_FIELDS: 6,
      formatAutoPauseDelay: (ms: number) => String(ms),
      ACCURACY_REJECT_BOUNDS_M: { min: 0, max: 100 },
      AUTO_PAUSE_DURATION_BOUNDS_MS: { min: 1000, max: 10000 },
      AUTO_PAUSE_THRESHOLD_BOUNDS_KMH: { min: 0.5, max: 10 },
    }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants('@/shared/storage', [
    () => jest.requireActual('@/shared/storage'),
    () => ({
      getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
      setSetting: jest.fn(async (key: string, value: string) => {
        mockSettings.set(key, value);
      }),
    }),
  ])
);

function fieldsRow(view: ReturnType<typeof render>) {
  return within(view.getByTestId('settings-data-fields-link'));
}

let mockIsMetric = true;

function disabled(node: { props: { accessibilityState?: { disabled?: boolean } } }) {
  return node.props.accessibilityState?.disabled === true;
}

const mockUpgradePermissions = jest.fn();

const mockSettings = new Map<string, string>();

afterAll(settleVariants);

describe('recordingSettingsFieldsRow', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: an athlete who has recorded a GPS sport opens recording settings and reads the
   * data-fields row, which counts the fields chosen for GPS.
   *
   * Expected behaviour: once a GPS sport is recorded the row names that sport beside its count,
   * the same wording the data-fields page uses. With no GPS sport recorded it keeps the mode's
   * wording, since there is no sport to name.
   */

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
});

describe('recordingSettingsSteppers', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 1);
    useVariant('@/features/recording', 0);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: an athlete adjusts the accuracy filter, the auto-pause delay and the per-sport
   * auto-pause thresholds in recording settings, on metric or imperial units, by touch or with a
   * screen reader.
   *
   * Expected behaviour: each row is one adjustable element reading its value in the athlete's unit,
   * its minus and plus are disabled at the row's bounds, and a press steps a whole unit of the
   * displayed system (15 ft, 0.5 mph) while the store keeps metres and km/h.
   */

  beforeEach(() => {
    mockIsMetric = true;
    useRecordingPreferences.setState({
      autoPauseEnabled: true,
      accuracyRejectThreshold: 50,
      autoPauseDurationMs: 5000,
      autoPauseThresholds: { cycling: 2, running: 1, walking: 0.5 },
    });
  });

  describe('recording settings steppers', () => {
    vaultIt(
      'exposes the accuracy filter at its ceiling as one adjustable element with plus disabled',
      async () => {
        useRecordingPreferences.setState({ accuracyRejectThreshold: 100 });
        const view = await render(<RecordingSettingsScreen />);
        const stepper = view.getByTestId('settings-accuracy-filter-value');
        expect(stepper.props.accessibilityRole).toBe('adjustable');
        expect(stepper.props.accessibilityLabel).toBe('Accuracy filter');
        expect(stepper.props.accessibilityValue).toEqual({ text: '100 m' });
        expect(disabled(view.getByTestId('settings-accuracy-filter-plus'))).toBe(true);
        expect(disabled(view.getByTestId('settings-accuracy-filter-minus'))).toBe(false);
      }
    );

    vaultIt('gives every stepper row exactly one adjustable element', async () => {
      const view = await render(<RecordingSettingsScreen />);
      expect(view.getAllByRole('adjustable')).toHaveLength(5);
    });

    vaultIt('disables minus on the accuracy filter at its floor', async () => {
      useRecordingPreferences.setState({ accuracyRejectThreshold: 10 });
      const view = await render(<RecordingSettingsScreen />);
      expect(disabled(view.getByTestId('settings-accuracy-filter-minus'))).toBe(true);
      await fireEvent.press(view.getByTestId('settings-accuracy-filter-minus'));
      expect(useRecordingPreferences.getState().accuracyRejectThreshold).toBe(10);
    });

    vaultIt('disables the auto-pause delay at both ends', async () => {
      useRecordingPreferences.setState({ autoPauseDurationMs: 10_000 });
      const top = await render(<RecordingSettingsScreen />);
      expect(disabled(top.getByTestId('settings-auto-pause-delay-plus'))).toBe(true);
      await top.unmount();

      useRecordingPreferences.setState({ autoPauseDurationMs: 1000 });
      const bottom = await render(<RecordingSettingsScreen />);
      expect(disabled(bottom.getByTestId('settings-auto-pause-delay-minus'))).toBe(true);
    });

    vaultIt('disables a sport threshold at its ceiling', async () => {
      useRecordingPreferences.setState({
        autoPauseThresholds: { cycling: 10, running: 1, walking: 0.5 },
      });
      const view = await render(<RecordingSettingsScreen />);
      expect(disabled(view.getByTestId('settings-threshold-cycling-plus'))).toBe(true);
      expect(disabled(view.getByTestId('settings-threshold-walking-minus'))).toBe(true);
    });

    it('steps metric rows by 5 m, 0.5 s and 0.5 km/h', async () => {
      const view = await render(<RecordingSettingsScreen />);
      await fireEvent.press(view.getByTestId('settings-accuracy-filter-plus'));
      await fireEvent.press(view.getByTestId('settings-auto-pause-delay-minus'));
      await fireEvent.press(view.getByTestId('settings-threshold-cycling-plus'));
      const state = useRecordingPreferences.getState();
      expect(state.accuracyRejectThreshold).toBe(55);
      expect(state.autoPauseDurationMs).toBe(4500);
      expect(state.autoPauseThresholds.cycling).toBe(2.5);
      expect(view.getByTestId('settings-accuracy-filter-value').props.accessibilityValue).toEqual({
        text: '55 m',
      });
    });

    it('steps the accuracy filter by 15 ft for an imperial athlete and stores metres', async () => {
      mockIsMetric = false;
      useRecordingPreferences.setState({ accuracyRejectThreshold: 45 / M_TO_FT });
      const view = await render(<RecordingSettingsScreen />);
      const stepper = () => view.getByTestId('settings-accuracy-filter-value');
      expect(stepper().props.accessibilityValue).toEqual({ text: '45 ft' });

      await fireEvent.press(view.getByTestId('settings-accuracy-filter-plus'));
      expect(stepper().props.accessibilityValue).toEqual({ text: '60 ft' });
      expect(useRecordingPreferences.getState().accuracyRejectThreshold).toBeCloseTo(
        60 / M_TO_FT,
        9
      );

      await fireEvent(stepper(), 'accessibilityAction', {
        nativeEvent: { actionName: 'increment' },
      });
      expect(stepper().props.accessibilityValue).toEqual({ text: '75 ft' });
    });

    it('steps a sport threshold by 0.5 mph for an imperial athlete and stores km/h', async () => {
      mockIsMetric = false;
      const view = await render(<RecordingSettingsScreen />);
      const stepper = () => view.getByTestId('settings-threshold-cycling-value');
      expect(stepper().props.accessibilityValue).toEqual({ text: '1.2 mph' });

      await fireEvent.press(view.getByTestId('settings-threshold-cycling-plus'));
      expect(stepper().props.accessibilityValue).toEqual({ text: '1.5 mph' });
      expect(useRecordingPreferences.getState().autoPauseThresholds.cycling).toBeCloseTo(
        1.5 / KM_TO_MI,
        9
      );

      await fireEvent.press(view.getByTestId('settings-threshold-cycling-plus'));
      expect(stepper().props.accessibilityValue).toEqual({ text: '2.0 mph' });
    });
  });
});

describe('recordingSettingsUnits', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 1);
    useVariant('@/features/recording', 0);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: an athlete on imperial units opens recording settings.
   *
   * Expected behaviour: the accuracy filter and the auto-pause thresholds read
   * in feet and mph, while the stored values stay metric.
   */

  beforeEach(() => {
    useRecordingPreferences.setState({
      autoPauseEnabled: true,
      accuracyRejectThreshold: 50,
      autoPauseThresholds: { cycling: 2, running: 1, walking: 0.5 },
    });
  });

  describe('recording settings units', () => {
    it('reads metric by default', async () => {
      mockIsMetric = true;
      const { queryByText } = await render(<RecordingSettingsScreen />);
      expect(queryByText('50 m')).not.toBeNull();
      expect(queryByText('2.0 km/h')).not.toBeNull();
    });

    it('reads feet and mph when the preference is imperial', async () => {
      mockIsMetric = false;
      const { queryByText } = await render(<RecordingSettingsScreen />);
      expect(queryByText('164 ft')).not.toBeNull();
      expect(queryByText('1.2 mph')).not.toBeNull();
      expect(queryByText('50 m')).toBeNull();
      expect(queryByText('2.0 km/h')).toBeNull();
    });
  });
});

describe('recordingSettingsWritePermission', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 2);
    useVariant('@/features/recording', 0);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: an OAuth athlete whose token lacks the write scope turns Auto-upload
   * on in recording settings. A save then stays on the device, because an upload
   * needs that scope, while the switch reads On and the only grant control sat on
   * another screen.
   *
   * Expected behaviour: the Upload card says the permission is missing and that
   * uploads wait for it, with a Grant Access control beside the switch, and says
   * nothing once the scope is confirmed or the athlete signed in another way.
   */

  beforeEach(() => {
    mockUpgradePermissions.mockClear();
    useAuthStore.setState({ authMethod: 'oauth' });
    useUploadPermissionStore.setState({ hasWritePermission: null, isLoaded: true });
    useRecordingPreferences.setState({ autoUploadEnabled: true });
  });

  describe('recording settings write permission', () => {
    it('puts Grant Access in the Upload card when an OAuth token has no write scope', async () => {
      const view = await render(<RecordingSettingsScreen />);
      const card = view.getByTestId('settings-upload-card');
      expect(within(card).getByTestId('settings-auto-upload')).toBeTruthy();
      expect(within(card).getByTestId('settings-grant-access')).toBeTruthy();
      expect(within(card).getByText(/Write permission not granted/)).toBeTruthy();
      expect(within(card).getByText(/Uploads wait/)).toBeTruthy();

      await act(async () => {
        fireEvent.press(within(card).getByTestId('settings-grant-access'));
      });
      expect(mockUpgradePermissions).toHaveBeenCalledTimes(1);
    });

    it('offers it when the write scope was explicitly refused', async () => {
      useUploadPermissionStore.setState({ hasWritePermission: false });
      const view = await render(<RecordingSettingsScreen />);
      expect(view.getByTestId('settings-grant-access')).toBeTruthy();
    });

    vaultIt(
      'offers it with Auto-upload off too, since a manual upload needs the same scope',
      async () => {
        useRecordingPreferences.setState({ autoUploadEnabled: false });
        const view = await render(<RecordingSettingsScreen />);
        expect(view.getByTestId('settings-grant-access')).toBeTruthy();
      }
    );

    it('waits for permission hydration before offering it', async () => {
      useUploadPermissionStore.getState().reset();
      const view = await render(<RecordingSettingsScreen />);
      expect(view.queryByTestId('settings-grant-access')).toBeNull();

      await act(() => useUploadPermissionStore.getState().setFromOAuthScope(''));
      expect(view.getByTestId('settings-grant-access')).toBeTruthy();
    });

    vaultIt('says nothing once the write scope is confirmed', async () => {
      useUploadPermissionStore.setState({ hasWritePermission: true });
      const view = await render(<RecordingSettingsScreen />);
      expect(view.queryByTestId('settings-grant-access')).toBeNull();
      expect(view.queryByText(/Write permission not granted/)).toBeNull();
    });

    vaultIt.each(['apiKey', 'demo'] as const)(
      'says nothing for a %s sign-in',
      async (authMethod) => {
        useAuthStore.setState({ authMethod });
        const view = await render(<RecordingSettingsScreen />);
        expect(view.queryByTestId('settings-grant-access')).toBeNull();
      }
    );
  });
});

describe('recordingUploadSource', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 2);
    useVariant('@/features/recording', 0);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: a files library has no intervals.icu account to send a ride to, so its
   * recordings are kept on the device whatever the switches say.
   *
   * Expected behaviour: the Upload card and its switches are not drawn, as the recordings
   * screens offer no upload for that source. An intervals.icu session still draws them.
   */

  beforeEach(() => {
    useAuthStore.setState({ authMethod: 'oauth' });
    useRecordingPreferences.setState({ autoUploadEnabled: true });
  });

  it('draws no Upload card in a files session', async () => {
    useAuthStore.setState({ authMethod: 'files' });
    const view = await render(<RecordingSettingsScreen />);
    expect(view.queryByTestId('settings-upload-card')).toBeNull();
    expect(view.queryByTestId('settings-auto-upload')).toBeNull();
    expect(view.queryByTestId('settings-strength-summary')).toBeNull();
  });

  it('draws the Upload card in an intervals.icu session', async () => {
    const view = await render(<RecordingSettingsScreen />);
    const card = view.getByTestId('settings-upload-card');
    expect(within(card).getByTestId('settings-auto-upload')).toBeTruthy();
  });
});

describe('recordingUploadStrengthSummary', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 1);
    useVariant('veloqrs', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/navigation', 2);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 1);
    useVariant('@/features/recording', 1);
    useVariant('@/shared/storage', 1);
  });

  /**
   * Scenario: a strength session's upload carries a plain-text summary of its sets in the
   * description, which the engine reads from `veloq-strength-summary` and treats as on unless "0".
   *
   * Expected behaviour: the upload settings screen shows the switch on when the setting is absent,
   * off when it is "0", and writes "0" and "1" as the athlete flips it.
   */

  beforeEach(() => mockSettings.clear());

  describe('strength summary switch', () => {
    it('is on when the setting is absent', async () => {
      const screen = await render(<RecordingSettingsScreen />);
      const row = await screen.findByTestId('settings-strength-summary');
      expect(row.props.accessibilityState.checked).toBe(true);
    });

    it('is off when the setting is "0"', async () => {
      mockSettings.set('veloq-strength-summary', '0');
      const screen = await render(<RecordingSettingsScreen />);
      await waitFor(() =>
        expect(
          screen.getByTestId('settings-strength-summary').props.accessibilityState.checked
        ).toBe(false)
      );
    });

    it('writes "0" when pressed off and "1" when pressed on again', async () => {
      const screen = await render(<RecordingSettingsScreen />);
      const row = await screen.findByTestId('settings-strength-summary');
      fireEvent.press(row);
      await waitFor(() => expect(mockSettings.get('veloq-strength-summary')).toBe('0'));
      fireEvent.press(screen.getByTestId('settings-strength-summary'));
      await waitFor(() => expect(mockSettings.get('veloq-strength-summary')).toBe('1'));
    });
  });
});
