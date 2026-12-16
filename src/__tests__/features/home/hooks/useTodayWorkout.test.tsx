import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useTodayWorkout } from '@/features/home/hooks/useTodayWorkout';
import { getEngine } from '@/shared/native/engine';
import type { FfiPlannedEvent } from 'veloqrs';
import { CLOCK_EDGES, localDay } from '@/__tests__/__shared__/clockEdges';
import { plannedEvent } from '@/__tests__/__shared__/plannedEvent';

// The query answers its read at once, outside any client, and no engine channel is opened.
let mockSyncRead = false;

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: (selector: (state: { isAuthenticated: boolean }) => unknown) =>
    selector({ isAuthenticated: true }),
}));

jest.mock('@/shared/native/useEngineChannel', () => {
  const actual = jest.requireActual('@/shared/native/useEngineChannel');
  return {
    ...actual,
    useEngineChannel: (...args: unknown[]) =>
      mockSyncRead ? undefined : actual.useEngineChannel(...args),
  };
});

jest.mock('@tanstack/react-query', () => {
  const actual = jest.requireActual('@tanstack/react-query');
  return {
    ...actual,
    useQuery: (options: { queryFn: () => unknown }) =>
      mockSyncRead ? { data: options.queryFn(), isLoading: false } : actual.useQuery(options),
  };
});

const mockedGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

beforeEach(() => {
  mockSyncRead = false;
});

describe('a calendar window the engine stores', () => {
  it('re-reads the planned workout after the engine stores a calendar window', async () => {
    const listeners = new Map<string, (payload?: unknown) => void>();
    let oldest = 0;
    let events: FfiPlannedEvent[] = [];
    const syncCalendarEvents = jest.fn();
    mockedGetEngine.mockReturnValue({
      getPlannedEvents: (start: number) => {
        oldest = start;
        return events;
      },
      syncCalendarEvents,
      getBodiesStored: () => 0,
      subscribe: (event: string, listener: (payload?: unknown) => void) => {
        listeners.set(event, listener);
        return () => listeners.delete(event);
      },
    } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    let unmount: (() => void) | undefined;
    try {
      const rendered = await renderHook(() => useTodayWorkout(), { wrapper });
      unmount = rendered.unmount;
      const { result } = rendered;
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.todayWorkout).toBeNull();

      const today = new Date(oldest * 1000).toISOString().slice(0, 10);
      events = [plannedEvent({ id: 1, name: 'Intervals', day: today })];
      await act(() => listeners.get('bodyStored')?.({ kind: 'calendar' }));

      await waitFor(() => expect(result.current.todayWorkout?.name).toBe('Intervals'));
      expect(syncCalendarEvents).not.toHaveBeenCalled();
    } finally {
      await unmount?.();
      client.clear();
    }
  });

  it('re-reads the planned workout when a source is removed or connected', async () => {
    const listeners = new Map<string, (payload?: unknown) => void>();
    let oldest = 0;
    let events: FfiPlannedEvent[] = [];
    mockedGetEngine.mockReturnValue({
      getPlannedEvents: (start: number) => {
        oldest = start;
        return events;
      },
      syncCalendarEvents: jest.fn(),
      getBodiesStored: () => 0,
      subscribe: (event: string, listener: (payload?: unknown) => void) => {
        listeners.set(event, listener);
        return () => listeners.delete(event);
      },
    } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    let unmount: (() => void) | undefined;
    try {
      const rendered = await renderHook(() => useTodayWorkout(), { wrapper });
      unmount = rendered.unmount;
      const { result } = rendered;
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      const today = new Date(oldest * 1000).toISOString().slice(0, 10);
      events = [plannedEvent({ id: 1, name: 'Intervals', day: today })];
      await act(() => listeners.get('settings')?.());
      await waitFor(() => expect(result.current.todayWorkout?.name).toBe('Intervals'));

      events = [];
      await act(() => listeners.get('settings')?.());
      await waitFor(() => expect(result.current.todayWorkout).toBeNull());
    } finally {
      await unmount?.();
      client.clear();
    }
  });
});

/**
 * The engine stocks a forward fortnight, and the banner reads the same window.
 */
describe('the window the banner reads', () => {
  const readWindows: [number, number][] = [];

  function day(offset: number): string {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  let nextId = 1;
  function workout(dayString: string, name: string) {
    return plannedEvent({ id: nextId++, name, day: dayString });
  }

  beforeEach(() => {
    mockSyncRead = true;
    jest.clearAllMocks();
    readWindows.length = 0;
    mockedGetEngine.mockReturnValue({
      getPlannedEvents: (oldest: number, newest: number) => {
        readWindows.push([oldest, newest]);
        return [workout(day(0), 'today'), workout(day(1), 'tomorrow'), workout(day(9), 'later')];
      },
    } as never);
  });

  describe('the planned-workout window', () => {
    vaultIt('reads a forward fortnight', async () => {
      await renderHook(() => useTodayWorkout());

      const [oldest, newest] = readWindows[0];
      const spanDays = (newest + 1 - oldest) / 86400;
      expect(spanDays).toBeCloseTo(15, 0);
    });

    vaultIt('still picks today and tomorrow out of the wider window', async () => {
      const { result } = await renderHook(() => useTodayWorkout());

      expect(result.current.todayWorkout?.name).toBe('today');
      expect(result.current.tomorrowWorkout?.name).toBe('tomorrow');
    });
  });

  describe.each(CLOCK_EDGES)('the planned-workout window on %s', (_name, at) => {
    beforeEach(() => jest.setSystemTime(at));

    it('reads today through fourteen days on, by the local calendar', async () => {
      await renderHook(() => useTodayWorkout());
      const [oldest, newest] = readWindows[0];
      expect(oldest).toBe(Date.parse(`${localDay(at)}T00:00:00Z`) / 1000);
      expect(newest).toBe(Date.parse(`${localDay(at, 14)}T23:59:59Z`) / 1000);
    });

    it('still picks today and tomorrow out of the window', async () => {
      const { result } = await renderHook(() => useTodayWorkout());

      expect(result.current.todayWorkout?.name).toBe('today');
      expect(result.current.tomorrowWorkout?.name).toBe('tomorrow');
    });
  });
});
