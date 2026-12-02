/**
 * Scenario: the athlete opens the thresholds screen, edits a figure, then
 * presses Cancel, presses Done, clears a figure or types one the engine would
 * refuse.
 *
 * Expected behaviour: each figure shows its stored value and source, edits stay
 * in a draft until Done, Cancel restores the stored figures without touching
 * the engine, Done writes each changed figure once for its sport and field, an
 * emptied field clears the athlete's own figure, a non-positive entry blocks
 * the whole save, and the zone defaults are labelled as Veloq's.
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AthleteThresholds } from '@/features/settings/components/AthleteThresholds';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides({ settings: {} }));

const { ThresholdField, ThresholdSource } = jest.requireActual('../../__shared__/veloqrsStub');

const mockSettings = jest.requireMock('veloqrs').settings as {
  getThresholdsScreenData: jest.Mock;
  setThresholdOverride: jest.Mock;
};

const figure = (field: number, value: number | null, source: number | null) => ({
  field,
  value,
  source,
});

function screen(ftp: ReturnType<typeof figure>) {
  return {
    profile: [
      figure(ThresholdField.RestingHr, null, null),
      figure(ThresholdField.WeightKg, null, null),
    ],
    sports: [
      {
        sport: 'Ride',
        hrZones: { upper: [60, 70, 80, 90, 100], source: 'default' },
        powerZones: [],
        figures: [
          ftp,
          figure(ThresholdField.ThresholdHr, null, null),
          figure(ThresholdField.MaxHr, null, null),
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
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 240, ThresholdSource.File))
    );
    mockSettings.setThresholdOverride = jest.fn();
  });

  it('names the source of a figure and labels the zone bounds as the defaults', async () => {
    const { findByText, getByTestId } = renderScreen();
    await findByText('thresholds.source.file');
    expect(getByTestId('threshold-zone-defaults')).toBeTruthy();
  });

  it('keeps a typed figure in the draft until Done, then writes it once', async () => {
    const { findByTestId, getByTestId } = renderScreen();
    const input = await findByTestId('threshold-Ride-Ftp');
    fireEvent.changeText(input, '265');
    expect(mockSettings.setThresholdOverride).not.toHaveBeenCalled();
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await waitFor(() =>
      expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
        'Ride',
        ThresholdField.Ftp,
        265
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

  it('clears the figure the athlete set when the field is emptied and Done is pressed', async () => {
    mockSettings.getThresholdsScreenData = jest.fn(() =>
      screen(figure(ThresholdField.Ftp, 265, ThresholdSource.Athlete))
    );
    const { findByTestId, getByTestId } = renderScreen();
    const input = await findByTestId('threshold-Ride-Ftp');
    fireEvent.changeText(input, '');
    fireEvent.press(getByTestId('athlete-thresholds-done'));
    await waitFor(() =>
      expect(mockSettings.setThresholdOverride).toHaveBeenCalledWith(
        'Ride',
        ThresholdField.Ftp,
        null
      )
    );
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
});
