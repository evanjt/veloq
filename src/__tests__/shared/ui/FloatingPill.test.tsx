/**
 * Scenario: a status notice used to drop from the top centre of every route, so on a
 * screen with a title bar it covered the title, and on a large-title screen the first row.
 * And more than one status can have something to say at once.
 *
 * Expected behaviour: a notice comes out of the jobs mark, or with no mark in front out of the
 * header row. It sits in that row, its near edge `spacing.xs` from the box, growing toward the
 * centre and no wider than half the bar. Only a state that needs the athlete folds out: offline,
 * or a source refusing sign-in; routine work rests on the mark. One notice is out at a time, the
 * others wait their turn, and once it has folded nothing floats. A standalone pill's text
 * wraps rather than being cut, and the pill floats on the raised surface with the pill
 * shadow, adding the card edge in dark.
 */

import React from 'react';
import { AccessibilityInfo, Dimensions, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { NavigationContext } from 'expo-router/react-navigation';
import { SyncState, FfiSyncStep } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import {
  headerRowAnchor,
  jobsBarSlot,
  noticeEdgeStyle,
  placeNotice,
  selectNoticeAnchor,
  useNoticeAnchor,
  type WindowBox,
} from '@/shared/app/noticeAnchor';
import { getEngine } from '@/shared/native/engine';
import { FloatingPill } from '@/shared/ui/FloatingPill';
import { useStoppedJobs } from '@/shared/app/stoppedJobs';
import { FloatingPillStack } from '@/shared/ui/FloatingPillStack';
import { useNoticeAnchorPublisher } from '@/shared/ui/useNoticeAnchorPublisher';
import { PausedSyncPill } from '@/shared/ui/StatusPills';
import { SyncPill } from '@/shared/ui/SyncPill';
import { NOTICE_HOLD_MS, SYNC_NOTICE_THRESHOLD_MS } from '@/shared/ui/syncPillVisible';
import { SyncErrorBanner } from '@/shared/ui/SyncErrorBanner';
import { colors, darkColors, motionPairs, shadows, spacing, stroke } from '@/theme';
import { FfiSyncErrorReason } from '@/__tests__/__shared__/veloqrsStub';

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 47, bottom: 0, left: 0, right: 0 }),
}));

let mockIsDark = false;
jest.mock('@/shared/app/useTheme', () => ({ useTheme: () => ({ isDark: mockIsDark }) }));
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: mockIsDark }),
}));

let mockOffline = false;
let mockBadge = false;
jest.mock('@/shared/app/NetworkContext', () => ({
  useIsOnline: () => !mockOffline && !mockBadge,
  useNetwork: () => ({
    isOnline: !mockOffline && !mockBadge,
    offlineIndicator: mockBadge ? 'badge' : mockOffline ? 'pill' : 'none',
  }),
}));

const HEALTHY = {
  failed: [] as { kind: number; reason: FfiSyncErrorReason }[],
  pausedUntilMs: null as number | null,
  pausedSource: null as number | null,
  lastSuccessAt: null as string | null,
};
let mockHealth = HEALTHY;
const REFUSED = { ...HEALTHY, failed: [{ kind: 1, reason: FfiSyncErrorReason.Unauthorized }] };
jest.mock('@/shared/native/useSyncHealth', () => ({ useSyncHealth: () => mockHealth }));

let mockIndicator: 'none' | 'ring' | 'notice' | null = null;
jest.mock('@/shared/ui/useSyncIndicator', () => {
  const actual = jest.requireActual('@/shared/ui/useSyncIndicator');
  return {
    useSyncIndicator: () => {
      const running = actual.useSyncIndicator();
      return mockIndicator ?? running;
    },
  };
});

let mockReduceMotion = false;
jest.mock('@/shared/ui/reduceMotion', () => ({
  ...jest.requireActual('@/shared/ui/reduceMotion'),
  useReduceMotion: () => mockReduceMotion,
}));

