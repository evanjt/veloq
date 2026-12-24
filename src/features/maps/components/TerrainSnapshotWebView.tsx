/**
 * Hidden WebView pool that renders 3D terrain maps and captures JPEG snapshots.
 *
 * Rendered once in the feed screen, behind content (zIndex: -1, surface opacity: opacity.liveHidden, covered by an opaque fill).
 * opacity: 0 throttles rAF on Android WebView; off-screen positioning prevents
 * WebGL compositing. opacity: 0.01 keeps both rAF and GPU rendering active.
 *
 * This is the pool's WebView host and bridge. The queue, the retries, the
 * throttle and every timer are `createSnapshotPool`'s, which says how the two
 * workers share the work.
 *
 * Terrain, hillshade, sky, and route layers are added via the map API after
 * the base style loads - mirrors MapSurface's terrain so the first terrain drape
 * render already includes the route polyline.
 */

import React, {
  useRef,
  useImperativeHandle,
  useEffect,
  forwardRef,
  useMemo,
  useState,
} from 'react';
import { AppState, View, StyleSheet, useWindowDimensions } from 'react-native';

import { useTheme } from '@/shared/app';
import { opacity } from '@/theme';

import { WebView } from 'react-native-webview';
import { veloqWebViewNativeConfig, type WebViewHandle } from '@/features/maps/lib/veloqWebView';
import { mapPageBaseUrl } from '@/features/maps/lib/tileTransport';

import { buildSnapshotWorkerHtml, isMapPageUrl } from '@/features/maps/lib/htmlBuilders';
import {
  markNativeReleasedSurface,
  rebuildReleasedSurfaces,
  registerReleasableSurface,
} from '@/features/maps/lib/mapSurfaceRegistry';
import type { SnapshotRequest } from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';
import { useWebViewBridge } from '@/features/maps/hooks/useWebViewBridge';
import type {
  WebViewBridgeHandlers,
  WebViewBridgeMessage,
} from '@/features/maps/hooks/useWebViewBridge';
import { debug } from '@/shared/debug/debug';
import {
  publishSnapshotQueueTrace,
  unpublishSnapshotQueueShape,
} from '@/features/maps/lib/snapshotQueueTrace';
import {
  SNAPSHOT_POOL_SIZE,
  createSnapshotPool,
  type SnapshotPool,
} from '@/features/maps/lib/snapshotPool';
import { MapWebViewHost } from './MapWebViewHost';
import { CARD_HEIGHT } from '@/features/activity/light';

const log = debug.create('TerrainSnapshotWebView');

const SNAPSHOT_HEIGHT = CARD_HEIGHT;

const scheduleTimer = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export interface TerrainSnapshotWebViewRef {
  requestSnapshot: (request: SnapshotRequest) => void;
  retryFailed: () => void;
  /**
   * True while the feed is moving. No new render starts until it settles, so
   * a WebView drawing a map does not take the cores the scroll needs. A render
   * already in flight still finishes. Each true renews the hold.
   */
  holdForScroll: (held: boolean) => void;
}

interface TerrainSnapshotWebViewProps {
  /**
   * True while the feed is offscreen. The pool's work pauses with it and the
   * pages stay, so a resume boots nothing. The queue survives, so a resume
   * picks up where it stopped.
   */
  suspended?: boolean;
}

export const TerrainSnapshotWebView = forwardRef<
  TerrainSnapshotWebViewRef,
  TerrainSnapshotWebViewProps
