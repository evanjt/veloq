/**
 * Scenario: the device is offline while a sync runs, or the engine has paused a sync,
 * and more than one status pill has something to say at once. Each pill used to take
 * the one top the position owner gave it, so two of them drew on the same spot.
 *
 * Expected behaviour: the root draws one stack of status pills, each `spacing.xs`
 * below the one above it, starting under the status bar or the banner slot. The text
 * in a pill wraps rather than being cut, and the pill floats on the raised surface
 * with the pill shadow, adding the card edge in dark.
 */

import React from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SyncState, FfiSyncStep } from 'veloqrs';

import { pillStack } from '@/shared/app/TopSafeAreaContext';
import { useAuthStore } from '@/shared/app/AuthStore';
import { getEngine } from '@/shared/native/engine';
import { SYNC_NOTICE_THRESHOLD_MS } from '@/shared/ui/syncPillVisible';
import { FloatingPill } from '@/shared/ui/FloatingPill';
import { FloatingPillStack } from '@/shared/ui/FloatingPillStack';
import { SyncErrorBanner } from '@/shared/ui/SyncErrorBanner';
import { colors, darkColors, shadows, spacing, stroke } from '@/theme';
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

const TOP_INSET = 47;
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
jest.mock('@/shared/native/useSyncHealth', () => ({ useSyncHealth: () => mockHealth }));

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

const PILL_HEIGHT = 32;

async function laidOut(testID: string, height: number): Promise<void> {
  await fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 360, height } },
  });
}

/** Let a running sync pass the point from which it shows its pill. */
async function passSyncNoticeThreshold(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(SYNC_NOTICE_THRESHOLD_MS);
  });
}

function top(testID: string): number {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style).top;
}

afterEach(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  (getEngine as jest.Mock).mockReturnValue(engine);
  mockIsDark = false;
  mockOffline = false;
  mockBadge = false;
  mockSyncing = false;
  mockQuietStep = false;
  mockHealth = HEALTHY;
  useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
});

describe('pillStack', () => {
  it('stacks two pills below a 56px banner slot, space-xs apart, never overlapping', () => {
    const [first, second] = pillStack(TOP_INSET, 56, [PILL_HEIGHT, PILL_HEIGHT]);

    expect(first).toBe(56 + spacing.xs);
    expect(second! - first!).toBe(PILL_HEIGHT + spacing.xs);
    expect(second!).toBeGreaterThanOrEqual(first! + PILL_HEIGHT);
  });

  it('starts under the status bar when the slot is empty', () => {
    expect(pillStack(TOP_INSET, 0, [PILL_HEIGHT])).toEqual([TOP_INSET + spacing.xs]);
  });

  it('places nothing for no pills', () => {
    expect(pillStack(TOP_INSET, 0, [])).toEqual([]);
  });

  it('keeps a wrapped, taller pill clear of the one below it', () => {
    const tops = pillStack(TOP_INSET, 0, [58, PILL_HEIGHT, PILL_HEIGHT]);

    expect(tops[1]! - tops[0]!).toBe(58 + spacing.xs);
    expect(tops[2]! - tops[1]!).toBe(PILL_HEIGHT + spacing.xs);
  });
});