let mockSyncing = false;
let mockQuietStep = false;
const engine = {
  getSyncStatus: jest.fn(() =>
    mockSyncing && mockQuietStep
      ? { state: SyncState.Syncing, completed: 3, total: 11, step: FfiSyncStep.Census }
      : mockSyncing
        ? {
            state: SyncState.Syncing,
            completed: 2,
            total: 11,
            step: FfiSyncStep.RemainingActivities,
            stepItemsDone: 1234,
            stepItemsTotal: 5678,
          }
        : { state: SyncState.Idle }
  ),
  subscribe: jest.fn(() => () => {}),
};

beforeEach(() => {
  (getEngine as jest.Mock).mockReturnValue(engine);
  mockIsDark = false;
  mockOffline = false;
  mockBadge = false;
  mockSyncing = false;
  mockQuietStep = false;
  mockHealth = HEALTHY;
  mockIndicator = null;
  mockReduceMotion = false;
  useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
  useNoticeAnchor.setState({ box: null, owner: null, header: null });
  useStoppedJobs.setState({ count: 0 });
});

const BAR = 400;
const NOTICE = { width: 120, height: 32 };
/** The mark alone at the trailing end of the bar, past the screen's inset. */
const TRAILING_MARK: WindowBox = { x: BAR - spacing.md - 40, y: 60, width: 40, height: 40 };

describe('placeNotice', () => {
  it('sits beside a mark at the trailing edge, centred on its row, growing toward the centre', () => {
    expect(placeNotice(TRAILING_MARK, BAR, NOTICE)).toEqual({
      x: TRAILING_MARK.x - spacing.xs - NOTICE.width,
      y: TRAILING_MARK.y + (TRAILING_MARK.height - NOTICE.height) / 2,
      width: NOTICE.width,
      height: NOTICE.height,
    });
  });

  it('keeps its trailing edge at the mark when two actions follow the mark', () => {
    const mark: WindowBox = { ...TRAILING_MARK, x: TRAILING_MARK.x - 2 * (40 + spacing.xs) };
    const box = placeNotice(mark, BAR, NOTICE);

    expect(box.x + box.width).toBe(mark.x - spacing.xs);
    expect(box.width).toBe(NOTICE.width);
  });

  it('caps a notice wider than half the bar at half the bar, its near edge still at the mark', () => {
    const box = placeNotice(TRAILING_MARK, BAR, { width: 300, height: 32 });

    expect(box.width).toBe(BAR / 2);
    expect(box.x + box.width).toBe(TRAILING_MARK.x - spacing.xs);
  });

  it('grows rightward from a mark at the left edge, as under right-to-left', () => {
    const mark: WindowBox = { ...TRAILING_MARK, x: spacing.md };

    expect(placeNotice(mark, BAR, NOTICE)).toMatchObject({
      x: spacing.md + mark.width + spacing.xs,
      width: NOTICE.width,
    });
  });

  it('pins the near edge in style, flipped when the layout swaps left and right', () => {
    const left = placeNotice(TRAILING_MARK, BAR, NOTICE);
    const nearRight = BAR - (left.x + left.width);
    expect(noticeEdgeStyle(left, BAR, true, false)).toEqual({ right: nearRight });
    expect(noticeEdgeStyle(left, BAR, true, true)).toEqual({ left: nearRight });

    const mark: WindowBox = { ...TRAILING_MARK, x: spacing.md };
    const right = placeNotice(mark, BAR, NOTICE);
    expect(noticeEdgeStyle(right, BAR, false, false)).toEqual({ left: right.x });
    expect(noticeEdgeStyle(right, BAR, false, true)).toEqual({ right: right.x });
  });
});

