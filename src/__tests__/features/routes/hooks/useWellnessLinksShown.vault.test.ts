/**
 * Scenario: the sections list offers a wellness link chip and marks its rows.
 *
 * Expected behaviour: both show only while the correlation card does, which
 * needs its experimental switch on and a source that serves wellness.
 */
import { renderHook } from '@testing-library/react-native';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useWellnessLinksShown } from '@/features/routes/hooks/useWellnessLinksShown';
import { useHasWellnessSource } from '@/features/wellness';

jest.mock('@/features/wellness', () => ({ useHasWellnessSource: jest.fn() }));

const hasSource = jest.mocked(useHasWellnessSource);

describe('useWellnessLinksShown', () => {
  afterEach(() => {
    useDebugStore.setState({ experimentalFeatures: {} });
  });

  it('is on with the switch on and a wellness source', async () => {
    useDebugStore.setState({ experimentalFeatures: { sectionCorrelations: true } });
    hasSource.mockReturnValue(true);

    const { result } = await renderHook(() => useWellnessLinksShown());

    expect(result.current).toBe(true);
  });

  it('is off with the switch off', async () => {
    hasSource.mockReturnValue(true);

    const { result } = await renderHook(() => useWellnessLinksShown());

    expect(result.current).toBe(false);
  });

  it('is off for a library with no wellness source', async () => {
    useDebugStore.setState({ experimentalFeatures: { sectionCorrelations: true } });
    hasSource.mockReturnValue(false);

    const { result } = await renderHook(() => useWellnessLinksShown());

    expect(result.current).toBe(false);
  });
});
