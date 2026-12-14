/**
 * Scenario: the live calories estimate needs the athlete's weight and age. The
 * profile the engine stores is the one source, read through the athlete query,
 * so a screen that never mounted another reader of the profile still sees it.
 *
 * Expected behaviour: the engine profile's weight and age are used and not
 * assumed; a profile without one, or no profile yet, falls back to the default
 * and says it was assumed. The age and the weight carry their own flags.
 */
import { renderHook } from '@testing-library/react-native';

import {
  CALORIES_ASSUMED_AGE,
  DEFAULT_WEIGHT_KG,
  useCaloriesWeight,
} from '@/features/recording/hooks/useCaloriesWeight';

const mockUseAthlete = jest.fn();
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => mockUseAthlete() }));

describe('useCaloriesWeight', () => {
  it('uses the weight on the engine profile', async () => {
    mockUseAthlete.mockReturnValue({ data: { id: 'i1', name: 'Rider', weightKg: 64 } });
    const { result } = await renderHook(() => useCaloriesWeight());
    expect(result.current).toEqual({
      weightKg: 64,
      assumed: false,
      sex: undefined,
      ageYears: CALORIES_ASSUMED_AGE,
      ageAssumed: true,
    });
  });

  it('does not assume a weight the athlete set in the app, which the profile carries', async () => {
    mockUseAthlete.mockReturnValue({ data: { weightKg: 79 } });
    const { result } = await renderHook(() => useCaloriesWeight());
    expect(result.current).toEqual({
      weightKg: 79,
      assumed: false,
      sex: undefined,
      ageYears: CALORIES_ASSUMED_AGE,
      ageAssumed: true,
    });
  });

  it('assumes the default when the profile carries no weight', async () => {
    mockUseAthlete.mockReturnValue({ data: { id: 'i1', name: 'Rider' } });
    const { result } = await renderHook(() => useCaloriesWeight());
    expect(result.current).toEqual({
      weightKg: DEFAULT_WEIGHT_KG,
      assumed: true,
      sex: undefined,
      ageYears: CALORIES_ASSUMED_AGE,
      ageAssumed: true,
    });
  });

  it('assumes the default before any profile has been read', async () => {
    mockUseAthlete.mockReturnValue({ data: null });
    const { result } = await renderHook(() => useCaloriesWeight());
    expect(result.current).toEqual({
      weightKg: DEFAULT_WEIGHT_KG,
      assumed: true,
      sex: undefined,
      ageYears: CALORIES_ASSUMED_AGE,
      ageAssumed: true,
    });
    mockUseAthlete.mockReturnValue({ data: undefined });
    const again = await renderHook(() => useCaloriesWeight());
    expect(again.result.current).toEqual(result.current);
  });

  it('uses the age on the engine profile and does not assume it', async () => {
    mockUseAthlete.mockReturnValue({
      data: { id: 'i1', name: 'Rider', weightKg: 64, ageYears: 52 },
    });
    const { result } = await renderHook(() => useCaloriesWeight());
    expect(result.current).toMatchObject({ ageYears: 52, ageAssumed: false });
  });

  it('assumes the age when the profile carries none, whatever weight it has', async () => {
    mockUseAthlete.mockReturnValue({ data: { id: 'i1', name: 'Rider', weightKg: 64 } });
    const { result } = await renderHook(() => useCaloriesWeight());
    expect(result.current).toMatchObject({ ageYears: CALORIES_ASSUMED_AGE, ageAssumed: true });
  });
});