describe('jobsBarSlot', () => {
  const INSETS = { left: 0, right: 0 };

  it("pins the bar to the mark's row and its trailing edge, centred on the mark", () => {
    expect(jobsBarSlot(TRAILING_MARK, BAR, INSETS, false)).toEqual({
      top: TRAILING_MARK.y,
      height: TRAILING_MARK.height,
      right: BAR - (TRAILING_MARK.x + TRAILING_MARK.width),
      maxWidth: TRAILING_MARK.x + TRAILING_MARK.width,
    });
  });

  it('never reaches past the left safe area when the mark sits far from the right edge', () => {
    const mark: WindowBox = { x: BAR / 2 + 30, y: 60, width: 40, height: 40 };
    const slot = jobsBarSlot(mark, BAR, { left: 24, right: 0 }, false);

    expect(mark.x + mark.width - (slot.maxWidth as number)).toBeGreaterThanOrEqual(24);
  });

  it('stays inside the right safe area when the mark is flush with it', () => {
    const mark: WindowBox = { x: BAR - 40, y: 60, width: 40, height: 40 };
    const slot = jobsBarSlot(mark, BAR, { left: 0, right: 20 }, false);

    expect(slot).toMatchObject({ right: 20 });
  });

  it('grows rightward from a mark at the left edge, within the right safe area', () => {
    const mark: WindowBox = { x: spacing.md, y: 60, width: 40, height: 40 };
    const slot = jobsBarSlot(mark, BAR, { left: 0, right: 16 }, false);

    expect(slot).toMatchObject({ left: spacing.md, maxWidth: BAR - 16 - spacing.md });
  });

  it('swaps the pinned key when the layout swaps left and right', () => {
    expect(jobsBarSlot(TRAILING_MARK, BAR, INSETS, true)).toMatchObject({
      left: BAR - (TRAILING_MARK.x + TRAILING_MARK.width),
    });
  });
});

const WINDOW_WIDTH = Dimensions.get('window').width;
const ANCHOR: WindowBox = { x: WINDOW_WIDTH - spacing.md - 40, y: 52, width: 40, height: 40 };

async function elapse(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function measure(testID: string, size = NOTICE): Promise<void> {
  await fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, ...size } },
  });
}

function styleOf(testID: string) {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style);
}

