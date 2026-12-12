/* eslint-disable @typescript-eslint/no-explicit-any */

import React from 'react';
import { render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Text } from 'react-native';
import {
  focusManager,
  useQuery,
  type QueryClient,
  QueryObserver,
  onlineManager,
} from '@tanstack/react-query';

jest.mock('@/i18n', () => ({
  i18n: { t: (key: string) => key },
}));

// The module registers its AppState listener at import time, so the spy has to
// be in place before the deferred require below.
const capturedAppStateListeners: ((status: string) => void)[] = [];
jest.spyOn(AppState, 'addEventListener').mockImplementation((event: any, listener: any) => {
  if (event === 'change') capturedAppStateListeners.push(listener);
  return { remove: jest.fn() } as any;
});

const removeItemSpy = jest.spyOn(AsyncStorage, 'removeItem').mockResolvedValue();

const getItemSpy = jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(null);

const QueryProviderModule =
  require('@/shared/query/QueryProvider') as typeof import('@/shared/query/QueryProvider');

const { QueryProvider } = QueryProviderModule;

const queryClient: QueryClient = QueryProviderModule.queryClient;

const readsAtImport = getItemSpy.mock.calls.map((call) => call[0]);

function Probe({ queryFn, cacheKey }: { queryFn: () => Promise<string>; cacheKey: string }) {
  const { data } = useQuery({ queryKey: [cacheKey], queryFn });
  return <Text>{data ?? 'no data'}</Text>;
}

function failOnce() {
  let calls = 0;
  return {
    fn: async () => {
      calls += 1;
      if (calls === 1) throw new Error('database is locked');
      return 'rows';
    },
    calls: () => calls,
  };
}

describe('queryProvider', () => {
  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * QueryProvider
   *
   * Scenario: every queryFn in the tree reads the on-device engine, which rebuilds
   * any key from SQLite faster than AsyncStorage can be read and parsed.
   * Expected behaviour: a plain client provider with no persister, the first query
   * running on the first render, and no storage writes.
   */

  describe('QueryProvider', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      queryClient.clear();
    });

    describe('client defaults', () => {
      vaultIt('configures staleTime, gcTime, network mode, retry, and refetch flags', () => {
        const defaults = queryClient.getDefaultOptions().queries!;
        expect(defaults.staleTime).toBe(1000 * 60 * 5);
        expect(defaults.gcTime).toBe(1000 * 60 * 60 * 2);
        expect(defaults.networkMode).toBe('always');
        expect(defaults.retry).toBe(2);
        expect(defaults.refetchOnMount).toBe(false);
        expect(defaults.refetchOnWindowFocus).toBe(false);
        expect(defaults.refetchOnReconnect).toBe(true);
      });
    });

    describe('storage use', () => {
      it('removes nothing from AsyncStorage on mount', async () => {
        await render(
          <QueryProvider>
            <></>
          </QueryProvider>
        );
        expect(removeItemSpy).not.toHaveBeenCalled();
      });
    });

    describe('no persister', () => {
      it('never reads the cache blob back, at import or on mount', async () => {
        await render(
          <QueryProvider>
            <></>
          </QueryProvider>
        );
        const keysRead = [...readsAtImport, ...getItemSpy.mock.calls.map((call) => call[0])];
        expect(keysRead).not.toContain('veloq-query-cache');
      });

      vaultIt(
        'runs the first query on the first render, with no restore step between',
        async () => {
          const queryFn = jest.fn().mockResolvedValue('engine');
          await render(
            <QueryProvider>
              <Probe queryFn={queryFn} cacheKey="first" />
            </QueryProvider>
          );
          expect(queryFn).toHaveBeenCalledTimes(1);
        }
      );

      it('mounts the module singleton, so a seeded key is read without a fetch', async () => {
        queryClient.setQueryData(['seeded'], 'from cache');
        const queryFn = jest.fn().mockResolvedValue('engine');
        const { getByText } = await render(
          <QueryProvider>
            <Probe queryFn={queryFn} cacheKey="seeded" />
          </QueryProvider>
        );
        expect(getByText('from cache')).toBeTruthy();
        expect(queryFn).not.toHaveBeenCalled();
      });
    });

    describe('rendering', () => {
      vaultIt('renders children inside the provider', async () => {
        const { getByText } = await render(
          <QueryProvider>
            <Text>child marker</Text>
          </QueryProvider>
        );
        expect(getByText('child marker')).toBeTruthy();
      });
    });

    describe('AppState to focusManager sync', () => {
      it('registers a change listener that maps active/background to focus state', () => {
        expect(capturedAppStateListeners.length).toBeGreaterThan(0);
        const transitions: [string, boolean][] = [
          ['active', true],
          ['background', false],
        ];
        for (const [status, focused] of transitions) {
          const spy = jest.spyOn(focusManager, 'setFocused').mockImplementation(() => {});
          capturedAppStateListeners[0](status);
          expect(spy).toHaveBeenCalledWith(focused);
          spy.mockRestore();
        }
      });
    });
  });
});

describe('localReadQuery', () => {
  /**
   * Query client network mode
   *
   * Scenario: the device is offline and an engine read throws once (a busy lock).
   * Expected behaviour: a query that sets no options of its own retries and
   * resolves, because every queryFn in the app reads on-device SQLite and is not
   * gated on connectivity. The app has no mutation and no query that fetches.
   */

  describe('query client default network mode', () => {
    beforeEach(() => {
      queryClient.clear();
      onlineManager.setOnline(false);
    });
    afterEach(() => {
      onlineManager.setOnline(true);
      queryClient.clear();
    });

    it('retries a failed read while the online manager says offline', async () => {
      const read = failOnce();
      const observer = new QueryObserver(queryClient, {
        queryKey: ['local'],
        queryFn: read.fn,
        retryDelay: 0,
      });
      const result = await new Promise<string>((resolve, reject) => {
        const unsubscribe = observer.subscribe((r) => {
          if (r.status === 'success') {
            unsubscribe();
            resolve(r.data as string);
          } else if (r.status === 'error') {
            unsubscribe();
            reject(r.error);
          }
        });
      });
      expect(result).toBe('rows');
      expect(read.calls()).toBe(2);
    });

    it('runs the first attempt of a read while offline', async () => {
      const data = await queryClient.fetchQuery({
        queryKey: ['first'],
        queryFn: async () => 7,
      });
      expect(data).toBe(7);
    });
  });
});
