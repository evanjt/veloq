/**
 * The frame every sheet route renders inside, put there by the root stack's
 * `screenLayout` rather than by each route.
 *
 * It is the sheet's only fill, painting the surface except where the system
 * draws the sheet's own material (`sheetSurface`), draws Material's drag handle
 * where Android's stack sheet has none, and pads the content clear of the
 * bottom inset of the window: a form sheet reads no inset of its own, so its footer would end
 * under the gesture bar. `sheetFrame` decides those two per route and platform. The handle is decorative:
 * the stack sheet takes no detent from JavaScript after it opens, so the
 * handle has no action to offer a screen reader, and scrolling the content
 * expands the sheet while back dismisses it. A map sheet moves between its stops
 * by being presented again, so it draws `MapSheetHandle` instead.
 *
 * On iOS a route whose root is its scroll view gets no frame view: the form sheet sizes only a
 * scroll view that is the first view of its content. The frame then hands its fill and padding
 * down through `SheetFrameContext`, and `SheetScrollView` draws them.
 *
 * When the keyboard opens, the Android sheet rises to its highest detent but is not lifted above
 * the keyboard, and its actions row is the last thing in it. So the frame pads its content by
 * the part the keyboard covers, and Cancel and the confirm sit just above the keyboard.
 */

import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/app';
import { useWindowInsets } from '@/shared/app/TopSafeAreaContext';
import {
  SCREEN_SHEETS,
  sheetFrame,
  sheetHasDetents,
  sheetSurface,
} from '@/shared/app/screenHeaders';
import { colors, darkColors, layout, spacing } from '@/theme';

import { KeyboardClearance } from './KeyboardClearance';
import { SheetFrameContext } from './sheetFrameContext';
import { SheetPortalHost } from './SheetPortalHost';

export function SheetFrame({ name, children }: { name: string; children: React.ReactNode }) {
  const { isDark } = useTheme();
  const insets = useWindowInsets();
  const { handle, paddingBottom, wraps } = sheetFrame(name, Platform.OS, insets.bottom);
  const palette = isDark ? darkColors : colors;
  const backgroundColor = sheetSurface(Platform.OS, Platform.Version, isDark);

  if (!wraps) {
    return (
      <SheetFrameContext.Provider value={{ backgroundColor, paddingBottom }}>
        {children}
      </SheetFrameContext.Provider>
    );
  }

  return (
    <View
      testID="sheet-frame"
      style={[sheetHasDetents(name) && styles.fill, { backgroundColor, paddingBottom }]}
    >
      {handle ? (
        <View
          testID="sheet-handle"
          style={styles.handleArea}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View style={[styles.handle, { backgroundColor: palette.track }]} />
        </View>
      ) : null}
      {/* The host fills its parent, so a sheet sized to its content, with no fill of its own, holds none. */}
      <KeyboardClearance>
        {sheetHasDetents(name) ? <SheetPortalHost>{children}</SheetPortalHost> : children}
      </KeyboardClearance>
    </View>
  );
}

/** A sheet route renders inside `SheetFrame`, any other as it is. Part of `rootScreenLayout`. */
export function sheetScreenLayout({
  route,
  children,
}: {
  route: { name: string };
  children: React.ReactElement;
}): React.ReactElement {
  if (!SCREEN_SHEETS[route.name]) return children;
  return <SheetFrame name={route.name}>{children}</SheetFrame>;
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  handleArea: {
    alignItems: 'center',
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  // Material's drag handle, 32 by 4, in the colour of a slider's track.
  handle: {
    width: spacing.xl,
    height: spacing.xs,
    borderRadius: layout.borderRadiusFull,
  },
});