describe('the anchored notice', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useNoticeAnchor.getState().publish('feed-mark', ANCHOR);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('draws one slot at the placed box once the offline notice is open', async () => {
    mockOffline = true;
    await render(<FloatingPillStack />);
    await elapse(motionPairs.notice.enter);
    await measure('floating-pill-offline');

    const box = placeNotice(ANCHOR, WINDOW_WIDTH, NOTICE);
    expect(styleOf('floating-pill-offline')).toMatchObject({
      top: box.y,
      right: WINDOW_WIDTH - (box.x + box.width),
      maxWidth: WINDOW_WIDTH / 2,
    });
    expect(screen.queryByTestId('floating-pill-paused')).toBeNull();
    expect(screen.queryByTestId('floating-pill-sync')).toBeNull();
  });

  it('draws the lead and the title with no detail line, the detail left to the spoken label', async () => {
    mockOffline = true;
    await render(<FloatingPillStack />);

    expect(screen.getByTestId('offline-pill-title').props.numberOfLines).toBeUndefined();
    expect(screen.getByText('notice.offline')).toBeTruthy();
    expect(screen.queryByTestId('offline-pill-detail')).toBeNull();
    expect(screen.getByTestId('offline-pill').props.accessibilityLabel).toBe(
      'notice.offline, emptyState.offline.description'
    );
  });

  it('passes every touch through', async () => {
    mockOffline = true;
    await render(<FloatingPillStack />);

    expect(screen.getByTestId('floating-pill-offline').props.pointerEvents).toBe('none');
  });

  it('draws nothing once the notice has folded, while the state still holds', async () => {
    mockOffline = true;
    await render(<FloatingPillStack />);
    const { enter, exit } = motionPairs.notice;

    await elapse(enter + NOTICE_HOLD_MS + exit - 1);
    expect(screen.getByTestId('floating-pill-offline')).toBeTruthy();

    await elapse(1);
    expect(screen.queryByTestId('floating-pill-offline')).toBeNull();
  });

  it('folds at once when its state ends while it is open', async () => {
    mockHealth = REFUSED;
    const { rerender } = await render(<FloatingPillStack />);
    await elapse(motionPairs.notice.enter);
    expect(screen.getByTestId('floating-pill-signIn')).toBeTruthy();

    mockHealth = HEALTHY;
    await rerender(<FloatingPillStack />);
    expect(screen.getByTestId('floating-pill-signIn')).toBeTruthy();

    await elapse(motionPairs.notice.exit);
    expect(screen.queryByTestId('floating-pill-signIn')).toBeNull();
  });

  it('folds out a source refusing sign-in once, naming the source', async () => {
    mockHealth = REFUSED;
    await render(<FloatingPillStack />);
    const { enter, exit } = motionPairs.notice;

    expect(screen.getByTestId('sign-in-refused-pill')).toBeTruthy();
    expect(screen.getByText('emptyState.syncError.reason.unauthorized')).toBeTruthy();

    await elapse(enter + NOTICE_HOLD_MS + exit);
    expect(screen.queryByTestId('floating-pill-signIn')).toBeNull();
  });

  it('folds nothing out for routine work: a long sync or a paused one', async () => {
    mockSyncing = true;
    mockIndicator = 'notice';
    mockHealth = { ...HEALTHY, pausedUntilMs: Date.now() + 60_000, pausedSource: 1 };
    await render(<FloatingPillStack />);
    await elapse(SYNC_NOTICE_THRESHOLD_MS);

    expect(screen.queryByTestId('floating-pill-sync')).toBeNull();
    expect(screen.queryByTestId('floating-pill-paused')).toBeNull();
    expect(screen.queryByTestId('sync-progress-pill')).toBeNull();
    expect(screen.queryByTestId('paused-sync-pill')).toBeNull();
  });

  it('folds out a job that stopped early once, then rests while the state holds', async () => {
    useStoppedJobs.setState({ count: 2 });
    await render(<FloatingPillStack />);
    const { enter, exit } = motionPairs.notice;

    expect(screen.getByTestId('job-stopped-pill')).toBeTruthy();
    expect(screen.getByText('backgroundJobs.headerStopped')).toBeTruthy();

    await elapse(enter + NOTICE_HOLD_MS + exit);
    expect(screen.queryByTestId('floating-pill-job')).toBeNull();

    await elapse(NOTICE_HOLD_MS * 3);
    expect(screen.queryByTestId('floating-pill-job')).toBeNull();
  });

  it('folds a stopped job out again only after it has recovered and stopped anew', async () => {
    useStoppedJobs.setState({ count: 1 });
    const { rerender } = await render(<FloatingPillStack />);
    const { enter, exit } = motionPairs.notice;
    await elapse(enter + NOTICE_HOLD_MS + exit);

    useStoppedJobs.setState({ count: 0 });
    await rerender(<FloatingPillStack />);
    useStoppedJobs.setState({ count: 1 });
    await rerender(<FloatingPillStack />);
    await elapse(enter);
    expect(screen.getByTestId('floating-pill-job')).toBeTruthy();
  });

  it('folds nothing out for a failure that is not a refused sign-in', async () => {
    mockHealth = { ...HEALTHY, failed: [{ kind: 1, reason: FfiSyncErrorReason.Server }] };
    await render(<FloatingPillStack />);

    expect(screen.queryByTestId('floating-pill-signIn')).toBeNull();
  });
});

