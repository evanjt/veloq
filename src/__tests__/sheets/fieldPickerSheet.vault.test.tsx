/**
 * Scenario: the recording data field picker is a formSheet route that answers its caller through
 * the sheet request channel.
 *
 * Expected behaviour: it lists every field, a tapped field resolves the caller with it and
 * dismisses, the current field reads as selected, and closing without a tap cancels. The
 * calories row says how the estimate is made, and names only the weight or the age it
 * assumed.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import FieldPickerSheet from '@/app/sheets/field-picker';
import { rootScreenLayout } from '@/shared/ui/rootScreenLayout';
import { ALL_DATA_FIELDS } from '@/features/recording';
import { openSheet } from '@/shared/app/sheetRequest';
import { sheetScrollPlacement } from '../__shared__/sheetScrollPlacement';
import type { DataFieldType } from '@/types';

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { request?: string } = {};

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
let mockIsMetric = true;
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => mockIsMetric,
}));
let mockProfile: { id: string; name: string; weightKg?: number; ageYears?: number } | null = null;
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: mockProfile }) }));
jest.mock('@/features/recording', () =>
  require('../__shared__/recordingBarrelStub').withRecordingOverrides()
);

async function open(selectedField: DataFieldType | null) {
  const result = openSheet('sheets/field-picker', {
    selectedField,
  });
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  await render(
    rootScreenLayout({ route: { name: 'sheets/field-picker' }, children: <FieldPickerSheet /> })
  );
  return { result };
}

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
});

describe('field picker sheet', () => {
  it('lists every field and resolves the caller with the tapped one', async () => {
    const { result } = await open('speed');
    for (const field of ALL_DATA_FIELDS) {
      expect(screen.getByTestId(`field-option-${field}`)).toBeTruthy();
    }
    await fireEvent.press(screen.getByTestId('field-option-cadence'));
    await expect(result).resolves.toEqual({ kind: 'selected', value: 'cadence' });
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('marks the current field as selected', async () => {
    await open('power');
    expect(screen.getByTestId('field-option-power').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('field-option-speed').props.accessibilityState).toMatchObject({
      selected: false,
    });
  });

  it('keeps its scroll view where the iOS sheet sizes it', async () => {
    await open(null);
    expect(sheetScrollPlacement(screen.toJSON())).not.toBe('nested');
  });

  it('resolves cancelled when it unmounts without a tap', async () => {
    const { result } = await open(null);
    await screen.unmount();
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
  });

  it('notes the calories method, and the assumed weight only when the profile has none', async () => {
    mockProfile = null;
    await open(null);
    const row = screen.getByTestId('field-option-calories');
    expect(row).toHaveTextContent(/recording\.caloriesMethod/);
    expect(row).toHaveTextContent(/recording\.caloriesDefaultWeight:\{"weight":"70 kg"\}/);
    expect(screen.getByTestId('field-option-distance')).not.toHaveTextContent(
      /recording\.caloriesMethod/
    );
    await screen.unmount();

    mockIsMetric = false;
    mockProfile = null;
    await open(null);
    expect(screen.getByTestId('field-option-calories')).toHaveTextContent(
      /caloriesDefaultWeight:\{"weight":"154\.3 lbs"\}/
    );
    await screen.unmount();
    mockIsMetric = true;

    mockProfile = { id: 'i1', name: 'Rider', weightKg: 64 };
    await open(null);
    expect(screen.getByTestId('field-option-calories')).toHaveTextContent(
      /recording\.caloriesMethod/
    );
    expect(screen.getByTestId('field-option-calories')).not.toHaveTextContent(
      /caloriesDefaultWeight/
    );
    mockProfile = null;
  });

  it('names the assumed age only when the profile has no birth date', async () => {
    mockProfile = { id: 'i1', name: 'Rider', weightKg: 64, ageYears: 52 };
    await open(null);
    const aged = screen.getByTestId('field-option-calories');
    expect(aged).toHaveTextContent(/recording\.caloriesMethodProfileAge/);
    expect(aged).not.toHaveTextContent(/recording\.caloriesMethod:/);
    await screen.unmount();

    mockProfile = { id: 'i1', name: 'Rider', weightKg: 64 };
    await open(null);
    expect(screen.getByTestId('field-option-calories')).toHaveTextContent(
      /recording\.caloriesMethod:\{"age":35\}/
    );
    expect(screen.getByTestId('field-option-calories')).not.toHaveTextContent(
      /caloriesMethodProfileAge/
    );
    mockProfile = null;
  });
});
