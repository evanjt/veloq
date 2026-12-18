import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { FfiHoldCause, SyncState, FfiSyncStep, FfiTrackStep, type FfiTrackStage } from 'veloqrs';
import { SyncPill, SYNC_MESSAGE_HOLD_MS } from '@/shared/ui/SyncPill';
import { SYNC_PILL_GRACE_MS, syncPillVisible } from '@/shared/ui/syncPillVisible';
import { getEngine } from '@/shared/native/engine';
import { brand, colors, darkColors, motionPresets, stroke } from '@/theme';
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
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('react-native-safe-area-context', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-safe-area-context', [
    () => ({
      ...jest.requireActual('react-native-safe-area-context'),
      useSafeAreaInsets: () => ({ top: 47, bottom: 24, left: 0, right: 0 }),
    }),
    () => jest.requireActual('react-native-safe-area-context'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

let mockIsDark = false;

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let status: {
  state: SyncState;
  completed?: number;
  total?: number;
  step?: FfiSyncStep;
  stepItemsDone?: number;
  stepItemsTotal?: number;
  tracks?: FfiTrackStage;
} = { state: SyncState.Idle };

const listeners: (() => void)[] = [];

async function announce(next: typeof status) {
  status = next;
  await act(() => listeners.forEach((listener) => listener()));
}

async function wait(ms: number) {
  await act(() => {
    jest.advanceTimersByTime(ms);
  });
}

async function renderPastGrace() {
  const view = await render(<SyncPill />);
  await wait(SYNC_PILL_GRACE_MS);
  return view;
}

const engine = {
  getSyncStatus: jest.fn(() => status),
  subscribe: jest.fn((_channel: string, listener: () => void) => {
    listeners.push(listener);
    return () => {};
  }),
};

function downloading(completed: number, total: number): FfiTrackStage {
  return { step: FfiTrackStep.Downloading, completed, total, percent: 0 };
}

const census = { state: SyncState.Syncing, step: FfiSyncStep.Census };

afterAll(settleVariants);

describe('syncPill', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the launch sync walks a dozen steps, several of them inside a
   * second, and every route reports it.
   * Expected behaviour: the pill passes touches through, draws the status pill on
   * the raised surface with the ring's arc as its only blue, wraps the label
   * while the counts stay whole, keeps each step on screen for a minimum time and
   * cross-fades into the next, and draws nothing once the sync settles.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    listeners.length = 0;
    mockIsDark = false;
    status = { state: SyncState.Idle };
    mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  vaultTest('an idle sync draws nothing', async () => {
    const { queryByTestId } = await render(<SyncPill />);

    expect(queryByTestId('sync-progress-pill')).toBeNull();
  });

  vaultTest('the pill passes touches through', async () => {
    status = { state: SyncState.Syncing, completed: 2, total: 8, step: FfiSyncStep.Wellness };
    const { getByTestId } = await renderPastGrace();

    expect(getByTestId('sync-progress-pill').props.pointerEvents).toBe('none');
  });

  vaultTest.each([
    ['light', false],
    ['dark', true],
  ])('the pill draws the status pill on the raised surface in %s mode', async (_, isDark) => {
    mockIsDark = isDark;
    const palette = isDark ? darkColors : colors;
    status = { state: SyncState.Syncing, completed: 2, total: 8, step: FfiSyncStep.Wellness };
    const { getByTestId } = await renderPastGrace();

    const pill = StyleSheet.flatten(getByTestId('sync-progress-pill').props.style);
    expect(pill.backgroundColor).toBe(palette.surfaceRaised);
    const message = StyleSheet.flatten(getByTestId('sync-progress-pill-title').props.style);
    const counts = StyleSheet.flatten(getByTestId('sync-progress-pill-detail').props.style);
    expect(message.color).toBe(palette.textPrimary);
    expect(counts.color).toBe(palette.textSecondary);

    if (isDark) {
      expect(pill.borderWidth).toBe(stroke.one);
      expect(pill.borderColor).toBe(palette.cardEdge);
    } else {
      expect(pill.borderWidth).toBe(stroke.one);
      expect(pill.borderColor).toBe('rgba(0, 0, 0, 0)');
    }
  });

  vaultTest.each([
    ['light', false],
    ['dark', true],
  ])(
    'the ring turns in the on colour over the track, the only blue, in %s mode',
    async (_, isDark) => {
      mockIsDark = isDark;
      const palette = isDark ? darkColors : colors;
      status = { state: SyncState.Syncing, completed: 2, total: 8, step: FfiSyncStep.Wellness };
      const { getByTestId } = await renderPastGrace();

      const ring = StyleSheet.flatten(getByTestId('sync-progress-mark').props.style);
      expect(ring.borderTopColor).toBe(palette.controlOn);
      expect(ring.borderColor).toBe(palette.track);

      const blues = [brand.blue, brand.blueDark].map((c) => c.toLowerCase());
      const drawn = getByTestId('sync-progress-pill')
        .findAll(() => true)
        .flatMap((node) => Object.values(StyleSheet.flatten(node.props.style) ?? {}))
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.toLowerCase());
      for (const blue of blues) expect(drawn).not.toContain(blue);
    }
  );

  vaultTest("neither palette keeps a fill of the sync pill's own", () => {
    expect(colors).not.toHaveProperty('appColourPillBackground');
    expect(darkColors).not.toHaveProperty('appColourPillBackground');
  });

  vaultTest('a long label wraps and the counts stay whole', async () => {
    status = {
      state: SyncState.Syncing,
      completed: 2,
      total: 11,
      step: FfiSyncStep.RemainingActivities,
      stepItemsDone: 1234,
      stepItemsTotal: 5678,
    };
    const { getByTestId } = await render(<SyncPill />);

    const message = getByTestId('sync-progress-pill-title');
    expect(message.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(message.props.style).flexShrink).toBe(1);

    const counts = getByTestId('sync-progress-pill-detail');
    expect(counts.props.children).toBe('2/11 · 1234/5678');
    expect(counts.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(counts.props.style).flexShrink).toBe(0);

    // The pill never grows past the screen's edges, so the label is what wraps.
    const pill = StyleSheet.flatten(getByTestId('sync-progress-pill').props.style);
    expect(pill.maxWidth).toBe('100%');
  });

  vaultTest('a new step cross-fades in at the message duration', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.Athlete };
    const { getByTestId } = await renderPastGrace();

    const message = getByTestId('sync-progress-pill-title');
    expect(message.props.entering).toBe(motionPresets.message.entering);
    expect(message.props.exiting).toBe(motionPresets.message.exiting);
  });

  test('a step holds the line for the minimum time when the next arrives sooner', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.Athlete };
    const { getByTestId } = await renderPastGrace();

    await wait(200);
    await announce({
      state: SyncState.Syncing,
      completed: 2,
      total: 8,
      step: FfiSyncStep.SportSettings,
    });
    await wait(200);
    await announce({
      state: SyncState.Syncing,
      completed: 3,
      total: 8,
      step: FfiSyncStep.Wellness,
    });

    expect(getByTestId('sync-progress-pill-title').props.children).toBe(
      'settings.syncStep.athlete'
    );
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe('1/8');

    await wait(SYNC_MESSAGE_HOLD_MS - 400 - 1);
    expect(getByTestId('sync-progress-pill-title').props.children).toBe(
      'settings.syncStep.athlete'
    );

    await wait(1);
    expect(getByTestId('sync-progress-pill-title').props.children).toBe(
      'settings.syncStep.wellness'
    );
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe('3/8');
  });

  vaultTest('a step that outlasts the hold changes the line at once', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.Athlete };
    const { getByTestId, getAllByTestId } = await renderPastGrace();

    await wait(SYNC_MESSAGE_HOLD_MS + 500);
    await announce({ state: SyncState.Syncing, completed: 3, total: 8, step: FfiSyncStep.Census });

    expect(getAllByTestId('sync-progress-mark')).toHaveLength(1);
    expect(getByTestId('sync-progress-pill-title').props.children).toBe('settings.syncStep.census');
  });

  vaultTest('the item count inside one step follows at once', async () => {
    status = {
      state: SyncState.Syncing,
      completed: 4,
      total: 8,
      step: FfiSyncStep.Activities,
      stepItemsDone: 12,
      stepItemsTotal: 40,
    };
    const { getByTestId } = await render(<SyncPill />);

    await wait(100);
    await announce({ ...status, stepItemsDone: 13 });

    expect(getByTestId('sync-progress-pill-detail').props.children).toBe('4/8 · 13/40');
  });

  vaultTest('a sync that ends inside the hold stays on its last message, then goes', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.SportSettings };
    const { getByTestId, queryByTestId } = await renderPastGrace();

    await wait(300);
    await announce({ state: SyncState.Idle });

    expect(getByTestId('sync-progress-pill-title').props.children).toBe(
      'settings.syncStep.sportSettings'
    );

    await wait(SYNC_MESSAGE_HOLD_MS);
    expect(queryByTestId('sync-progress-pill')).toBeNull();
  });

  vaultTest('a sync that settles after the hold goes at once', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.SportSettings };
    const { queryByTestId } = await render(<SyncPill />);

    await wait(SYNC_MESSAGE_HOLD_MS);
    await announce({ state: SyncState.Idle });

    expect(queryByTestId('sync-progress-pill')).toBeNull();
  });

  test('a quick sync draws nothing and a long one draws its pill at the grace period', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.Census };
    const { queryByTestId } = await render(<SyncPill />);

    await wait(SYNC_PILL_GRACE_MS - 1);
    expect(queryByTestId('sync-progress-pill')).toBeNull();

    await wait(1);
    expect(queryByTestId('sync-progress-pill')).not.toBeNull();
  });

  vaultTest('a sync that settles inside the grace period never draws', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.Athlete };
    const { queryByTestId } = await render(<SyncPill />);

    await wait(1000);
    await announce({ state: SyncState.Idle });
    await wait(SYNC_PILL_GRACE_MS + SYNC_MESSAGE_HOLD_MS);

    expect(queryByTestId('sync-progress-pill')).toBeNull();
  });

  vaultTest('a step that counts items draws at once', async () => {
    status = {
      state: SyncState.Syncing,
      completed: 5,
      total: 8,
      step: FfiSyncStep.RemainingActivities,
      stepItemsDone: 0,
      stepItemsTotal: 30,
    };
    const { getByTestId } = await render(<SyncPill />);

    expect(getByTestId('sync-progress-pill-detail').props.children).toBe('5/8 · 0/30');
  });

  test('a track download the metadata sync has left draws its count past the grace period', async () => {
    status = { state: SyncState.Idle, tracks: downloading(120, 148) };
    const { getByTestId } = await renderPastGrace();

    expect(getByTestId('sync-progress-pill-title').props.children).toBe(
      'routesScreen.downloadingGps'
    );
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe('120/148');
  });

  test('a track download that ends inside the grace period never draws', async () => {
    status = { state: SyncState.Idle, tracks: downloading(1, 1) };
    const { queryByTestId } = await render(<SyncPill />);

    await wait(1000);
    await announce({ state: SyncState.Idle });
    await wait(SYNC_PILL_GRACE_MS);

    expect(queryByTestId('sync-progress-pill')).toBeNull();
  });

  test('a held track download draws nothing, as the banner draws none', async () => {
    status = {
      state: SyncState.Idle,
      tracks: {
        step: FfiTrackStep.Held,
        completed: 0,
        total: 0,
        percent: 0,
        resumesAtMs: Date.now() + 3_600_000,
        heldCause: FfiHoldCause.Upstream,
      },
    };
    const { queryByTestId } = await renderPastGrace();

    expect(queryByTestId('sync-progress-pill')).toBeNull();
  });

  test('a metadata step running takes the pill over the track download', async () => {
    status = {
      state: SyncState.Syncing,
      completed: 2,
      total: 8,
      step: FfiSyncStep.Wellness,
      tracks: downloading(120, 148),
    };
    const { getByTestId } = await renderPastGrace();

    expect(getByTestId('sync-progress-pill-title').props.children).toBe(
      'settings.syncStep.wellness'
    );
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe('2/8');
  });
});