describe('headerRowAnchor', () => {
  const HEADER_HEIGHT = 44;
  const DEVICE_TOP = 47;

  it('centres a zero-width box on the header row beneath an empty top slot', () => {
    expect(
      headerRowAnchor({
        barWidth: BAR,
        rtl: false,
        hasTopBanner: false,
        stackTop: 0,
        deviceTop: DEVICE_TOP,
        headerHeight: HEADER_HEIGHT,
      })
    ).toEqual({ x: BAR - spacing.md, y: DEVICE_TOP + HEADER_HEIGHT / 2, width: 0, height: 0 });
  });

  it('centres it on the row beneath a filled top slot, which the stack starts below', () => {
    const box = headerRowAnchor({
      barWidth: BAR,
      rtl: false,
      hasTopBanner: true,
      stackTop: 80,
      deviceTop: DEVICE_TOP,
      headerHeight: HEADER_HEIGHT,
    });

    expect(box.y).toBe(80 + HEADER_HEIGHT / 2);
  });

  it('draws the notice from that box at the trailing edge, growing toward the centre', () => {
    const box = headerRowAnchor({
      barWidth: BAR,
      rtl: false,
      hasTopBanner: false,
      stackTop: 0,
      deviceTop: DEVICE_TOP,
      headerHeight: HEADER_HEIGHT,
    });

    expect(placeNotice(box, BAR, NOTICE)).toMatchObject({
      x: BAR - spacing.md - spacing.xs - NOTICE.width,
      y: DEVICE_TOP + HEADER_HEIGHT / 2 - NOTICE.height / 2,
      width: NOTICE.width,
    });
  });
});

describe('selectNoticeAnchor', () => {
  const HEADER_BOX: WindowBox = { x: 360, y: 69, width: 0, height: 0 };

  it('answers the focused mark, and the header row when no mark is in front', () => {
    useNoticeAnchor.setState({ box: null, owner: null, header: HEADER_BOX });
    expect(selectNoticeAnchor(useNoticeAnchor.getState())).toEqual(HEADER_BOX);

    useNoticeAnchor.getState().publish('feed-mark', ANCHOR);
    expect(selectNoticeAnchor(useNoticeAnchor.getState())).toEqual(ANCHOR);
  });

  it('answers nothing when neither a mark nor a header row is published', () => {
    expect(selectNoticeAnchor(useNoticeAnchor.getState())).toBeNull();
  });
});

vaultDescribe('headerRowAnchor under right-to-left', () => {
  it('sits on the leading physical edge, inset as the trailing one is', () => {
    expect(
      headerRowAnchor({
        barWidth: BAR,
        rtl: true,
        hasTopBanner: false,
        stackTop: 0,
        deviceTop: 47,
        headerHeight: 44,
      }).x
    ).toBe(spacing.md);
  });
});

describe('the notice with no mark in front', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('draws from the header row, inside it, when no mark is in front', async () => {
    mockOffline = true;
    const header = headerRowAnchor({
      barWidth: WINDOW_WIDTH,
      rtl: false,
      hasTopBanner: false,
      stackTop: 0,
      deviceTop: 47,
      headerHeight: 44,
    });
    useNoticeAnchor.getState().publishHeader(header);
    await render(<FloatingPillStack />);
    await elapse(motionPairs.notice.enter);
    await measure('floating-pill-offline');

    const box = placeNotice(header, WINDOW_WIDTH, NOTICE);
    expect(styleOf('floating-pill-offline')).toMatchObject({ top: box.y });
    expect(box.y).toBeGreaterThanOrEqual(47);
    expect(box.y + NOTICE.height).toBeLessThanOrEqual(47 + 44);
    expect(screen.queryByTestId('offline-pill')).toBeTruthy();
  });

  it('draws nothing when neither a mark nor a header row is published', async () => {
    mockOffline = true;
    await render(<FloatingPillStack />);
    await elapse(motionPairs.notice.enter);

    expect(screen.queryByTestId('floating-pill-offline')).toBeNull();
    expect(screen.queryByTestId('offline-pill')).toBeNull();
  });

  it('draws nothing once the mark that published the box has lost focus', async () => {
    mockOffline = true;
    useNoticeAnchor.getState().publish('feed-mark', ANCHOR);
    await render(<FloatingPillStack />);
    expect(screen.getByTestId('floating-pill-offline')).toBeTruthy();

    await act(async () => useNoticeAnchor.getState().clear('feed-mark'));
    expect(screen.queryByTestId('floating-pill-offline')).toBeNull();
  });

  it('keeps the box of the mark now in front when the last one blurs after it', () => {
    useNoticeAnchor.getState().publish('feed-mark', ANCHOR);
    useNoticeAnchor.getState().publish('fitness-mark', { ...ANCHOR, x: ANCHOR.x - 48 });
    useNoticeAnchor.getState().clear('feed-mark');

    expect(useNoticeAnchor.getState().box).toEqual({ ...ANCHOR, x: ANCHOR.x - 48 });
  });
});