describe('the status pill stack', () => {
  it('draws the offline and the sync pill at different tops when both show', async () => {
    jest.useFakeTimers();
    mockOffline = true;
    mockSyncing = true;
    await render(<FloatingPillStack />);
    await passSyncNoticeThreshold();
    expect(screen.getByTestId('offline-pill')).toBeTruthy();
    expect(screen.getByTestId('sync-progress-pill')).toBeTruthy();

    await laidOut('floating-pill-offline', PILL_HEIGHT);
    await laidOut('floating-pill-sync', PILL_HEIGHT);

    expect(top('floating-pill-offline')).toBe(TOP_INSET + spacing.xs);
    expect(top('floating-pill-sync')).toBe(TOP_INSET + spacing.xs + PILL_HEIGHT + spacing.xs);
  });

  it('keeps the offline pill while a quick sync stays quiet', async () => {
    mockOffline = true;
    mockSyncing = true;
    mockQuietStep = true;
    await render(<FloatingPillStack />);

    expect(screen.getByTestId('offline-pill')).toBeTruthy();
    expect(screen.queryByTestId('sync-progress-pill')).toBeNull();
  });

  it('closes the gap when the pill above goes', async () => {
    mockOffline = true;
    mockSyncing = true;
    const { rerender } = await render(<FloatingPillStack />);
    await laidOut('floating-pill-offline', PILL_HEIGHT);
    await laidOut('floating-pill-sync', PILL_HEIGHT);

    mockOffline = false;
    await rerender(<FloatingPillStack />);
    await laidOut('floating-pill-offline', 0);

    expect(top('floating-pill-sync')).toBe(TOP_INSET + spacing.xs);
  });

  it('passes every touch through', async () => {
    mockOffline = true;
    await render(<FloatingPillStack />);

    expect(screen.getByTestId('floating-pill-offline').props.pointerEvents).toBe('none');
  });

  it('wraps the sync label and keeps the counts whole at 360dp and large text', async () => {
    jest.useFakeTimers();
    mockSyncing = true;
    await render(<FloatingPillStack />);
    await passSyncNoticeThreshold();

    const title = screen.getByTestId('sync-progress-pill-title');
    expect(title.props.numberOfLines).toBeUndefined();
    expect(title.props.maxFontSizeMultiplier).toBeUndefined();
    expect(StyleSheet.flatten(title.props.style).flexShrink).toBe(1);

    const counts = screen.getByTestId('sync-progress-pill-detail');
    expect(counts.props.children).toBe('2/11 · 1234/5678');
    expect(counts.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(counts.props.style).flexShrink).toBe(0);
    expect(StyleSheet.flatten(counts.props.style).maxWidth).toBe('100%');
  });

  it('wraps the offline words rather than cutting them', async () => {
    mockOffline = true;
    await render(<FloatingPillStack />);

    const title = screen.getByTestId('offline-pill-title');
    expect(title.props.numberOfLines).toBeUndefined();
    expect(title.props.maxFontSizeMultiplier).toBeUndefined();
    expect(screen.getByTestId('offline-pill-detail').props.numberOfLines).toBeUndefined();
  });
});

describe('the paused sync', () => {
  const RETRY_AT = Date.UTC(2026, 9, 17, 14, 30);

  beforeEach(() => {
    mockHealth = { ...HEALTHY, pausedUntilMs: RETRY_AT, pausedSource: 1 };
  });

  it('is a status pill, and the sync-error banner gives way to it', async () => {
    await render(
      <>
        <SyncErrorBanner />
        <FloatingPillStack />
      </>
    );

    expect(screen.queryByTestId('sync-error-banner')).toBeNull();
    expect(screen.getByTestId('paused-sync-pill')).toBeTruthy();
    expect(screen.getByText('emptyState.syncError.paused')).toBeTruthy();
    expect(screen.getByText('emptyState.syncError.pausedDetail')).toBeTruthy();
  });

  it('gives way to the offline pill', async () => {
    mockOffline = true;
    await render(<FloatingPillStack />);

    expect(screen.queryByTestId('paused-sync-pill')).toBeNull();
    expect(screen.getByTestId('offline-pill')).toBeTruthy();
  });

  it('stays hidden while the offline spell has settled into the badge', async () => {
    mockBadge = true;
    await render(<FloatingPillStack />);

    expect(screen.queryByTestId('paused-sync-pill')).toBeNull();
    expect(screen.queryByTestId('offline-pill')).toBeNull();
  });

  it('draws nothing signed out or in demo mode', async () => {
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: true });
    await render(<FloatingPillStack />);

    expect(screen.queryByTestId('paused-sync-pill')).toBeNull();
  });
});

describe('the status pill', () => {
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
describe('screen reader speech', () => {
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
