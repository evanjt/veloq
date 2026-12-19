import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { FfiHoldCause, SyncState, FfiSyncStep, FfiTrackStep, type FfiTrackStage } from 'veloqrs';
import { SyncPill, SYNC_MESSAGE_HOLD_MS } from '@/shared/ui/SyncPill';
import {
  advanceNotice,
  NO_NOTICE,
  noticeNextChange,
  noticePhase,
  NOTICE_HOLD_MS,
  NOTICE_ORDER,
  SYNC_NOTICE_THRESHOLD_MS,
  SYNC_PILL_GRACE_MS,
  syncIndicator,
  syncPillVisible,
  type NoticeRun,
  type NoticeState,
} from '@/shared/ui/syncPillVisible';
import {
  closeJobsBar,
  JOBS_BAR_HOLD_MS,
  jobsBarNextChange,
  jobsBarPhase,
  openJobsBar,
} from '@/shared/ui/jobsBarPhase';
import { getEngine } from '@/shared/native/engine';
import { brand, colors, darkColors, duration, motionPresets, stroke } from '@/theme';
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
  await wait(SYNC_NOTICE_THRESHOLD_MS);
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

  vaultTest(
    'a long label stays whole on its own line and the counts stay in the title',
    async () => {
      status = {
        state: SyncState.Syncing,
        completed: 2,
        total: 11,
        step: FfiSyncStep.RemainingActivities,
        stepItemsDone: 1234,
        stepItemsTotal: 5678,
      };
      const { getByTestId } = await renderPastGrace();

      const message = getByTestId('sync-progress-pill-title');
      expect(message.props.children).toBe('notice.updating 2/11 · 1234/5678');
      expect(message.props.numberOfLines).toBeUndefined();
      expect(StyleSheet.flatten(message.props.style).flexShrink).toBe(1);

      const label = getByTestId('sync-progress-pill-detail');
      expect(label.props.children).toBe('settings.syncStep.remainingActivities');
      expect(label.props.numberOfLines).toBeUndefined();
      expect(StyleSheet.flatten(label.props.style).flexShrink).toBe(0);

      // The pill never grows past the screen's edges, so the label is what wraps.
      const pill = StyleSheet.flatten(getByTestId('sync-progress-pill').props.style);
      expect(pill.maxWidth).toBe('100%');
    }
  );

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

    expect(getByTestId('sync-progress-pill-title').props.children).toBe('notice.updating 1/8');
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe(
      'settings.syncStep.athlete'
    );

    await wait(SYNC_MESSAGE_HOLD_MS - 400 - 1);
    expect(getByTestId('sync-progress-pill-title').props.children).toBe('notice.updating 1/8');
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe(
      'settings.syncStep.athlete'
    );

    await wait(1);
    expect(getByTestId('sync-progress-pill-title').props.children).toBe('notice.updating 3/8');
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe(
      'settings.syncStep.wellness'
    );
  });

  vaultTest('a step that outlasts the hold changes the line at once', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.Athlete };
    const { getByTestId, getAllByTestId } = await renderPastGrace();

    await wait(SYNC_MESSAGE_HOLD_MS + 500);
    await announce({ state: SyncState.Syncing, completed: 3, total: 8, step: FfiSyncStep.Census });

    expect(getAllByTestId('sync-progress-mark')).toHaveLength(1);
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe(
      'settings.syncStep.census'
    );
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
    const { getByTestId } = await renderPastGrace();

    await wait(100);
    await announce({ ...status, stepItemsDone: 13 });

    expect(getByTestId('sync-progress-pill-title').props.children).toBe(
      'notice.updating 4/8 · 13/40'
    );
  });

  vaultTest('a sync that ends inside the hold stays on its last message, then goes', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.SportSettings };
    const { getByTestId, queryByTestId } = await renderPastGrace();

    await wait(300);
    await announce({ state: SyncState.Idle });

    expect(getByTestId('sync-progress-pill-detail').props.children).toBe(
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

    await wait(SYNC_NOTICE_THRESHOLD_MS - 1);
    expect(queryByTestId('sync-progress-pill')).toBeNull();

    await wait(1);
    expect(queryByTestId('sync-progress-pill')).not.toBeNull();
  });

  vaultTest('a sync that settles inside the grace period never draws', async () => {
    status = { state: SyncState.Syncing, completed: 1, total: 8, step: FfiSyncStep.Athlete };
    const { queryByTestId } = await render(<SyncPill />);

    await wait(1000);
    await announce({ state: SyncState.Idle });
    await wait(SYNC_NOTICE_THRESHOLD_MS + SYNC_MESSAGE_HOLD_MS);

    expect(queryByTestId('sync-progress-pill')).toBeNull();
  });

  vaultTest('a step that counts items waits for the threshold', async () => {
    status = {
      state: SyncState.Syncing,
      completed: 5,
      total: 8,
      step: FfiSyncStep.RemainingActivities,
      stepItemsDone: 0,
      stepItemsTotal: 30,
    };
    const { getByTestId, queryByTestId } = await render(<SyncPill />);
    expect(queryByTestId('sync-progress-pill')).toBeNull();

    await wait(SYNC_NOTICE_THRESHOLD_MS);

    expect(getByTestId('sync-progress-pill-title').props.children).toBe(
      'notice.updating 5/8 · 0/30'
    );
  });

  test('a track download the metadata sync has left draws its count past the grace period', async () => {
    status = { state: SyncState.Idle, tracks: downloading(120, 148) };
    const { getByTestId } = await renderPastGrace();

    expect(getByTestId('sync-progress-pill-title').props.children).toBe('notice.updating 120/148');
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe(
      'routesScreen.downloadingGps'
    );
  });

  test('a track download that ends inside the grace period never draws', async () => {
    status = { state: SyncState.Idle, tracks: downloading(1, 1) };
    const { queryByTestId } = await render(<SyncPill />);

    await wait(1000);
    await announce({ state: SyncState.Idle });
    await wait(SYNC_NOTICE_THRESHOLD_MS);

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

    expect(getByTestId('sync-progress-pill-title').props.children).toBe('notice.updating 2/8');
    expect(getByTestId('sync-progress-pill-detail').props.children).toBe(
      'settings.syncStep.wellness'
    );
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

  test('the same step shows once the notice threshold has passed', () => {
    expect(syncPillVisible(census, SYNC_NOTICE_THRESHOLD_MS - 1)).toBe(false);
    expect(syncPillVisible(census, SYNC_NOTICE_THRESHOLD_MS)).toBe(true);
  });

  test('a step with an item count waits for the threshold too', () => {
    const remaining = {
      state: SyncState.Syncing,
      step: FfiSyncStep.RemainingActivities,
      stepItemsDone: 0,
      stepItemsTotal: 40,
    };
    expect(syncPillVisible(remaining, 0)).toBe(false);
    expect(syncIndicator(remaining, SYNC_PILL_GRACE_MS)).toBe('ring');
    expect(syncPillVisible(remaining, SYNC_NOTICE_THRESHOLD_MS)).toBe(true);
  });

  test('a refresh under the threshold shows the ring and no notice', () => {
    expect(syncIndicator(census, 0)).toBe('none');
    expect(syncIndicator(census, SYNC_PILL_GRACE_MS)).toBe('ring');
    expect(syncIndicator(census, SYNC_NOTICE_THRESHOLD_MS - 1)).toBe('ring');
    expect(syncIndicator(census, SYNC_NOTICE_THRESHOLD_MS)).toBe('notice');
  });

  test('work that needs the athlete raises a notice at once', () => {
    expect(syncIndicator({ state: SyncState.Idle }, 0, true)).toBe('notice');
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

describe('noticePhase', () => {
  const SINCE = 1000;
  const BRANCH = duration.standard;
  const FOLD = duration.exit;

  function signInRun(overrides: Partial<NoticeRun> = {}): NoticeRun {
    return { key: 'signIn', since: SINCE, startedAt: SINCE, endedAt: null, ...overrides };
  }

  test('a notice holds about three seconds, long enough to read one short line', () => {
    expect(NOTICE_HOLD_MS).toBe(3000);
  });

  test('offline, sign-in and a job that stopped early fold out, never routine work', () => {
    expect(NOTICE_ORDER).toEqual(['offline', 'signIn', 'job']);
  });

  test('a notice branches for the standard duration, then stays open for the hold', () => {
    const run = signInRun();
    expect(noticePhase(run, SINCE, false)).toBe('branching');
    expect(noticePhase(run, SINCE + BRANCH - 1, false)).toBe('branching');
    expect(noticePhase(run, SINCE + BRANCH, false)).toBe('open');
    expect(noticePhase(run, SINCE + BRANCH + NOTICE_HOLD_MS - 1, false)).toBe('open');
  });

  test('a notice folds for the exit duration once the hold ends, then is folded', () => {
    const run = signInRun();
    const foldStart = SINCE + BRANCH + NOTICE_HOLD_MS;
    expect(noticePhase(run, foldStart, false)).toBe('folding');
    expect(noticePhase(run, foldStart + FOLD - 1, false)).toBe('folding');
    expect(noticePhase(run, foldStart + FOLD, false)).toBe('folded');
  });

  test('a state that ends while the notice is branching folds at once', () => {
    const run = signInRun({ endedAt: SINCE + 100 });
    expect(noticePhase(run, SINCE + 100, false)).toBe('folding');
    expect(noticePhase(run, SINCE + 100 + FOLD - 1, false)).toBe('folding');
    expect(noticePhase(run, SINCE + 100 + FOLD, false)).toBe('folded');
  });

  test('a state that ends while the notice is open folds at once', () => {
    const endedAt = SINCE + BRANCH + 2000;
    const run = signInRun({ endedAt });
    expect(noticePhase(run, endedAt, false)).toBe('folding');
    expect(noticePhase(run, endedAt + FOLD, false)).toBe('folded');
  });

  test('a notice that is out keeps its place while its state holds', () => {
    const first = advanceNotice(NO_NOTICE, { signIn: SINCE }, SINCE, false);
    const later = advanceNotice(first, { signIn: SINCE, offline: 3000 }, 3000, false);
    expect(later.run?.key).toBe('signIn');
    expect(later.run?.endedAt).toBeNull();
  });

  test('a state that arrives while a notice is open branches once that notice has folded', () => {
    const held = { signIn: SINCE, offline: 3000 };
    const withOffline = advanceNotice(
      advanceNotice(NO_NOTICE, { signIn: SINCE }, SINCE, false),
      held,
      3000,
      false
    );
    const foldedAt = SINCE + BRANCH + NOTICE_HOLD_MS + FOLD;

    expect(advanceNotice(withOffline, held, foldedAt - 1, false).run?.key).toBe('signIn');

    const next = advanceNotice(withOffline, held, foldedAt, false);
    expect(next.run).toEqual({ key: 'offline', since: 3000, startedAt: foldedAt, endedAt: null });
    expect(noticePhase(next.run!, foldedAt, false)).toBe('branching');
  });

  test('a notice whose state ends while open folds at once, then the waiting state branches', () => {
    const first = advanceNotice(NO_NOTICE, { signIn: SINCE }, SINCE, false);
    const withOffline = advanceNotice(first, { signIn: SINCE, offline: 2000 }, 2000, false);
    const ended = advanceNotice(withOffline, { offline: 2000 }, 3000, false);
    expect(ended.run?.endedAt).toBe(3000);
    expect(noticePhase(ended.run!, 3000, false)).toBe('folding');

    const next = advanceNotice(ended, { offline: 2000 }, 3000 + FOLD, false);
    expect(next.run).toEqual({
      key: 'offline',
      since: 2000,
      startedAt: 3000 + FOLD,
      endedAt: null,
    });
  });

  test('a state that has had its notice is not shown again while it still holds', () => {
    const first = advanceNotice(NO_NOTICE, { signIn: SINCE }, SINCE, false);
    const foldedAt = SINCE + BRANCH + NOTICE_HOLD_MS + FOLD;
    const after: NoticeState = advanceNotice(first, { signIn: SINCE }, foldedAt + 500, false);
    expect(after.run?.key).toBe('signIn');
    expect(noticePhase(after.run!, foldedAt + 500, false)).toBe('folded');
    expect(after.announced).toEqual({ signIn: SINCE });
  });

  test('the next change is each phase boundary in turn, and none once folded', () => {
    const run = signInRun();
    const foldStart = SINCE + BRANCH + NOTICE_HOLD_MS;
    expect(noticeNextChange(run, SINCE, false)).toBe(SINCE + BRANCH);
    expect(noticeNextChange(run, SINCE + BRANCH, false)).toBe(foldStart);
    expect(noticeNextChange(run, foldStart, false)).toBe(foldStart + FOLD);
    expect(noticeNextChange(run, foldStart + FOLD, false)).toBeNull();
  });

  test('the next change of a notice whose state ended is the end of its fold', () => {
    const run = signInRun({ endedAt: SINCE + 100 });
    expect(noticeNextChange(run, SINCE + 100, false)).toBe(SINCE + 100 + FOLD);
    expect(noticeNextChange(run, SINCE + 100 + FOLD, false)).toBeNull();
  });

  test('a state that ends after its notice has folded does not fold the notice again', () => {
    const first = advanceNotice(NO_NOTICE, { signIn: SINCE }, SINCE, false);
    const foldedAt = SINCE + BRANCH + NOTICE_HOLD_MS + FOLD;
    const after = advanceNotice(first, {}, foldedAt + 500, false);
    expect(after.run?.endedAt).toBeNull();
    expect(noticePhase(after.run!, foldedAt + 500, false)).toBe('folded');
  });
});

vaultDescribe('noticePhase under reduce motion and two held states', () => {
  const SINCE = 1000;

  function foldedAt(startedAt: number, reduceMotion: boolean): number {
    const branch = reduceMotion ? duration.quick : duration.standard;
    const fold = reduceMotion ? duration.quick : duration.exit;
    return startedAt + branch + NOTICE_HOLD_MS + fold;
  }

  test('reduce motion branches and folds for the quick duration and holds for the same three seconds', () => {
    const state = advanceNotice(NO_NOTICE, { signIn: SINCE }, SINCE, true);
    const run = state.run!;
    expect(noticePhase(run, SINCE + duration.quick - 1, true)).toBe('branching');
    expect(noticePhase(run, SINCE + duration.quick, true)).toBe('open');
    expect(noticePhase(run, SINCE + duration.quick + NOTICE_HOLD_MS, true)).toBe('folding');
    expect(noticePhase(run, foldedAt(SINCE, true), true)).toBe('folded');
  });

  test('reduce motion folds at the quick duration when the state ends while open', () => {
    const state = advanceNotice(NO_NOTICE, { signIn: SINCE }, SINCE, true);
    const endedAt = SINCE + duration.quick + 2000;
    const ended = advanceNotice(state, {}, endedAt, true);
    expect(noticePhase(ended.run!, endedAt + duration.quick - 1, true)).toBe('folding');
    expect(noticePhase(ended.run!, endedAt + duration.quick, true)).toBe('folded');
  });

  test.each([false, true])(
    'offline and a refused sign-in held at once take their turns in that order (reduce motion %s)',
    (reduceMotion) => {
      const held = { offline: SINCE, signIn: SINCE };
      const order: string[] = [];
      let state: NoticeState = NO_NOTICE;
      let now = SINCE;
      for (let i = 0; i < 2; i++) {
        state = advanceNotice(state, held, now, reduceMotion);
        order.push(state.run!.key);
        now = foldedAt(state.run!.startedAt, reduceMotion);
      }
      expect(order).toEqual(['offline', 'signIn']);
    }
  );

  test('the second notice starts when the first has folded, not when its state arrived', () => {
    const held = { offline: SINCE, signIn: SINCE };
    const first = advanceNotice(NO_NOTICE, held, SINCE, false);
    const second = advanceNotice(first, held, foldedAt(SINCE, false), false);
    expect(second.run).toEqual({
      key: 'signIn',
      since: SINCE,
      startedAt: foldedAt(SINCE, false),
      endedAt: null,
    });
  });
});

describe('jobs bar phase', () => {
  const grow = duration.standard;
  const fold = duration.exit;

  it('grows, stays open untouched for the hold, then folds', () => {
    const run = openJobsBar(1000);
    expect(jobsBarPhase(run, 1000, false)).toBe('opening');
    expect(jobsBarPhase(run, 1000 + grow, false)).toBe('open');
    expect(jobsBarPhase(run, 1000 + grow + JOBS_BAR_HOLD_MS - 1, false)).toBe('open');
    expect(jobsBarPhase(run, 1000 + grow + JOBS_BAR_HOLD_MS, false)).toBe('closing');
    expect(jobsBarPhase(run, 1000 + grow + JOBS_BAR_HOLD_MS + fold, false)).toBe('closed');
  });

  it('folds at once on a close, then rests closed', () => {
    const run = closeJobsBar(openJobsBar(1000), 1500);
    expect(jobsBarPhase(run, 1500, false)).toBe('closing');
    expect(jobsBarPhase(run, 1500 + fold, false)).toBe('closed');
  });

  it('a close of a bar already folding keeps its first fold', () => {
    const closed = closeJobsBar(openJobsBar(1000), 1500);
    expect(closeJobsBar(closed, 1600)).toEqual(closed);
  });

  it('reports the next moment the phase changes, and none once closed', () => {
    const run = openJobsBar(0);
    expect(jobsBarNextChange(run, 0, false)).toBe(grow);
    expect(jobsBarNextChange(run, grow, false)).toBe(grow + JOBS_BAR_HOLD_MS);
    expect(jobsBarNextChange(run, grow + JOBS_BAR_HOLD_MS + fold, false)).toBeNull();
  });
});
