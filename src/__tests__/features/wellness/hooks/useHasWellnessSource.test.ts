/**
 * Scenario: the wellness surfaces ask whether the library has a source that serves wellness.
 *
 * Expected behaviour: a files or recorded library, with only those sources connected, has none;
 * a connected intervals.icu source has one; demo has one; a closed engine does not hide anything.
 */
import { renderHook } from '@testing-library/react-native';
import { settings } from 'veloqrs';

import { useHasWellnessSource } from '@/features/wellness/hooks/useHasWellnessSource';
import { useAuthStore } from '@/shared/app/AuthStore';

const read = jest.mocked(settings.getWellnessSource);

afterEach(() => {
  useAuthStore.setState({ isDemoMode: false });
});

describe('useHasWellnessSource', () => {
  it('is false for a library whose engine reports no wellness source', () => {
    read.mockReturnValue({ available: false, selfReport: false, fitnessHeld: false });
    expect(renderHook(() => useHasWellnessSource()).result.current).toBe(false);
  });

  it('is true when the engine reports a wellness source', () => {
    read.mockReturnValue({ available: true, kind: 1, selfReport: true, fitnessHeld: false });
    expect(renderHook(() => useHasWellnessSource()).result.current).toBe(true);
  });

  it('is true in demo, which holds wellness without a source row', () => {
    read.mockReturnValue({ available: false, selfReport: false, fitnessHeld: false });
    useAuthStore.setState({ isDemoMode: true });
    expect(renderHook(() => useHasWellnessSource()).result.current).toBe(true);
  });

  it('is true while the engine is closed, so nothing flashes hidden', () => {
    read.mockReturnValue(undefined);
    expect(renderHook(() => useHasWellnessSource()).result.current).toBe(true);
  });
});
