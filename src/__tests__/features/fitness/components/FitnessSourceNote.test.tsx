/**
 * Scenario: a library with no source that brings fitness (Garmin, files, the phone's health store)
 * opens the Fitness tab. Load, fitness and form are never worked out on the phone.
 *
 * Expected behaviour: the tab says once where load, fitness and form come from, and a library
 * whose sources bring them shows no such line.
 */
import { render, renderHook } from '@testing-library/react-native';
import { settings } from 'veloqrs';

import { initialiseI18n } from '@/i18n';
import { FitnessSourceNote } from '@/features/fitness/components/FitnessSourceNote';
import { useHasFitnessSource } from '@/features/fitness/hooks/useHasFitnessSource';
import { useAuthStore } from '@/shared/app/AuthStore';

let mockCan: boolean | undefined;
const wellnessSource = jest.mocked(settings.getWellnessSource);
jest.mock('@/shared/native/useSyncHealth', () => ({
  ...jest.requireActual('@/shared/native/useSyncHealth'),
  useLibraryCan: (kind: number) =>
    kind === require('veloqrs').FfiDataKind.Fitness ? mockCan : undefined,
}));

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

afterEach(() => {
  wellnessSource.mockReset();
  useAuthStore.setState({ isDemoMode: false });
});

describe('FitnessSourceNote', () => {
  it('names where load, fitness and form come from', async () => {
    const tree = await render(<FitnessSourceNote />);
    expect(tree.getByTestId('fitness-source-note')).toHaveTextContent(
      /Load, fitness and form come from intervals\.icu/
    );
  });

  it('does not say Veloq works the figures out', async () => {
    const tree = await render(<FitnessSourceNote />);
    expect(tree.getByTestId('fitness-source-note')).not.toHaveTextContent(/Veloq/);
  });
});

describe('useHasFitnessSource', () => {
  it('is false when no connected source supplies fitness', () => {
    mockCan = false;
    expect(renderHook(() => useHasFitnessSource()).result.current).toBe(false);
  });

  it('is true when no source is connected but stored days hold served fitness', () => {
    mockCan = false;
    wellnessSource.mockReturnValue({ available: true, selfReport: true, fitnessHeld: true });
    expect(renderHook(() => useHasFitnessSource()).result.current).toBe(true);
  });

  it('is false when no source is connected and no served fitness is held', () => {
    mockCan = false;
    wellnessSource.mockReturnValue({ available: true, selfReport: true, fitnessHeld: false });
    expect(renderHook(() => useHasFitnessSource()).result.current).toBe(false);
  });

  it('is true when a connected source supplies fitness', () => {
    mockCan = true;
    expect(renderHook(() => useHasFitnessSource()).result.current).toBe(true);
  });

  it('is true in demo, which holds fitness with no source row', () => {
    mockCan = false;
    useAuthStore.setState({ isDemoMode: true });
    expect(renderHook(() => useHasFitnessSource()).result.current).toBe(true);
  });

  it('is true while the engine is closed, so nothing flashes hidden', () => {
    mockCan = undefined;
    expect(renderHook(() => useHasFitnessSource()).result.current).toBe(true);
  });
});
