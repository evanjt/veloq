import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { getEngine } from '@/shared/native/engine';
import {
  useEngineRead,
  engineReadState,
  useEngineSubscription,
  type EngineEvent,
} from '@/shared/native/useEngineSubscription';
import { engineInitReasonKey, engineRecoveryActions } from '@/shared/app/engineInitReason';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/useEngineReady', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useEngineReady', [
    () => ({
      useEngineReady: () => true,
    }),
    () => jest.requireActual('@/shared/native/useEngineReady'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      getEngine: () => mockEngineEngineSubscriptionEventKey,
      isEngineReady: () => true,
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const listeners: Record<string, (() => void)[]> = {};

let value = 'first';

const mockEngine = {
  subscribe: (event: string, cb: () => void) => {
    (listeners[event] ||= []).push(cb);
    return () => {
      listeners[event] = (listeners[event] || []).filter((l) => l !== cb);
    };
  },
  read: () => {
    reads += 1;
    return value;
  },
};

async function fire(event: string): Promise<void> {
  await act(() => {
    for (const cb of listeners[event] ?? []) cb();
  });
}

let reads = 0;

function Probe({ events, other }: { events: EngineEvent[]; other: string }) {
  const readEngine = useEngineRead(events);
  const shown = React.useMemo(
    () => readEngine(() => (getEngine() as unknown as { read: () => string }).read()),
    [readEngine]
  );
  return (
    <Text testID="shown">
      {shown}:{other}
    </Text>
  );
}

function KeyedProbe({ refreshKey, other }: { refreshKey: number; other: string }) {
  const readEngine = useEngineRead([], [refreshKey]);
  const shown = React.useMemo(
    () => readEngine(() => (getEngine() as unknown as { read: () => string }).read()),
    [readEngine]
  );
  return (
    <Text testID="shown">
      {shown}:{other}
    </Text>
  );
}

const subscribed: string[] = [];

const unsubscribed: string[] = [];

const mockEngineEngineSubscriptionEventKey = {
  subscribe: (event: string, cb: () => void) => {
    subscribed.push(event);
    (listeners[event] ||= []).push(cb);
    return () => {
      unsubscribed.push(event);
      listeners[event] = (listeners[event] || []).filter((l) => l !== cb);
    };
  },
};

function ProbeEngineSubscriptionEventKey({ events }: { events: EngineEvent[] }) {
  const trigger = useEngineSubscription(events);
  return <Text testID="trigger">{String(trigger)}</Text>;
}

afterAll(settleVariants);

describe('useEngineSubscription', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useEngineReady', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
  });

  describe('engineReadGeneration', () => {
    beforeAll(() => {
      useVariant('@/shared/native/useEngineReady', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: a screen reads the engine inside a `useMemo` and lists the
     * subscription counter in the deps so the read re-runs when a sync lands. The
     * body never reads that counter, so `exhaustive-deps` calls it an unnecessary
     * dependency and the render gate calls it the sanctioned shape. Doing what
     * `exhaustive-deps` says removes the key, and the read then shows what was
     * true at mount.
     *
     * Expected behaviour: the hook hands back a reader the memo actually calls, so
     * the dependency is real. The reader's identity changes when a subscribed
     * event fires and at no other time, which is what re-runs the read.
     */

    beforeEach(() => {
      for (const key of Object.keys(listeners)) delete listeners[key];
      value = 'first';
      reads = 0;
      mockGetEngine.mockReturnValue(mockEngine as unknown as ReturnType<typeof getEngine>);
    });

    it('re-runs the read when a subscribed event fires', async () => {
      const screen = await render(<Probe events={['activities']} other="a" />);
      expect(screen.getByTestId('shown')).toHaveTextContent('first:a');

      value = 'second';
      await fire('activities');

      expect(screen.getByTestId('shown')).toHaveTextContent('second:a');
    });

    vaultIt(
      'keeps the reader identity stable, so a render nothing announced re-reads nothing',
      async () => {
        const screen = await render(<Probe events={['activities']} other="a" />);
        const before = reads;

        await screen.rerender(<Probe events={['activities']} other="b" />);

        expect(reads).toBe(before);
      }
    );

    it('runs the read when no handle loaded, since a namespace answers its own default', async () => {
      mockGetEngine.mockReturnValue(null);

      function NoEngine() {
        const readEngine = useEngineRead(['activities']);
        const shown = readEngine(() => 'read ran');
        return <Text testID="shown">{String(shown)}</Text>;
      }

      const screen = await render(<NoEngine />);

      expect(screen.getByTestId('shown')).toHaveTextContent('read ran');
    });

    it('re-runs the read when a caller key moves, with no event announced', async () => {
      const screen = await render(<KeyedProbe refreshKey={0} other="a" />);
      expect(screen.getByTestId('shown')).toHaveTextContent('first:a');

      value = 'second';
      await screen.rerender(<KeyedProbe refreshKey={1} other="a" />);

      expect(screen.getByTestId('shown')).toHaveTextContent('second:a');
    });

    vaultIt(
      'keeps the reader stable while the keys are equal, though the array is new',
      async () => {
        const screen = await render(<KeyedProbe refreshKey={3} other="a" />);
        const before = reads;

        await screen.rerender(<KeyedProbe refreshKey={3} other="b" />);

        expect(reads).toBe(before);
      }
    );
  });

  describe('engineReadWipeFailureReason', () => {
    beforeAll(() => {
      useVariant('@/shared/native/useEngineReady', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the launch wipe rejects after the athlete signed in as someone else,
     * so the library still holds the previous athlete's rows and is open.
     *
     * Expected behaviour: the read state is `failed` while the init failure is set,
     * even with an open handle, and the failure names the wipe rather than saying
     * the library could not be opened and is untouched.
     */

    describe('launch wipe failure', () => {
      it('reads as failed with an open handle while the init failure is set', () => {
        expect(engineReadState(true, true)).toBe('failed');
      });

      it('keeps the other states', () => {
        expect(engineReadState(true, false)).toBe('ready');
        expect(engineReadState(false, true)).toBe('failed');
        expect(engineReadState(false, false)).toBe('closed');
      });

      it('gives a failed wipe its own line and a retry', () => {
        expect(engineInitReasonKey('wipeFailed')).toBe('engine.initReason.wipeFailed');
        const retry = jest.fn();
        const actions = engineRecoveryActions('wipeFailed', ((k: string) => k) as never, retry);
        expect(actions.map((a) => a.testID)).toEqual(['engine-retry-button']);
      });
    });
  });
});

vaultDescribe('engineSubscriptionEventKey', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useEngineReady', 0);
    useVariant('@/shared/native/engine', 2);
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the event list arrives as a fresh array literal on every render, so
   * the subscribe effect cannot depend on it directly. It was keyed on a
   * `useMemo` whose only dependency was the very expression it computed, which
   * memoised the value on itself and bought nothing.
   *
   * Expected behaviour: the subscription is set up once for a given set of
   * events and torn down and rebuilt only when that set actually changes, no
   * matter how many times the caller re-renders with a new array.
   */

  beforeEach(() => {
    subscribed.length = 0;
    unsubscribed.length = 0;
    for (const key of Object.keys(listeners)) delete listeners[key];
  });

  describe('the engine subscription key', () => {
    it('does not resubscribe when the caller passes an equal list again', async () => {
      const tree = await render(
        <ProbeEngineSubscriptionEventKey events={['sections', 'groups']} />
      );
      expect(subscribed).toEqual(['sections', 'groups']);

      // A new array literal with the same contents, three times over.
      await tree.rerender(<ProbeEngineSubscriptionEventKey events={['sections', 'groups']} />);
      await tree.rerender(<ProbeEngineSubscriptionEventKey events={['sections', 'groups']} />);
      await tree.rerender(<ProbeEngineSubscriptionEventKey events={['sections', 'groups']} />);

      expect(subscribed).toEqual(['sections', 'groups']);
      expect(unsubscribed).toEqual([]);
    });

    it('resubscribes when the set of events actually changes', async () => {
      const tree = await render(
        <ProbeEngineSubscriptionEventKey events={['sections'] as EngineEvent[]} />
      );
      expect(subscribed).toEqual(['sections']);

      await tree.rerender(
        <ProbeEngineSubscriptionEventKey events={['sections', 'activities'] as EngineEvent[]} />
      );

      expect(unsubscribed).toEqual(['sections']);
      expect(subscribed).toEqual(['sections', 'sections', 'activities']);
    });

    it('treats a reordered list as a different key, because the join is the key', async () => {
      const tree = await render(
        <ProbeEngineSubscriptionEventKey events={['sections', 'groups'] as EngineEvent[]} />
      );
      subscribed.length = 0;
      unsubscribed.length = 0;

      await tree.rerender(
        <ProbeEngineSubscriptionEventKey events={['groups', 'sections'] as EngineEvent[]} />
      );

      expect(unsubscribed).toEqual(['sections', 'groups']);
      expect(subscribed).toEqual(['groups', 'sections']);
    });

    it('bumps the trigger when a subscribed event fires', async () => {
      const tree = await render(
        <ProbeEngineSubscriptionEventKey events={['sections'] as EngineEvent[]} />
      );
      expect(tree.getByTestId('trigger').props.children).toBe('0');

      await act(() => listeners.sections.forEach((l) => l()));

      expect(tree.getByTestId('trigger').props.children).toBe('1');
    });

    it('subscribes to nothing for an empty list, rather than to an empty name', async () => {
      await render(<ProbeEngineSubscriptionEventKey events={[]} />);

      expect(subscribed).toEqual([]);
    });
  });
});
