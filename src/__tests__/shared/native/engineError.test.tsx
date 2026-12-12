import React from 'react';
import { renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getEngine } from '@/shared/native/engine';
import {
  engineErrorTag,
  engineErrorKey,
  engineErrorMessage,
  engineErrorText,
} from '@/shared/native/engineError';
import { useFitnessScreenRead } from '@/features/fitness/hooks/useFitnessScreenRead';
import {
  NO_FITNESS_PARTS,
  noComparisons,
  summaryComparison,
} from '@/__tests__/__shared__/fitnessScreenRead';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        ...require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ),
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: (select: (s: { isAuthenticated: boolean }) => unknown) =>
        select({ isAuthenticated: true }),
    }),
    () => jest.requireActual('@/shared/app/AuthStore'),
  ])
);

const database = { tag: 'Database', inner: { msg: 'disk' } };

const failing = () => {
  throw database;
};

const engine = {
  subscribe: () => () => undefined,
  getFitnessScreenData: jest.fn(failing),
};

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

afterAll(settleVariants);

describe('statsReadFailure', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/AuthStore', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the engine throws a tagged failure while the stats hooks read it.
   *
   * Expected behaviour: each hook hands the thrown value back as `error` and
   * keeps its empty value apart from it, so a screen can tell a failed read from
   * weeks the athlete did not ride. A read that succeeds carries no error.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    (getEngine as jest.Mock).mockReturnValue(engine);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  describe('stats hooks', () => {
    it('the fitness screen read hands its calendar cards a thrown read rather than an empty year', async () => {
      const { result } = await renderHook(() => useFitnessScreenRead(), { wrapper: wrapper() });
      const { training } = result.current;
      expect(engineErrorTag(training.error)).toBe('Database');
      expect(training.isPending).toBe(false);
      expect(training.data.months).toEqual([]);
      expect(training.data.heatmap).toEqual([]);
    });

    it('a read that answers nothing is not an error', async () => {
      const none = { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 };
      engine.getFitnessScreenData.mockImplementation(
        () =>
          ({
            ...NO_FITNESS_PARTS,
            heatmap: [],
            months: [],
            seasonYear: summaryComparison(0, { currentStats: none, previousStats: none }),
            seasonMonths: [summaryComparison(0, { currentStats: none, previousStats: none })],
            comparisons: noComparisons(0),
          }) as never
      );
      const screen = await renderHook(() => useFitnessScreenRead(), { wrapper: wrapper() });
      expect(screen.result.current.training.isPending).toBe(false);
      expect(screen.result.current.training.error).toBeNull();
    });
  });
});

describe('engineError', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('veloqrs', 1);
    useVariant('@/shared/app/AuthStore', 1);
  });

  /**
   * Scenario: `VeloqError` is a typed enum the bindings carry across, and the
   * shared reader spells the variants rather than importing them, so a consumer
   * naming a failure does not pull the native binding chain in for a string.
   *
   * Expected behaviour: a failure is read off the tag the binding put there. That
   * the tags are exactly the variants Rust declares is a row of the contract
   * table, so a variant added, renamed or removed fails there rather than falling
   * silently into the fallback message at every call site.
   */

  describe('engineErrorTags', () => {
    describe('reading a failure the engine reported', () => {
      it('names the variant off the tag the binding put there', () => {
        expect(engineErrorTag({ tag: 'NotInitialized' })).toBe('NotInitialized');
        expect(engineErrorTag({ tag: 'Database', inner: { msg: 'disk I/O error' } })).toBe(
          'Database'
        );
      });

      it('answers nothing for a failure that is not the engine', () => {
        expect(engineErrorTag(new Error('Catalogue clear did not finish in time'))).toBeUndefined();
        expect(engineErrorTag('Database')).toBeUndefined();
        expect(engineErrorTag({ tag: 'LockFailed' })).toBeUndefined();
        expect(engineErrorTag(null)).toBeUndefined();
        expect(engineErrorTag({ tag: 'SomethingElse' })).toBeUndefined();
      });

      it('tells the engine not being open from the database failing', () => {
        expect(engineErrorKey({ tag: 'NotInitialized' }, 'alerts.failedToClear')).toBe(
          'engine.failure.notOpen'
        );
        expect(
          engineErrorKey({ tag: 'Database', inner: { msg: 'x' } }, 'alerts.failedToClear')
        ).toBe('engine.failure.database');
        expect(engineErrorKey({ tag: 'Busy', inner: { msg: 'x' } }, 'alerts.failedToClear')).toBe(
          'engine.failure.busy'
        );
      });

      vaultIt('names a refused rename off the tag, so no caller reads the message text', () => {
        expect(engineErrorTag({ tag: 'NameTaken', inner: { name: 'Col' } })).toBe('NameTaken');
      });

      it('leaves a failure of our own on the fallback the caller gave', () => {
        expect(engineErrorKey(new Error('did not finish in time'), 'alerts.failedToClear')).toBe(
          'alerts.failedToClear'
        );
      });
    });

    describe("reading the engine's words for a failure", () => {
      it('reads the inner message, not the class name the error carries', () => {
        const thrown = Object.assign(new Error('VeloqError.Database'), {
          tag: 'Database',
          inner: { msg: 'disk I/O error' },
        });
        expect(engineErrorMessage(thrown)).toBe('disk I/O error');
      });

      it('reads the message of a failure that did not come from the engine', () => {
        expect(engineErrorMessage(new Error('Catalogue clear did not finish in time'))).toBe(
          'Catalogue clear did not finish in time'
        );
      });

      it('reads nothing from a value that is neither an error nor the engine', () => {
        expect(engineErrorMessage('Database')).toBe('');
        expect(engineErrorMessage(undefined)).toBe('');
      });
    });
  });

  describe('engineErrorText', () => {
    it('names an engine failure by its tag', () => {
      expect(engineErrorText({ tag: 'Busy' })).toBe('Busy');
    });

    it('falls back to the string form of an error the engine did not tag', () => {
      expect(engineErrorText(new Error('deadline passed'))).toBe('Error: deadline passed');
      expect(engineErrorText('plain text')).toBe('plain text');
    });

    it('does not read a tag the engine does not list', () => {
      expect(engineErrorText({ tag: 'Unlisted' })).toBe('[object Object]');
    });
  });
});
