/**
 * Scenario: the athlete opens the thresholds screen, edits a figure, then
 * presses Cancel, presses Done, clears a figure or types one the engine would
 * refuse.
 *
 * Expected behaviour: each figure shows its stored value and source, edits stay
 * in a draft until Done, Cancel restores the stored figures without touching
 * the engine, Done writes each changed figure once for its sport and field from
 * today, so older rides keep the figure they were scored against, an emptied
 * field clears the athlete's figure in force on the day it holds from, a
 * non-positive entry blocks the whole save, threshold pace has no number field,
 * and the zone defaults are labelled as Veloq's.
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { AthleteThresholds } from '@/features/settings/components/AthleteThresholds';
import { formatLocalDate } from '@/shared/time/localDay';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides({ settings: {} }));

const { ThresholdField, ThresholdSource, ZoneKind, ZoneSource } = jest.requireActual(
  '../../__shared__/veloqrsStub'
);

const mockSettings = jest.requireMock('veloqrs').settings as {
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
  });

  it('names the source of a figure and labels the zone bounds as the defaults', async () => {
    const { findByText, getByTestId } = renderScreen();
    await findByText('thresholds.source.file');
    expect(getByTestId('threshold-zone-defaults')).toBeTruthy();
  });

  it('keeps a typed figure in the draft until Done, then writes it once from today', async () => {
    const { findByTestId, getByTestId } = renderScreen();
    const input = await findByTestId('threshold-Ride-Ftp');
    fireEvent.changeText(input, '265');
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await waitFor(() =>
      expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
        'Ride',
        ThresholdField.Ftp,
        265,
        TODAY
      )
    );
    expect(mockSettings.setThresholdOverride).toHaveBeenCalledTimes(1);
  });

  it('restores the stored figure and writes nothing when Cancel is pressed', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 240, ThresholdSource.Athlete))
    );
    const { findByTestId, getByTestId, queryByTestId } = renderScreen();
    const input = await findByTestId('threshold-Ride-Ftp');
    fireEvent.changeText(input, '265');
    fireEvent.press(getByTestId('athlete-thresholds-cancel'));
    expect((await findByTestId('threshold-Ride-Ftp')).props.value).toBe('240');
    expect(queryByTestId('athlete-thresholds-done')).toBeNull();
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it('clears the figure in force on its own day when the field is emptied and Done is pressed', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 265, ThresholdSource.Athlete, '2026-01-01'))
    );
    const { findByTestId, getByTestId } = renderScreen();
    const input = await findByTestId('threshold-Ride-Ftp');
    fireEvent.changeText(input, '');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await waitFor(() =>
      expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
        'Ride',
        ThresholdField.Ftp,
        null,
        '2026-01-01'
      )
    );
  });

  it('enters threshold pace as minutes and seconds and writes it as metres per second', async () => {
    const { findByTestId, getByTestId } = renderScreen();
    const input = await findByTestId('threshold-Ride-ThresholdPace');
    expect(input.props.value).toBe('4:46');
    fireEvent.changeText(input, '4:30');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await waitFor(() => expect(mockSettings.setThresholdOverride).toHaveBeenCalledTimes(1));
    const [sport, field, value, day] = mockSettings.setThresholdOverride.mock.calls[0];
    expect([sport, field, day]).toEqual(['Ride', ThresholdField.ThresholdPace, TODAY]);
    expect(value).toBeCloseTo(3.7037, 3);
  });

  it('refuses a pace that is not minutes and seconds', async () => {
    const { findByTestId, findByText, getByTestId } = renderScreen();
    fireEvent.changeText(await findByTestId('threshold-Ride-ThresholdPace'), '4.5');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await findByText('thresholds.invalidPace');
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it('writes a figure from the day the athlete chose', async () => {
    const { findByTestId, getByTestId, queryByTestId } = renderScreen();
    const input = await findByTestId('threshold-Ride-Ftp');
    expect(queryByTestId('threshold-Ride-Ftp-day')).toBeNull();
    fireEvent.changeText(input, '265');
    expect((await findByTestId('threshold-Ride-Ftp-day')).props.value).toBe(TODAY);
    fireEvent.changeText(getByTestId('threshold-Ride-Ftp-day'), '2026-01-01');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await waitFor(() =>
      expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
        'Ride',
        ThresholdField.Ftp,
        265,
        '2026-01-01'
      )
    );
  });

  it('refuses a day that is not a calendar date and writes nothing', async () => {
    const { findByTestId, findByText, getByTestId } = renderScreen();
    fireEvent.changeText(await findByTestId('threshold-Ride-Ftp'), '265');
    fireEvent.changeText(getByTestId('threshold-Ride-Ftp-day'), '2026-02-30');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await findByText('thresholds.invalidDay');
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });

  it('shows the day a figure the athlete set holds from', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 265, ThresholdSource.Athlete, '2026-01-01'))
    );
    const { findByText } = renderScreen();
    await findByText('thresholds.source.athleteFrom');
  });

  it('refuses a non-positive figure on Done and writes no figure, even a valid one beside it', async () => {
    const { findByTestId, findByText, getByTestId } = renderScreen();
    const input = await findByTestId('threshold-Ride-Ftp');
    fireEvent.changeText(input, '0');
    fireEvent.changeText(await findByTestId('threshold-Ride-MaxHr'), '190');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await findByText('thresholds.invalid');
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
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
    fireEvent.changeText(await findByTestId('threshold-Ride-MaxHr'), '190');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await findByText('thresholds.zonesInvalid');
    expect(mockSettings.setZones).not.toHaveBeenCalled();
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
  });
});
