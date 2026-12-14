/**
 * Scenario: the athlete opens the thresholds screen, taps a figure's row to open
 * its editor, then cancels, saves, clears it or types one the engine would
 * refuse; the zone edges edit a draft with Done and Cancel on the screen.
 *
 * Expected behaviour: each figure is a row naming its source and showing the
 * value in force, a tap opens the editor on that value, Cancel and a refused
 * entry write nothing, a save writes the figure once for its sport and field
 * from the day chosen, today by default, so older rides keep the figure they
 * were scored against, an emptied field clears the athlete's figure in force on
 * the day it holds from, a running sport lists its pace first and names its
 * power as threshold power, and the zone defaults are labelled as Veloq's.
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { AthleteThresholds } from '@/features/settings/components/AthleteThresholds';
import { formatLocalDate } from '@/shared/time/localDay';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({ settings: {} })
);
const mockOpenSheet = jest.fn();
jest.mock('@/shared/app/sheetRequest', () => ({
  openSheet: (...a: unknown[]) => mockOpenSheet(...a),
}));
const mockOpenExplainer = jest.fn();
jest.mock('@/shared/app/explainer', () => ({
  openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
}));

const { ThresholdField, ThresholdSource, ZoneKind, ZoneSource } = jest.requireActual(
  '@/__tests__/__shared__/veloqrsStub'
);

const { FfiProfileField, FfiSourceKind } = jest.requireActual('@/__tests__/__shared__/veloqrsStub');

const mockSettings = jest.requireMock('veloqrs').settings as {
  profileFields: jest.Mock;
  setProfileField: jest.Mock;
  getThresholdsScreenData: jest.Mock;
  setThresholdOverride: jest.Mock;
  setZones: jest.Mock;
};

const figure = (
  field: number,
  value: number | null,
  source: number | null,
  effectiveFrom: string | null = null
) => ({
  field,
  value,
  source,
  effectiveFrom,
});

const DEFAULT_POWER = [55, 75, 90, 105, 120, 150, 999];

// The local day of the fixed clock, which is the 18th in zones east of UTC+12.
const TODAY = formatLocalDate(new Date());

function screen(
  ftp: ReturnType<typeof figure>,
  power: { upper: number[]; source: number } = {
    upper: DEFAULT_POWER,
    source: ZoneSource.Default,
  }
) {
  return {
    profile: [
      figure(ThresholdField.RestingHr, null, null),
      figure(ThresholdField.WeightKg, null, null),
    ],
    sports: [
      {
        sport: 'Ride',
        hrZones: { upper: [60, 70, 80, 90, 100], source: ZoneSource.Default },
        powerZones: power.upper,
        powerZoneSource: power.source,
        figures: [
          ftp,
          figure(ThresholdField.ThresholdHr, null, null),
          figure(ThresholdField.MaxHr, null, null),
          figure(ThresholdField.ThresholdPace, 3.5, ThresholdSource.Athlete),
        ],
      },
    ],
    hrZoneDefaultPercents: [60, 70, 80, 90, 100],
  };
}

function withSwim(data: ReturnType<typeof screen>) {
  return {
    ...data,
    sports: [
      ...data.sports,
      {
        sport: 'Swim',
        hrZones: { upper: [60, 70, 80, 90, 100], source: ZoneSource.Default },
        powerZones: [],
        powerZoneSource: ZoneSource.Default,
        paceZones: { upper: [78, 88, 95, 100, 106, 999], source: ZoneSource.Default },
        figures: [
          figure(ThresholdField.ThresholdPace, 0.83, ThresholdSource.Athlete),
          figure(ThresholdField.ThresholdHr, null, null),
          figure(ThresholdField.MaxHr, null, null),
        ],
      },
    ],
  };
}

function withRun(data: ReturnType<typeof screen>) {
  return {
    ...data,
    sports: [
      ...data.sports,
      {
        sport: 'Run',
        hrZones: { upper: [60, 70, 80, 90, 100], source: ZoneSource.Default },
        powerZones: DEFAULT_POWER,
        powerZoneSource: ZoneSource.Default,
        paceZones: { upper: [78, 88, 95, 100, 106, 999], source: ZoneSource.Default },
        figures: [
          figure(ThresholdField.ThresholdPace, 3.5, ThresholdSource.Athlete),
          figure(ThresholdField.Ftp, 300, ThresholdSource.SportSettings),
          figure(ThresholdField.ThresholdHr, null, null),
          figure(ThresholdField.MaxHr, null, null),
        ],
      },
    ],
  };
}

interface EditorInput {
  label: string;
  unit: string;
  initial: string;
  initialDay: string;
  save: (
    text: string,
    day: string
  ) => Promise<{ saved: true } | { saved: false; field: string; reason: string }>;
}

/** Taps a figure's row and returns the input the editor sheet was opened with. */
async function openEditor(
  findByTestId: (id: string) => Promise<ReactTestInstance>,
  testID: string
): Promise<EditorInput> {
  mockOpenSheet.mockClear();
  fireEvent.press(await findByTestId(testID));
  expect(mockOpenSheet).toHaveBeenCalledTimes(1);
  expect(mockOpenSheet.mock.calls[0][0]).toBe('sheets/threshold-editor');
  return mockOpenSheet.mock.calls[0][1] as EditorInput;
}