vaultDescribe('the anchored notice under reduce motion and a second state', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useNoticeAnchor.getState().publish('feed-mark', ANCHOR);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('fades in place for the quick duration under reduce motion', async () => {
    mockReduceMotion = true;
    mockOffline = true;
    await render(<FloatingPillStack />);
    const { reduced } = motionPairs.notice;

    await elapse(reduced + NOTICE_HOLD_MS + reduced - 1);
    expect(screen.getByTestId('floating-pill-offline')).toBeTruthy();

    await elapse(1);
    expect(screen.queryByTestId('floating-pill-offline')).toBeNull();
  });

  it('replaces the first notice with a second only after the first has folded', async () => {
    mockOffline = true;
    mockHealth = REFUSED;
    await render(<FloatingPillStack />);
    const { enter, exit } = motionPairs.notice;

    expect(screen.getByTestId('floating-pill-offline')).toBeTruthy();
    expect(screen.queryByTestId('floating-pill-signIn')).toBeNull();

    await elapse(enter + NOTICE_HOLD_MS + exit - 1);
    expect(screen.getByTestId('floating-pill-offline')).toBeTruthy();
    expect(screen.queryByTestId('floating-pill-signIn')).toBeNull();

    await elapse(1);
    expect(screen.queryByTestId('floating-pill-offline')).toBeNull();
    expect(screen.getByTestId('floating-pill-signIn')).toBeTruthy();
  });
});

vaultDescribe('the status notice', () => {
  beforeEach(() => {
    useNoticeAnchor.setState({ box: null, owner: null });
    useNoticeAnchor.getState().publish('mark', { x: 300, y: 52, width: 40, height: 40 });
  });

  it('draws the offline notice alone while a sync also has something to say', async () => {
    mockOffline = true;
    mockSyncing = true;
    await render(<FloatingPillStack />);

    expect(screen.getByTestId('offline-pill')).toBeTruthy();
    expect(screen.queryByTestId('sync-progress-pill')).toBeNull();
  });
});

vaultDescribe('the standalone sync pill', () => {
  it('wraps the sync label and keeps the counts whole at 360dp and large text', async () => {
    jest.useFakeTimers();
    mockSyncing = true;
    await render(<SyncPill />);
    await act(async () => {
      jest.advanceTimersByTime(SYNC_NOTICE_THRESHOLD_MS);
    });
    jest.useRealTimers();

    const title = screen.getByTestId('sync-progress-pill-title');
    expect(title.props.children).toBe('notice.updating 2/11 · 1234/5678');
    expect(title.props.numberOfLines).toBeUndefined();
    expect(title.props.maxFontSizeMultiplier).toBeUndefined();
    expect(StyleSheet.flatten(title.props.style).flexShrink).toBe(1);
    expect(StyleSheet.flatten(title.props.style).fontVariant).toEqual(['tabular-nums']);

    const label = screen.getByTestId('sync-progress-pill-detail');
    expect(label.props.children).toBe('settings.syncStep.remainingActivities');
    expect(label.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(label.props.style).flexShrink).toBe(0);
    expect(StyleSheet.flatten(label.props.style).maxWidth).toBe('100%');
  });

  it('wraps the offline words rather than cutting them', async () => {
    await render(
      <FloatingPill icon="cloud-off-outline" title="Offline" detail="Cached" testID="pill" />
    );

    const title = screen.getByTestId('pill-title');
    expect(title.props.numberOfLines).toBeUndefined();
    expect(title.props.maxFontSizeMultiplier).toBeUndefined();
    expect(screen.getByTestId('pill-detail').props.numberOfLines).toBeUndefined();
  });
});