>(function TerrainSnapshotWebView({ suspended = false }, ref) {
  const { width: screenWidth } = useWindowDimensions();
  const { colors } = useTheme();
  // A worker's view coming back or going for good is the one thing that
  // re-renders the pool.
  const [, setViewGenerations] = useState(0);
  // One per worker, created once and never recreated, like the pool.
  const webViewRefs = useRef<{ current: WebViewHandle | null }[] | null>(null);
  if (webViewRefs.current === null) {
    webViewRefs.current = Array.from({ length: SNAPSHOT_POOL_SIZE }, () => ({ current: null }));
  }
  const webViews = webViewRefs.current;
  const poolRef = useRef<SnapshotPool | null>(null);
  if (poolRef.current === null) {
    poolRef.current = createSnapshotPool({
      now: Date.now,
      schedule: scheduleTimer,
      suspended,
      host: {
        inject: (workerId, script) => webViews[workerId]?.current?.injectJavaScript(script),
        reload: (workerId) => webViews[workerId]?.current?.reload(),
        viewsChanged: () => setViewGenerations((generation) => generation + 1),
      },
    });
  }
  const pool = poolRef.current;
  const workerHtmls = useMemo(
    () => webViews.map((_, workerId) => buildSnapshotWorkerHtml(workerId)),
    [webViews]
  );

  // Readable from the debug screen on a release build, where no log reaches a
  // handset.
  useEffect(() => {
    publishSnapshotQueueTrace(pool.queueTrace, pool.shape);
    return () => unpublishSnapshotQueueShape(pool.queueTrace);
  }, [pool]);

  const bridgeHandlers = useMemo<WebViewBridgeHandlers>(() => {
    const workerOf = (data: WebViewBridgeMessage) =>
      typeof data.workerId === 'number' && webViews[data.workerId] !== undefined
        ? data.workerId
        : null;
    return {
      console: (data) => {
        const workerId = workerOf(data);
        if (workerId === null) return;
        if (__DEV__) log.log(`[TerrainSnapshot:JS:${workerId}] ${data.message}`);
      },
      mapReady: (data) => {
        const workerId = workerOf(data);
        if (workerId !== null) pool.mapReady(workerId);
      },
      // Android's trim took this worker's map down in its page. In the
      // foreground nothing waits for a return, so it comes back now.
      nativeMapReleased: (data) => {
        const workerId = workerOf(data);
        if (workerId === null) return;
        if (
          markNativeReleasedSurface(pool.surfaces[workerId]) &&
          AppState.currentState === 'active'
        ) {
          rebuildReleasedSurfaces();
        }
      },
      snapshot: async (data) => {
        const workerId = workerOf(data);
        if (workerId !== null) await pool.snapshot(workerId, data);
      },
      snapshotError: (data) => {
        const workerId = workerOf(data);
        if (workerId !== null) pool.snapshotError(workerId, data);
      },
    };
  }, [pool, webViews]);
  const handleMessage = useWebViewBridge(bridgeHandlers);

  useEffect(() => {
    pool.setSuspended(suspended);
  }, [suspended, pool]);

  // Every worker is a map surface to the background release, as long as the
  // pool is mounted.
  useEffect(() => {
    const offs = pool.surfaces.map((surface) => registerReleasableSurface(surface));
    return () => {
      for (const off of offs) off();
    };
  }, [pool]);

  useEffect(() => {
    // Open again on mount, since a strict-mode remount runs this cleanup first.
    pool.reopen();
    return () => pool.dispose();
  }, [pool]);

  useImperativeHandle(
    ref,
    () => ({
      requestSnapshot: pool.requestSnapshot,
      holdForScroll: pool.holdForScroll,
      retryFailed: pool.retryFailed,
    }),
    [pool]
  );

  return (
    <View style={[styles.container, { width: screenWidth }]} pointerEvents="none">
      <View style={styles.surface}>
        {pool.views().map((view) => (
          <MapWebViewHost key={view.key} style={StyleSheet.absoluteFill}>
            <WebView<object>
              ref={webViews[view.id] as React.RefObject<WebViewHandle>}
              source={{
                html: workerHtmls[view.id],
                baseUrl: mapPageBaseUrl(),
              }}
              style={StyleSheet.absoluteFill}
              scrollEnabled={false}
              focusable={false}
              bounces={false}
              javaScriptEnabled={true}
              domStorageEnabled={true}
              startInLoadingState={false}
              originWhitelist={['*']}
              mixedContentMode="never"
              onShouldStartLoadWithRequest={(request) => isMapPageUrl(request.url)}
              androidLayerType="hardware"
              nativeConfig={veloqWebViewNativeConfig}
              onMessage={handleMessage}
              onRenderProcessGone={view.gone}
              onContentProcessDidTerminate={view.gone}
            />
          </MapWebViewHost>
        ))}
      </View>
      {/* The map surface stays live at near-zero opacity, which a hardware-layer WebView
          can ignore, so an opaque fill over it keeps place labels out of the feed. */}
      <View
        testID="terrain-snapshot-cover"
        style={[styles.cover, { backgroundColor: colors.background }]}
      />
    </View>
  );
});

// Behind the feed, which draws at the base layer. The layer scale has no rung
// below the base.
const BEHIND_FEED = -1;

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    top: 0,
    height: SNAPSHOT_HEIGHT,
    zIndex: BEHIND_FEED,
  },
  surface: {
    ...StyleSheet.absoluteFill,
    opacity: opacity.liveHidden,
  },
  cover: StyleSheet.absoluteFill,
});
