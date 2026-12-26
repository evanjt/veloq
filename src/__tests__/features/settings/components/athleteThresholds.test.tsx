/**
 * Scenario: the athlete opens the thresholds screen, which shows what their
 * sources give and offers no way to change it.
 *
 * Expected behaviour: each figure is a plain row naming its source and showing
 * the value in force, with one line under it for every other source's value; a
 * figure no source gives shows no value and no source line; profile fields,
 * fitness and fatigue days and zone edges are read-only the same way; the page
 * carries a note that values are changed at their source, and no text field,
 * Done button, editor sheet or engine write.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { AthleteThresholds } from '@/features/settings/components/AthleteThresholds';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({ settings: {} })
);
const mockOpenSheet = jest.fn();
jest.mock('@/shared/app/sheetRequest', () => ({
  openSheet: (...a: unknown[]) => mockOpenSheet(...a),
}));
const mockNavigateTo = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (...a: unknown[]) => mockNavigateTo(...a),
}));
const mockOpenExplainer = jest.fn();
jest.mock('@/shared/app/explainer', () => ({
  openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
}));

const { ThresholdField, ThresholdSource, ZoneSource } = jest.requireActual(
  '@/__tests__/__shared__/veloqrsStub'
);

const { FfiProfileField, FfiSourceKind } = jest.requireActual('@/__tests__/__shared__/veloqrsStub');

const mockSettings = jest.requireMock('veloqrs').settings as {
  profileFields: jest.Mock;
  getThresholdsScreenData: jest.Mock;
  wellnessConnectors: jest.Mock;
};

interface Other {
  value: number;
  source: number;
}

const figure = (
  field: number,
  value: number | null,
  source: number | null,
  others: Other[] = []
) => ({
  field,
  value,
  source,
  others,
});

const DEFAULT_POWER = [55, 75, 90, 105, 120, 150, 999];

const BPM_EDGES = [114, 133, 152, 171, 190];

function screen(
  ftp: ReturnType<typeof figure>,
  hrZoneSource: number = ZoneSource.Default,
  hrZoneBpm: number[] = BPM_EDGES
) {
  const hrZones =
    hrZoneSource === ZoneSource.Default
      ? { upper: [60, 70, 80, 90, 100], source: hrZoneSource }
      : { upper: BPM_EDGES, source: hrZoneSource };
  return {
    profile: [
      figure(ThresholdField.RestingHr, null, null),
      figure(ThresholdField.WeightKg, null, null),
    ],
    sports: [
      {
        sport: 'Ride',
        hrZones,
        hrZoneBpm,
        powerZones: DEFAULT_POWER,
        powerZoneSource: ZoneSource.SportSettings,
        figures: [
          ftp,
          figure(ThresholdField.ThresholdHr, null, null),
          figure(ThresholdField.MaxHr, null, null),
          figure(ThresholdField.ThresholdPace, 3.5, ThresholdSource.SportSettings),
        ],
      },
    ],
    hrZoneDefaultPercents: [60, 70, 80, 90, 100],
  };
}

const profileEntry = (
  field: number,
  value: string | null = null,
  source: number | null = null,
  others: { value: string; source: number }[] = []
) => ({ field, value, source, others });

function profileEntries(name = profileEntry(FfiProfileField.Name)) {
  return [name, profileEntry(FfiProfileField.Sex), profileEntry(FfiProfileField.BirthDate)];
}

function withDays(data: ReturnType<typeof screen>, source: number, fitness = 42, fatigue = 7) {
  return {
    ...data,
    profile: [
      ...data.profile,
      figure(ThresholdField.FitnessDays, fitness, source),
      figure(ThresholdField.FatigueDays, fatigue, source),
    ],
  };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AthleteThresholds />
    </QueryClientProvider>
  );
}

function expectNoEditor() {
  expect(mockOpenSheet).not.toHaveBeenCalled();
}

describe('AthleteThresholds', () => {
  beforeEach(() => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File))
    );
    mockSettings.profileFields = jest.fn(() => profileEntries());
    mockOpenSheet.mockReset();
    mockOpenExplainer.mockReset();
    mockNavigateTo.mockReset();
  });

  it('opens the order that ranks sources from a row on the page', async () => {
    mockSettings.wellnessConnectors = jest.fn(() => ({
      order: [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      exclusive: undefined,
      intervalsPullsGarmin: false,
    }));
    const { findByTestId } = renderScreen();
    fireEvent.press(await findByTestId('athlete-thresholds-source-order'));
    expect(mockNavigateTo).toHaveBeenCalledWith('/account');
  });

  it('opens the list of changes from a row under the note', async () => {
    const { findByTestId } = renderScreen();
    const row = await findByTestId('athlete-thresholds-changes');
    expect(row).toHaveTextContent(/thresholds\.changes\.title/);
    fireEvent.press(row);
    expect(mockNavigateTo).toHaveBeenCalledWith('/threshold-changes');
  });

  it('names the source of a figure and its value', async () => {
    const { findByTestId } = renderScreen();
    expect(await findByTestId('threshold-Ride-Ftp-value')).toHaveTextContent('240 units.watts');
    expect(await findByTestId('threshold-Ride-Ftp-source')).toHaveTextContent(
      'thresholds.source.file'
    );
  });

  it("shows another source's value under the figure with that source's name", async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(
        figure(ThresholdField.Ftp, 250, ThresholdSource.SportSettings, [
          { value: 260, source: ThresholdSource.Garmin },
        ])
      )
    );
    const { findByTestId } = renderScreen();
    expect(await findByTestId('threshold-Ride-Ftp-value')).toHaveTextContent('250 units.watts');
    expect(await findByTestId('threshold-Ride-Ftp-source')).toHaveTextContent(
      'thresholds.profileSource.intervals'
    );
    const other = await findByTestId('threshold-Ride-Ftp-other-0');
    expect(other).toHaveTextContent(
      'thresholds.otherValue:{"source":"sources.kind.garmin","value":"260 units.watts"}'
    );
  });

  it('shows no value and no source for a figure no source gives', async () => {
    const { findByTestId, queryByTestId, queryByText } = renderScreen();
    await findByTestId('threshold-Ride-Ftp-value');
    expect(queryByTestId('threshold-Ride-MaxHr-value')).toBeNull();
    expect(queryByTestId('threshold-Ride-MaxHr-source')).toBeNull();
    expect(queryByText('thresholds.notSet')).toBeNull();
  });

  it('draws a sport settings heart rate zone list as a table with its source', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File), ZoneSource.SportSettings)
    );
    const { findByTestId } = renderScreen();
    expect(await findByTestId('zones-Ride-HeartRate-table')).toHaveTextContent(
      'Z1114Z2133Z3152Z4171Z5190'
    );
    expect(await findByTestId('zones-Ride-HeartRate-source')).toHaveTextContent(
      'thresholds.profileSource.intervals'
    );
  });

  it('draws the default heart rate zone edges in beats per minute, from the engine', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File), ZoneSource.Default)
    );
    const { findByTestId } = renderScreen();
    expect(await findByTestId('zones-Ride-HeartRate-table')).toHaveTextContent(
      'Z1114Z2133Z3152Z4171Z5190'
    );
    expect(await findByTestId('zones-Ride-HeartRate-source')).toHaveTextContent(
      'thresholds.zoneSource.default'
    );
  });

  it('draws no heart rate table when the engine gives no beats per minute', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File), ZoneSource.Default, [])
    );
    const { findByTestId, queryByTestId } = renderScreen();
    expect(await findByTestId('zones-Ride-HeartRate-source')).toHaveTextContent(
      'thresholds.zoneSource.default'
    );
    expect(queryByTestId('zones-Ride-HeartRate-table')).toBeNull();
  });

  it('ends the page on the zone edges, with no heading left empty', async () => {
    const { findByTestId, queryByText } = renderScreen();
    await findByTestId('zones-Ride-HeartRate');
    expect(queryByText('thresholds.zones')).toBeNull();
  });

  it("keeps the athlete's own figures under About you, not in a second profile group", async () => {
    const { findByTestId, queryByText } = renderScreen();
    expect(await findByTestId('threshold-profile-RestingHr')).toBeTruthy();
    expect(queryByText('thresholds.profile')).toBeNull();
  });

  it('says values are changed at their source, naming the sources the page reads', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(
        figure(ThresholdField.Ftp, 250, ThresholdSource.SportSettings, [
          { value: 260, source: ThresholdSource.Garmin },
        ])
      )
    );
    const { findByTestId } = renderScreen();
    const note = await findByTestId('athlete-thresholds-note');
    expect(note).toHaveTextContent(
      'thresholds.readOnlyNoteSources:{"sources":"sources.kind.intervals, sources.kind.garmin"}'
    );
  });

  it('holds the precedence rule and the zone defaults behind the info button', async () => {
    const { findByTestId } = renderScreen();
    fireEvent.press(await findByTestId('athlete-thresholds-info'));
    expect(mockOpenExplainer).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'thresholds.explainerTitle',
        body: expect.stringContaining('thresholds.explainer'),
      })
    );
  });

  it('offers no text field, no Done and no editor, and pressing a row writes nothing', async () => {
    mockSettings.profileFields = jest.fn(() =>
      profileEntries(profileEntry(FfiProfileField.Name, 'Ada', FfiSourceKind.Intervals))
    );
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      withDays(
        screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File)),
        ThresholdSource.IntervalsIcu
      )
    );
    const { findByTestId, queryByTestId, UNSAFE_queryAllByType } = renderScreen();
    for (const id of [
      'threshold-Ride-Ftp',
      'threshold-Ride-MaxHr',
      'profile-Name',
      'profile-Sex',
      'profile-model',
      'zones-Ride-Power',
    ]) {
      fireEvent.press(await findByTestId(id));
    }
    expectNoEditor();
    expect(mockNavigateTo).not.toHaveBeenCalled();
    expect(queryByTestId('athlete-thresholds-done')).toBeNull();
    expect(queryByTestId('athlete-thresholds-cancel')).toBeNull();
    expect(queryByTestId('profile-Name-clear')).toBeNull();
    const { TextInput } = require('react-native');
    expect(UNSAFE_queryAllByType(TextInput)).toHaveLength(0);
  });

  describe('profile section', () => {
    it("shows a name with its source and another source's value", async () => {
      mockSettings.profileFields = jest.fn(() =>
        profileEntries(
          profileEntry(FfiProfileField.Name, 'Ada', FfiSourceKind.Intervals, [
            { value: 'Ada L', source: FfiSourceKind.Garmin },
          ])
        )
      );
      const { findByTestId, getByTestId } = renderScreen();
      expect(await findByTestId('profile-Name-value')).toHaveTextContent('Ada');
      expect(getByTestId('profile-Name-source')).toHaveTextContent(
        'thresholds.profileSource.intervals'
      );
      expect(getByTestId('profile-Name-other-0')).toHaveTextContent(
        'thresholds.otherValue:{"source":"sources.kind.garmin","value":"Ada L"}'
      );
    });

    it('shows no value and no source for a field no source gives', async () => {
      const { findByTestId, queryByTestId } = renderScreen();
      await findByTestId('profile-Sex');
      expect(queryByTestId('profile-Sex-source')).toBeNull();
      expect(queryByTestId('profile-Sex-value')).toBeNull();
    });

    it('shows the fitness and fatigue days with the source that serves them', async () => {
      mockSettings.getThresholdsScreenData = jest.fn(() =>
        withDays(
          screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File)),
          ThresholdSource.IntervalsIcu,
          45,
          8
        )
      );
      const { findByTestId, getByTestId } = renderScreen();
      expect(await findByTestId('profile-model-value')).toHaveTextContent('45, 8');
      expect(getByTestId('profile-model-source')).toHaveTextContent(
        'thresholds.profileSource.intervals'
      );
    });
  });
});