vaultDescribe('the paused sync', () => {
  const RETRY_AT = Date.UTC(2026, 9, 17, 14, 30);

  beforeEach(() => {
    mockHealth = { ...HEALTHY, pausedUntilMs: RETRY_AT, pausedSource: 1 };
  });

  it('is a status pill, and the sync-error banner gives way to it', async () => {
    await render(
      <>
        <SyncErrorBanner />
        <PausedSyncPill />
      </>
    );

    expect(screen.queryByTestId('sync-error-banner')).toBeNull();
    expect(screen.getByTestId('paused-sync-pill')).toBeTruthy();
    expect(screen.getByText('notice.paused')).toBeTruthy();
    expect(
      screen.getByText('emptyState.syncError.paused. emptyState.syncError.pausedDetail')
    ).toBeTruthy();
  });

  it('gives way to being offline', async () => {
    mockOffline = true;
    await render(<PausedSyncPill />);

    expect(screen.queryByTestId('paused-sync-pill')).toBeNull();
  });

  it('stays hidden while the offline spell has settled into the badge', async () => {
    mockBadge = true;
    await render(<PausedSyncPill />);

    expect(screen.queryByTestId('paused-sync-pill')).toBeNull();
  });

  it('draws nothing signed out or in demo mode', async () => {
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: true });
    await render(<PausedSyncPill />);

    expect(screen.queryByTestId('paused-sync-pill')).toBeNull();
  });
});

vaultDescribe('the status pill', () => {
  it.each([
    ['light', false],
    ['dark', true],
  ])('floats on the raised surface with the pill shadow in %s', async (_, isDark) => {
    mockIsDark = isDark;
    const palette = isDark ? darkColors : colors;
    await render(
      <FloatingPill icon="cloud-off-outline" title="Offline" detail="Cached" testID="pill" />
    );

    const pill = StyleSheet.flatten(screen.getByTestId('pill').props.style);
    expect(pill.backgroundColor).toBe(palette.surfaceRaised);
    expect(pill).toMatchObject(StyleSheet.flatten(shadows.pill) ?? {});
    expect(pill.minHeight).toBe(32);
    expect(StyleSheet.flatten(screen.getByTestId('pill-title').props.style).color).toBe(
      palette.textPrimary
    );
    expect(StyleSheet.flatten(screen.getByTestId('pill-detail').props.style).color).toBe(
      palette.textSecondary
    );
  });

  it('adds a 1px card edge in dark and a transparent 1px edge in light', async () => {
    mockIsDark = true;
    const { rerender } = await render(
      <FloatingPill icon="cloud-off-outline" title="Offline" testID="pill" />
    );
    let pill = StyleSheet.flatten(screen.getByTestId('pill').props.style);
    expect(pill.borderWidth).toBe(stroke.one);
    expect(pill.borderColor).toBe(darkColors.cardEdge);

    mockIsDark = false;
    await rerender(<FloatingPill icon="cloud-off-outline" title="Offline" testID="pill" />);
    pill = StyleSheet.flatten(screen.getByTestId('pill').props.style);
    expect(pill.borderWidth).toBe(stroke.one);
    expect(pill.borderColor).toBe('rgba(0, 0, 0, 0)');
  });
});