const profileEntry = (
  field: number,
  athleteValue: string | null,
  sourcedValue: string | null = null,
  sourcedFrom: number | null = null
) => ({ field, athleteValue, sourcedValue, sourcedFrom });

function profileEntries(name: ReturnType<typeof profileEntry> | null = null) {
  return [
    name ?? profileEntry(FfiProfileField.Name, null),
    profileEntry(FfiProfileField.Sex, null),
    profileEntry(FfiProfileField.BirthDate, null),
  ];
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

describe('AthleteThresholds', () => {
  beforeEach(() => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File))
    );
    mockSettings.setThresholdOverride = jest.fn();
    mockSettings.setZones = jest.fn();
    mockSettings.profileFields = jest.fn(() => profileEntries());
    mockSettings.setProfileField = jest.fn();
    mockOpenSheet.mockReset();
    mockOpenSheet.mockResolvedValue({ kind: 'cancelled' });
  });

  it('names the source of a figure and labels the zone bounds as the defaults', async () => {
    const { findAllByText, findByTestId, findByText } = renderScreen();
    expect(await findByTestId('threshold-Ride-Ftp-value')).toHaveTextContent('240 units.watts');
    await findByText('thresholds.source.file');
    expect((await findAllByText('thresholds.zoneSource.default')).length).toBeGreaterThan(0);
  });

  it('names a figure another source gave by that source', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 260, ThresholdSource.Garmin))
    );
    const { findByTestId, findByText } = renderScreen();
    expect(await findByTestId('threshold-Ride-Ftp-value')).toHaveTextContent('260 units.watts');
    await findByText('thresholds.profileSource.garmin');
  });

  it('holds the precedence rule and the zone defaults behind the info button', async () => {
    const { findByTestId, findByText } = renderScreen();
    await findByText('thresholds.intro');
    fireEvent.press(await findByTestId('athlete-thresholds-info'));
    expect(mockOpenExplainer).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'thresholds.explainerTitle',
        body: expect.stringContaining('thresholds.zoneDefaults'),
      })
    );
  });

  it('opens the editor on the figure in force when its row is tapped, and writes nothing', async () => {
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-Ftp');
    expect(input).toMatchObject({
      label: 'thresholds.fields.ftp',
      unit: 'units.watts',
      initial: '240',
      initialDay: TODAY,
    });
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it('writes a saved figure once for its sport and field, from today', async () => {
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-Ftp');
    await expect(input.save('265', TODAY)).resolves.toEqual({ saved: true });
    expect(mockSettings.setThresholdOverride).toHaveBeenCalledTimes(1);
    expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
      'Ride',
      ThresholdField.Ftp,
      265,
      TODAY
    );
  });

  it('clears the figure in force on its own day when the field is emptied', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 265, ThresholdSource.Athlete, '2026-01-01'))
    );
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-Ftp');
    await input.save('', TODAY);
    expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
      'Ride',
      ThresholdField.Ftp,
      null,
      '2026-01-01'
    );
  });

  it('writes nothing when the field is emptied for a figure the athlete did not set', async () => {
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-Ftp');
    await expect(input.save('', TODAY)).resolves.toEqual({ saved: true });
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it('enters threshold pace as minutes and seconds and writes it as metres per second', async () => {
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-ThresholdPace');
    expect(input.initial).toBe('4:46');
    await input.save('4:30', TODAY);
    expect(mockSettings.setThresholdOverride).toHaveBeenCalledTimes(1);
    const [sport, field, value, day] = mockSettings.setThresholdOverride.mock.calls[0];
    expect([sport, field, day]).toEqual(['Ride', ThresholdField.ThresholdPace, TODAY]);
    expect(value).toBeCloseTo(3.7037, 3);
  });

  it('refuses a pace that is not minutes and seconds', async () => {
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-ThresholdPace');
    await expect(input.save('4.5', TODAY)).resolves.toEqual({
      saved: false,
      field: 'value',
      reason: 'thresholds.invalidPace',
    });
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it('writes a figure from the day the athlete chose', async () => {
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-Ftp');
    await input.save('265', '2026-01-01');
    expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
      'Ride',
      ThresholdField.Ftp,
      265,
      '2026-01-01'
    );
  });

  it('refuses a day that is not a calendar date and writes nothing', async () => {
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-Ftp');
    await expect(input.save('265', '2026-02-30')).resolves.toEqual({
      saved: false,
      field: 'day',
      reason: 'thresholds.invalidDay',
    });
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it('shows the day a figure the athlete set holds from', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 265, ThresholdSource.Athlete, '2026-01-01'))
    );
    const { findByText } = renderScreen();
    await findByText('thresholds.source.athleteFrom');
  });

  it('refuses a non-positive figure and writes nothing', async () => {
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Ride-Ftp');
    await expect(input.save('0', TODAY)).resolves.toEqual({
      saved: false,
      field: 'value',
      reason: 'thresholds.invalid',
    });
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it("lists a run's pace first and names its power as threshold power, not FTP", async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      withRun(screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File)))
    );
    const { findByTestId } = renderScreen();
    expect((await openEditor(findByTestId, 'threshold-Run-Ftp')).label).toBe(
      'thresholds.fields.runningPower'
    );
    expect((await openEditor(findByTestId, 'threshold-Ride-Ftp')).label).toBe(
      'thresholds.fields.ftp'
    );
  });

  it('enters a swim threshold pace per 100 m and writes it as metres per second', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      withSwim(screen(figure(ThresholdField.Ftp, null, null)))
    );
    const { findByTestId } = renderScreen();
    const input = await openEditor(findByTestId, 'threshold-Swim-ThresholdPace');
    expect(input.unit).toBe('/100m');
    expect(input.initial).toBe('2:00');
    await input.save('1:50', TODAY);
    const [sport, field, value] = mockSettings.setThresholdOverride.mock.calls[0];
    expect([sport, field]).toEqual(['Swim', ThresholdField.ThresholdPace]);
    expect(value).toBeCloseTo(100 / 110, 3);
  });

  it('offers a swim heart rate and pace zones and no power zones', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      withSwim(screen(figure(ThresholdField.Ftp, null, null)))
    );
    const { findByTestId, queryByTestId } = renderScreen();
    await findByTestId('zones-Swim-Pace');
    expect(queryByTestId('zones-Swim-HeartRate')).not.toBeNull();
    expect(queryByTestId('zones-Swim-Power')).toBeNull();
  });

  it('writes the power zone edges the athlete types on Done, without the open top', async () => {
    const { findByTestId, getByTestId } = renderScreen();
    const input = await findByTestId('zones-Ride-Power');
    expect(input.props.value).toBe('');
    fireEvent.changeText(input, '50, 70, 85, 100, 115, 140');
    expect(mockSettings.setZones).not.toHaveBeenCalled();
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await waitFor(() =>
      expect(mockSettings.setZones).toHaveBeenCalledWith(
        'Ride',
        ZoneKind.Power,
        [50, 70, 85, 100, 115, 140]
      )
    );
    expect(mockSettings.setZones).toHaveBeenCalledTimes(1);
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it("shows the athlete's own edges and clears them when the field is emptied", async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File), {
        upper: [50, 70, 85, 999],
        source: ZoneSource.Athlete,
      })
    );
    const { findByTestId, getByTestId } = renderScreen();
    const input = await findByTestId('zones-Ride-Power');
    expect(input.props.value).toBe('50, 70, 85');
    fireEvent.changeText(input, '');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await waitFor(() =>
      expect(mockSettings.setZones).toHaveBeenCalledWith('Ride', ZoneKind.Power, null)
    );
  });

  it('refuses edges out of order on Done and writes nothing', async () => {
    const { findByTestId, findByText, getByTestId } = renderScreen();
    fireEvent.changeText(await findByTestId('zones-Ride-HeartRate'), '150, 130');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await findByText('thresholds.zonesInvalid');
    expect(mockSettings.setZones).not.toHaveBeenCalled();
  });

  describe('profile section', () => {
    const ada = (from: number | null) =>
      profileEntries(
        from === null
          ? profileEntry(FfiProfileField.Name, 'Ada')
          : profileEntry(FfiProfileField.Name, null, 'Ada', from)
      );

    it('shows a name the athlete set with its source and a clear that gives the sourced value back', async () => {
      mockSettings.profileFields = jest.fn(() => ada(null));
      const { findByTestId, getByTestId } = renderScreen();
      expect(await findByTestId('profile-Name-value')).toHaveTextContent('Ada');
      expect(getByTestId('profile-Name-source')).toHaveTextContent('thresholds.source.athlete');
      fireEvent.press(getByTestId('profile-Name-clear'));
      await waitFor(() =>
        expect(mockSettings.setProfileField).toHaveBeenCalledWith(FfiProfileField.Name, null)
      );
    });

    it('offers no clear for a name a source supplied, and names the source', async () => {
      mockSettings.profileFields = jest.fn(() => ada(FfiSourceKind.Intervals));
      const { findByTestId, queryByTestId, getByTestId } = renderScreen();
      expect(await findByTestId('profile-Name-value')).toHaveTextContent('Ada');
      expect(getByTestId('profile-Name-source')).toHaveTextContent(
        'thresholds.profileSource.intervals'
      );
      expect(queryByTestId('profile-Name-clear')).toBeNull();
    });

    it('writes a name typed in the editor, without a day field', async () => {
      const { findByTestId } = renderScreen();
      const input = await openEditor(findByTestId, 'profile-Name');
      expect(input.initialDay).toBeUndefined();
      await expect(input.save('Grace', '')).resolves.toEqual({ saved: true });
      expect(mockSettings.setProfileField).toHaveBeenCalledWith(FfiProfileField.Name, 'Grace');
    });

    it('refuses a birth date in the future and calls nothing', async () => {
      const { findByTestId } = renderScreen();
      const input = await openEditor(findByTestId, 'profile-BirthDate');
      await expect(input.save('2999-01-01', '')).resolves.toEqual({
        saved: false,
        field: 'value',
        reason: 'thresholds.invalidBirthDate',
      });
      expect(mockSettings.setProfileField).not.toHaveBeenCalled();
    });

    it('refuses a sex that is not M or F and writes an F in capitals', async () => {
      const { findByTestId } = renderScreen();
      const input = await openEditor(findByTestId, 'profile-Sex');
      await expect(input.save('x', '')).resolves.toMatchObject({ saved: false });
      expect(mockSettings.setProfileField).not.toHaveBeenCalled();
      await input.save('f', '');
      expect(mockSettings.setProfileField).toHaveBeenCalledWith(FfiProfileField.Sex, 'F');
    });

    it('lets the model days be set where intervals.icu is not a source, writing both', async () => {
      mockSettings.getThresholdsScreenData = jest.fn(() =>
        withDays(
          screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File)),
          ThresholdSource.Default
        )
      );
      const { findByTestId } = renderScreen();
      const input = await openEditor(findByTestId, 'profile-model');
      expect(input.initial).toBe('42, 7');
      await expect(input.save('50, 10', '')).resolves.toEqual({ saved: true });
      expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
        'profile',
        ThresholdField.FitnessDays,
        50,
        null
      );
      expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
        'profile',
        ThresholdField.FatigueDays,
        10,
        null
      );
    });

    it('shows the model days read-only and names intervals.icu when it serves them', async () => {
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
      mockOpenSheet.mockClear();
      fireEvent.press(getByTestId('profile-model'));
      expect(mockOpenSheet).not.toHaveBeenCalled();
    });
  });
});
