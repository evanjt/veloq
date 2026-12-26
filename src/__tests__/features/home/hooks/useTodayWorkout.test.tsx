import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useTodayWorkout } from '@/features/home/hooks/useTodayWorkout';
import { useClosedScreenInvalidation } from '@/shared/query/useClosedScreenInvalidation';
import { getEngine } from '@/shared/native/engine';
import {
  FfiStartableGroup,
  FfiWeekPlanKind,
  type FfiPlannedEvent,
  type FfiWeekPlanLine,
} from 'veloqrs';
import { CLOCK_EDGES, localDay } from '@/__tests__/__shared__/clockEdges';
import { formatLocalDate } from '@/shared/time/localDay';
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

/** The engine's answer of what is still to do: the entries under `keys`, each in today's group. */
function startable(keys: () => string[]) {
  return () => keys().map((key) => ({ group: FfiStartableGroup.Today, key }));
}

beforeEach(() => {
  mockSyncRead = false;
});

describe('a calendar window the engine stores', () => {
  it('re-reads the planned workout after the engine stores a calendar window', async () => {
    const listeners = new Map<string, Set<(payload?: unknown) => void>>();
    let oldest = 0;
    let events: FfiPlannedEvent[] = [];
    const syncCalendarEvents = jest.fn();
    mockedGetEngine.mockReturnValue({
      getWeekPlan: () => [],
      getPlannedEvents: (start: number) => {
        oldest = start;
        return events;
      },
      startableEntries: startable(() => events.map((e) => e.key)),
      syncCalendarEvents,
      getBodiesStored: () => 0,
      subscribe: (event: string, listener: (payload?: unknown) => void) => {
        const held = listeners.get(event) ?? new Set();
        held.add(listener);
        listeners.set(event, held);
        return () => held.delete(listener);
      },
    } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    let unmount: (() => void) | undefined;
    try {
      const rendered = await renderHook(
        () => {
          useClosedScreenInvalidation();
          return useTodayWorkout();
        },
        { wrapper }
      );
      unmount = rendered.unmount;
      const { result } = rendered;
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.todayWorkout).toBeNull();

      const today = new Date(oldest * 1000).toISOString().slice(0, 10);
      events = [plannedEvent({ id: 1, name: 'Intervals', day: today })];
      await act(() => {
        listeners.get('bodyStored')?.forEach((listener) => listener({ kind: 'calendar' }));
      });

      await waitFor(() => expect(result.current.todayWorkout?.name).toBe('Intervals'));
      expect(syncCalendarEvents).not.toHaveBeenCalled();
    } finally {
      await unmount?.();
      client.clear();
    }
  });

  it('re-reads the planned workout when a source is removed or connected', async () => {
    const listeners = new Map<string, Set<(payload?: unknown) => void>>();
    let oldest = 0;
    let events: FfiPlannedEvent[] = [];
    mockedGetEngine.mockReturnValue({
      getWeekPlan: () => [],
      getPlannedEvents: (start: number) => {
        oldest = start;
        return events;
      },
      startableEntries: startable(() => events.map((e) => e.key)),
      syncCalendarEvents: jest.fn(),
      getBodiesStored: () => 0,
      subscribe: (event: string, listener: (payload?: unknown) => void) => {
        const held = listeners.get(event) ?? new Set();
        held.add(listener);
        listeners.set(event, held);
        return () => held.delete(listener);
      },
    } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    let unmount: (() => void) | undefined;
    try {
      const rendered = await renderHook(
        () => {
          useClosedScreenInvalidation();
          return useTodayWorkout();
        },
        { wrapper }
      );
      unmount = rendered.unmount;
      const { result } = rendered;
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      const today = new Date(oldest * 1000).toISOString().slice(0, 10);
      events = [plannedEvent({ id: 1, name: 'Intervals', day: today })];
      await act(() => listeners.get('settings')?.forEach((listener) => listener()));
      await waitFor(() => expect(result.current.todayWorkout?.name).toBe('Intervals'));

      events = [];
      await act(() => listeners.get('settings')?.forEach((listener) => listener()));
      await waitFor(() => expect(result.current.todayWorkout).toBeNull());
    } finally {
      await unmount?.();
      client.clear();
    }
  });
});

describe('a line the athlete plans for today', () => {
  it('appears once the calendar channel fires', async () => {
    const listeners = new Map<string, Set<(payload?: unknown) => void>>();
    let lines: FfiWeekPlanLine[] = [];
    mockedGetEngine.mockReturnValue({
      getWeekPlan: () => lines,
      getPlannedEvents: () => [],
      startableEntries: startable(() => lines.map((l) => l.id)),
      syncCalendarEvents: jest.fn(),
      getBodiesStored: () => 0,
      subscribe: (event: string, listener: (payload?: unknown) => void) => {
        const held = listeners.get(event) ?? new Set();
        held.add(listener);
        listeners.set(event, held);
        return () => held.delete(listener);
      },
    } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    let unmount: (() => void) | undefined;
    try {
      const rendered = await renderHook(
        () => {
          useClosedScreenInvalidation();
          return useTodayWorkout();
        },
        { wrapper }
      );
      unmount = rendered.unmount;
      const { result } = rendered;
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.todayLines).toEqual([]);

      lines = [
        {
          id: 'l1',
          activityIds: [],
          day: formatLocalDate(new Date()),
          name: 'Easy run',
          kind: FfiWeekPlanKind.Session,
        } as unknown as FfiWeekPlanLine,
      ];
      await act(() => listeners.get('calendar')?.forEach((listener) => listener()));

      await waitFor(() => expect(result.current.todayLines).toHaveLength(1));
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
    // Built on the first read, so the days follow the clock each case sets.
    let built: FfiPlannedEvent[] | undefined;
    const held = () =>
      (built ??= [workout(day(0), 'today'), workout(day(1), 'tomorrow'), workout(day(9), 'later')]);
    mockedGetEngine.mockReturnValue({
      getWeekPlan: () => [],
      getPlannedEvents: (oldest: number, newest: number) => {
        readWindows.push([oldest, newest]);
        return held();
      },
      startableEntries: startable(() => held().map((e) => e.key)),
    } as never);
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

/**
 * A workout the source paired with an activity is done, and a line of the week plan already
 * recorded from is done too, so the banner moves past both.
 */
describe('an answered workout and line on the banner', () => {
  const today = formatLocalDate(new Date());
  let events: FfiPlannedEvent[] = [];
  let weekLines: FfiWeekPlanLine[] = [];
  // The keys the engine says no activity has answered.
  let open: string[] = [];

  function planLine(patch: Partial<FfiWeekPlanLine>): FfiWeekPlanLine {
    return {
      id: 'l1',
      activityIds: [],
      week: today,
      day: today,
      sport: 'Run',
      text: 'Easy run',
      steps: [],
      follow: false,
      kind: FfiWeekPlanKind.Session,
      position: 0,
      createdAt: 0,
      updatedAt: 0,
      ...patch,
    } as FfiWeekPlanLine;
  }

  beforeEach(() => {
    mockSyncRead = true;
    jest.clearAllMocks();
    events = [];
    weekLines = [];
    open = [];
    mockedGetEngine.mockReturnValue({
      getWeekPlan: () => weekLines,
      getPlannedEvents: () => events,
      startableEntries: startable(() => open),
    } as never);
  });

  it('shows the next workout the source has not paired', () => {
    events = [
      plannedEvent({ id: 1, name: 'answered', day: today, pairedActivityId: 'i1' }),
      plannedEvent({ id: 2, name: 'open', day: today }),
    ];
    open = ['2'];
    const { result } = renderHook(() => useTodayWorkout());
    expect(result.current.todayWorkout?.name).toBe('open');
  });

  it('shows no workout for today when every one is paired', () => {
    events = [plannedEvent({ id: 1, name: 'answered', day: today, pairedActivityId: 'i1' })];
    const { result } = renderHook(() => useTodayWorkout());
    expect(result.current.todayWorkout).toBeNull();
  });

  it('leaves out a plan line already recorded from', () => {
    weekLines = [
      planLine({ id: 'done', activityIds: ['i1'] }),
      planLine({ id: 'open', text: 'Hills' }),
    ];
    open = ['open'];
    const { result } = renderHook(() => useTodayWorkout());
    expect(result.current.todayLines.map((l) => l.id)).toEqual(['open']);
  });
});