// Scenario: the device goes offline and the pill's live region is read aloud. The cloud glyph sat
// in the region as a bare icon, so TalkBack spoke its private-use codepoint before the words, and
// the chevron of an action pill was read as part of its name.
// Expected behaviour: the live region is named by its title and detail, and each glyph is out of
// the screen reader's order, the chevron of an action pill too. The pill is spoken once per
// platform: the live region on Android, the announcement on iOS.
vaultDescribe('screen reader speech', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    Platform.OS = originalOS;
    jest.restoreAllMocks();
  });

  const TITLE = "You're offline.";
  const DETAIL = 'Sync and uploads resume when you are back online.';

  function statusPill() {
    return render(
      <FloatingPill icon="cloud-off-outline" title={TITLE} detail={DETAIL} testID="pill" />
    );
  }

  function glyphsIn(root: ReturnType<typeof render>) {
    return root.UNSAFE_queryAllByType(MaterialCommunityIcons);
  }

  describe('the live region of a status pill', () => {
    it('is named by its title and detail, so the glyph is not part of the speech', () => {
      statusPill();

      expect(screen.getByTestId('pill').props.accessibilityLiveRegion).toBe('polite');
      expect(screen.getByTestId('pill').props.accessibilityLabel).toBe(
        `${TITLE}, ${DETAIL.replace(/\.$/, '')}`
      );
    });

    it('keeps its lead glyph out of the screen reader order', () => {
      const root = statusPill();

      const [lead] = glyphsIn(root);
      expect(lead?.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(lead?.props.accessibilityElementsHidden).toBe(true);
    });
  });

  describe('the chevron of an action pill', () => {
    it('is out of the screen reader order, so the button is named by its title alone', () => {
      const root = render(
        <FloatingPill
          icon="cloud-off-outline"
          title={TITLE}
          detail={DETAIL}
          onPress={() => {}}
          testID="pill"
        />
      );

      const glyphs = glyphsIn(root);
      const chevron = glyphs[glyphs.length - 1];
      expect(chevron?.props.name).toBe('chevron-right');
      expect(chevron?.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(chevron?.props.accessibilityElementsHidden).toBe(true);
    });
  });

  describe('the announcement', () => {
    const announcement = `${TITLE}. ${DETAIL}`;

    it('is spoken once on iOS', () => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
      Platform.OS = 'ios';

      render(
        <FloatingPill
          icon="cloud-off-outline"
          title={TITLE}
          detail={DETAIL}
          announcement={announcement}
          testID="pill"
        />
      );

      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(announcement);
    });

    it('is left to the live region on Android', () => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
      Platform.OS = 'android';

      render(
        <FloatingPill
          icon="cloud-off-outline"
          title={TITLE}
          detail={DETAIL}
          announcement={announcement}
          testID="pill"
        />
      );

      expect(announce).not.toHaveBeenCalled();
    });
  });
});

describe('the jobs mark publisher', () => {
  beforeEach(() => useNoticeAnchor.setState({ box: null, owner: null, header: null }));

  it('publishes the box the mark sits at once its screen transition ends', () => {
    const listeners = new Map<string, Set<() => void>>();
    const navigation = {
      isFocused: () => true,
      addListener: (name: string, listener: () => void) => {
        const set = listeners.get(name) ?? new Set<() => void>();
        set.add(listener);
        listeners.set(name, set);
        return () => set.delete(listener);
      },
    };
    let at = { x: 10, y: 20 };
    const node = {
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) =>
        cb(at.x, at.y, 40, 40),
    };

    function Probe() {
      const { attach } = useNoticeAnchorPublisher();
      React.useEffect(() => attach(node as never), [attach]);
      return null;
    }

    render(
      <NavigationContext.Provider value={navigation as never}>
        <Probe />
      </NavigationContext.Provider>
    );
    expect(useNoticeAnchor.getState().box).toMatchObject({ x: 10, y: 20 });

    at = { x: 300, y: 60 };
    act(() => listeners.get('transitionEnd')?.forEach((listener) => listener()));
    expect(useNoticeAnchor.getState().box).toMatchObject({ x: 300, y: 60 });
  });
});
