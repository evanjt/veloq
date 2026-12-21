/**
 * Scenario: the recording screen opens with a name already in the field, either
 * the one passed in or a generated "Morning Ride". The athlete then edits it.
 * The generated name is saved and uploaded, so it is read in the athlete's
 * language.
 * Expected behaviour: the name is there on the very first render rather than
 * appearing a commit later, nothing that happens afterwards overwrites what
 * the athlete typed, and the generated name is one translated phrase in each
 * language's own word order rather than two translated words in English order.
 */

import { act, renderHook } from '@testing-library/react-native';

import { changeLanguage, initialiseI18n } from '@/i18n';
import { useActivityNameGeneration } from '@/features/recording/hooks/useActivityNameGeneration';

beforeAll(() => initialiseI18n('en-GB'));
afterEach(() => changeLanguage('en-GB'));

describe('the recording name', () => {
  /** Every value the hook returned, in render order. */
  async function renderRecording(args: { initialName?: string; type: 'Ride' | 'Run' }) {
    const seen: string[] = [];
    const rendered = await renderHook(() => {
      const value = useActivityNameGeneration({ startTime: null, ...args });
      seen.push(value.name);
      return value;
    });
    return { ...rendered, seen };
  }

  it('is seeded on the first render, not a commit later', async () => {
    const { seen } = await renderRecording({ initialName: 'Hill repeats', type: 'Ride' });

    // The value the very first render produced, before any effect could run.
    expect(seen[0]).toBe('Hill repeats');
    expect(seen).not.toContain('');
  });

  it('keeps an edit when the props change underneath it', async () => {
    const { result, rerender } = await renderHook(
      (props: { initialName?: string; type: 'Ride' | 'Run' }) =>
        useActivityNameGeneration({ startTime: null, ...props }),
      { initialProps: { initialName: 'Hill repeats', type: 'Ride' as const } }
    );

    await act(() => result.current.setName('My own name'));
    await rerender({ initialName: 'Something else', type: 'Run' });

    expect(result.current.name).toBe('My own name');
  });

  it('keeps an empty name the athlete cleared', async () => {
    const { result, rerender } = await renderHook(() =>
      useActivityNameGeneration({ startTime: null, initialName: 'Hill repeats', type: 'Ride' })
    );

    await act(() => result.current.setName(''));
    await rerender(undefined);

    expect(result.current.name).toBe('');
  });
});

describe('recording start time names', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 8, 26, 8, 0));
  });

  afterEach(() => jest.useRealTimers());

  it('preserves an explicit name and subsequent edits when the start changes', async () => {
    const { result, rerender } = await renderHook(
      ({ startTime }: { startTime: number }) =>
        useActivityNameGeneration({
          type: 'Ride',
          initialName: 'Hill repeats',
          startTime,
        }),
      { initialProps: { startTime: new Date(2026, 8, 25, 18, 30).getTime() } }
    );
    expect(result.current.name).toBe('Hill repeats');
    await act(() => result.current.setName('My ride'));
    await rerender({ startTime: new Date(2026, 8, 26, 12, 30).getTime() });
    expect(result.current.name).toBe('My ride');
    await act(() => result.current.setName(''));
    await rerender({ startTime: new Date(2026, 8, 26, 21, 30).getTime() });
    expect(result.current.name).toBe('');
  });
});