vaultDescribe('syncPillVisible', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('veloqrs', 1);
    useVariant('react-i18next', 1);
    useVariant('react-native-safe-area-context', 1);
    useVariant('@/shared/app', 1);
  });

  /**
   * Scenario: every app open and every pull raised the sync pill for the census
   * and profile steps of a check that finished in a second.
   * Expected behaviour: a sync is quiet until it passes the grace period or a
   * step reports an item count, and an idle or failed sync draws nothing.
   */

  test('a census step one second in stays hidden', () => {
    expect(syncPillVisible(census, 1000)).toBe(false);
  });

  test('the same step shows once the grace period has passed', () => {
    expect(syncPillVisible(census, SYNC_PILL_GRACE_MS - 1)).toBe(false);
    expect(syncPillVisible(census, SYNC_PILL_GRACE_MS)).toBe(true);
  });

  test('a step with an item count shows at once', () => {
    const remaining = {
      state: SyncState.Syncing,
      step: FfiSyncStep.RemainingActivities,
      stepItemsDone: 0,
      stepItemsTotal: 40,
    };
    expect(syncPillVisible(remaining, 0)).toBe(true);
  });

  test('a step with a zero count is still a quiet one', () => {
    expect(syncPillVisible({ ...census, stepItemsDone: 0, stepItemsTotal: 0 }, 10)).toBe(false);
  });

  test.each([[SyncState.Idle], [SyncState.Paused], [SyncState.AuthExpired]])(
    '%s draws nothing',
    (state) => {
      expect(syncPillVisible({ state, stepItemsTotal: 40 }, 99_999)).toBe(false);
      expect(syncPillVisible(null, 99_999)).toBe(false);
    }
  );
});
