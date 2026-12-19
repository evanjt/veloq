// Banners render above the Stack and the topmost owns the top safe-area padding. When a banner shows, screens must exclude the top edge to avoid
// double padding. This context tracks banner state and exposes the right edges.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  ReactNode,
} from 'react';
import {
  I18nManager,
  Platform,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ViewInstance,
} from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Edge, EdgeInsets } from 'react-native-safe-area-context';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useSyncHealth } from '@/shared/native/useSyncHealth';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { pickTopBanner, padsStatusBar, type ShownBanner, type TopBanner } from './topBanner';

import { useNetwork } from './NetworkContext';
import { useRemoteLinkStatus } from './remoteLinkStatus';
import { headerRowAnchor, useNoticeAnchor } from './noticeAnchor';
import { nativeHeaderBarHeight, stackHeaderOptions, type SheetWindow } from './screenHeaders';
import { useTheme } from './useTheme';

interface TopSafeAreaContextValue {
  hasTopBanner: boolean;
  topInset: number;
  activeBanner: TopBanner;
  screenEdges: Edge[];
}

const TopSafeAreaContext = createContext<TopSafeAreaContextValue | null>(null);

export function TopSafeAreaProvider({
  children,
  startupErrorShown = false,
}: {
  children: ReactNode;
  startupErrorShown?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const hideDemoBanner = useAuthStore((s) => s.hideDemoBanner);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { offlineIndicator } = useNetwork();
  const offlineBannerShown = offlineIndicator !== 'none';
  const { failed, pausedUntilMs } = useSyncHealth();
  const syncPaused = pausedUntilMs !== null;
  const syncFailed = failed.length > 0;
  const engineInitFailed = useEngineStatus((s) => s.initFailed);
  const remoteConnected = useRemoteLinkStatus((s) => s.connected > 0 || s.transferUnderWay);
  const value = useMemo(() => {
    const activeBanner = pickTopBanner({
      startupErrorShown,
      offlineBannerShown,
      isAuthenticated,
      isDemoMode,
      hideDemoBanner,
      syncFailed,
      syncPaused,
      engineInitFailed,
      remoteConnected,
    });

    // Sync banner is now an overlay - doesn't affect layout or safe area
    const hasTopBanner = activeBanner !== null;

    // When a banner is showing, screens should exclude top edge
    const screenEdges: Edge[] = hasTopBanner
      ? ['bottom', 'left', 'right']
      : ['top', 'bottom', 'left', 'right'];

    return {
      hasTopBanner,
      topInset: insets.top,
      activeBanner,
      screenEdges,
    };
  }, [
    startupErrorShown,
    isDemoMode,
    hideDemoBanner,
    isAuthenticated,
    offlineBannerShown,
    syncFailed,
    syncPaused,
    engineInitFailed,
    remoteConnected,
    insets.top,
  ]);

  // Banner animations are handled by Reanimated SlideInUp/SlideOutUp on each banner component
  return <TopSafeAreaContext.Provider value={value}>{children}</TopSafeAreaContext.Provider>;
}

export function useTopSafeArea(): TopSafeAreaContextValue {
  const context = useContext(TopSafeAreaContext);
  if (!context) {
    throw new Error('useTopSafeArea must be used within a TopSafeAreaProvider');
  }
  return context;
}

/**
 * Whether this banner carries the status-bar inset. Outside a provider, as in
 * a standalone render, it does.
 */
function useBannerPadsStatusBar(self: ShownBanner): boolean {
  const context = useContext(TopSafeAreaContext);
  return padsStatusBar(context?.activeBanner, self);
}

/**
 * The top padding a banner in the slot draws: the inset the device reports
 * when it is the topmost, and none beneath it. The safe-area context already
 * reports the real inset under edge-to-edge, so there is no floor per platform,
 * and a banner keeps its own inner spacing in its own style.
 */
export function useBannerTopPadding(self: ShownBanner): number {
  const insets = useSafeAreaInsets();
  return useBannerPadsStatusBar(self) ? insets.top : 0;
}

export function useScreenSafeAreaEdges(): Edge[] {
  const { screenEdges } = useTopSafeArea();
  return screenEdges;
}

/** The device's own insets, which a view covering the whole window clears, set beneath the slot. */
const WindowInsetsContext = createContext<EdgeInsets | null>(null);

const stackHostStyle = { flex: 1 };

/**
 * The insets the stack is laid out in. A banner in the top slot pads the status bar and pushes
 * the stack down beneath it, so beneath a filled slot the status bar is already cleared and the
 * stack sees no top inset: every native header starts flush under the banner and no screen pads
 * the status bar a second time. A view that covers the whole window, as a modal does, reads the
 * device's insets back through `WindowInsets`.
 *
 * The stack's own view is measured in the window, and the header row it starts is published as
 * the notice's fallback box for a screen with no jobs mark, so the notice sits where the header
 * draws whether or not a banner fills the slot.
 */
export function BeneathTopSlot({ children }: { children: ReactNode }) {
  const { hasTopBanner } = useTopSafeArea();
  const device = useSafeAreaInsets();
  const { width: barWidth } = useWindowDimensions();
  const beneath = useMemo(
    () => (hasTopBanner ? { ...device, top: 0 } : device),
    [hasTopBanner, device]
  );
  const stackRef = useRef<ViewInstance>(null);
  // Null until the window has answered, so a filled slot publishes no header row
  // before the stack's place is known rather than one beneath the banner.
  const [stackTop, setStackTop] = useState<number | null>(null);
  const measureStack = useCallback(() => {
    stackRef.current?.measureInWindow((_x, y) => setStackTop(y));
  }, []);

  useEffect(() => {
    measureStack();
  }, [measureStack, hasTopBanner, barWidth, device.top]);

  useEffect(() => {
    const placed =
      hasTopBanner && stackTop === null
        ? null
        : headerRowAnchor({
            barWidth,
            rtl: I18nManager.isRTL,
            hasTopBanner,
            stackTop: stackTop ?? 0,
            deviceTop: device.top,
            headerHeight: nativeHeaderBarHeight(Platform.OS),
          });
    useNoticeAnchor.getState().publishHeader(placed);
  }, [barWidth, hasTopBanner, stackTop, device.top]);

  useEffect(() => () => useNoticeAnchor.getState().publishHeader(null), []);

  const onLayout = (_event: LayoutChangeEvent) => measureStack();
  return (
    <WindowInsetsContext.Provider value={device}>
      <SafeAreaInsetsContext.Provider value={beneath}>
        <View ref={stackRef} style={stackHostStyle} onLayout={onLayout}>
          {children}
        </View>
      </SafeAreaInsetsContext.Provider>
    </WindowInsetsContext.Provider>
  );
}

/**
 * The stack header options for the stack's place in the tree: beneath a filled top slot the
 * native header does not pad the status bar a second time. Outside a provider the slot is empty.
 */
export function useStackHeaderOptions() {
  const hasTopBanner = useContext(TopSafeAreaContext)?.hasTopBanner ?? false;
  const { isDark } = useTheme();
  return useMemo(
    () => stackHeaderOptions(Platform.OS, isDark, hasTopBanner),
    [isDark, hasTopBanner]
  );
}

/** The device's insets, wherever in the tree it is read, for a view laid out against the window. */
export function useWindowInsets(): EdgeInsets {
  const local = useSafeAreaInsets();
  return useContext(WindowInsetsContext) ?? local;
}

/**
 * The window a map sheet is laid out against, with the device's insets. The system sizes the
 * sheet against the window and the status bar whatever the top slot holds, so the stack's own
 * insets, which drop the top beneath a banner, would give the sheet detents for a taller sheet
 * than the system allows.
 */
export function useSheetWindow(): SheetWindow {
  const { width, height } = useWindowDimensions();
  const { top, bottom } = useWindowInsets();
  return useMemo(
    () => ({ width, height, topInset: top, bottomInset: bottom }),
    [width, height, top, bottom]
  );
}

/** Gives its subtree the device's insets, for a view that covers the whole window. */
export function WindowInsets({ children }: { children: ReactNode }) {
  const device = useWindowInsets();
  return <SafeAreaInsetsContext.Provider value={device}>{children}</SafeAreaInsetsContext.Provider>;
}
