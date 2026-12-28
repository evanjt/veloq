/**
 * The frame every sheet route renders inside, put there by the root stack's
 * `screenLayout` rather than by each route.
 *
 * It is the sheet's only fill, painting the surface except where the system
 * draws the sheet's own material (`sheetSurface`), draws Material's drag handle
 * where Android's stack sheet has none, and pads the content clear of the
 * bottom inset of the window: a form sheet reads no inset of its own, so its footer would end
 * under the gesture bar. `sheetFrame` decides those two per route and platform. The handle is one
 * adjustable element whose value is the stop the sheet rests at: a tap moves the sheet to the
 * other stop, and a screen reader's increment and decrement move it a stop and stop at either
 * end, through `useRouteSheetStop`. A drag on the content moves the sheet too:
 * a scrolling body raises it first and then scrolls, a body too short to scroll moves it on any
 * vertical drag, and back dismisses it. A map sheet moves between its stops
 * by being presented again, so it draws `MapSheetHandle` instead.
 *
 * On iOS a route whose root is its scroll view gets no frame view: the form sheet sizes only a
 * scroll view that is the first view of its content. The frame then hands its fill and padding
 * down through `SheetFrameContext`, and `SheetScrollView` draws them.
 *
 * When the keyboard opens, an Android sheet with stops rises to its highest detent but is not
 * lifted above the keyboard, and its actions row is the last thing in it. So the frame pads its
 * content by the part the keyboard covers, and Cancel and the confirm sit just above the keyboard.
 * A sheet sized to its content is lifted natively and gets no padding (`sheetFrame`).
 */

import React, { useCallback } from 'react';
import { AccessibilityActionEvent, Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useWindowInsets } from '@/shared/app/TopSafeAreaContext';
import {
  SCREEN_SHEETS,
  sheetDetentCount,
  sheetFrame,
  sheetHasDetents,
  sheetSurface,
} from '@/shared/app/screenHeaders';
import { useRouteSheetStop } from '@/shared/app/routeSheetStop';
import { colors, darkColors, layout, slopToMinTapTarget, spacing } from '@/theme';

import { KeyboardClearance } from './KeyboardClearance';
import { PressTarget } from './PressTarget';
import { SheetFrameContext } from './sheetFrameContext';
import { SheetPortalHost } from './SheetPortalHost';

const STOP_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

/** The handle area's drawn height: the padding above and below the bar, and the bar. */
const HANDLE_AREA_HEIGHT = spacing.md + spacing.xs + spacing.sm;

function SheetHandle({ name }: { name: string }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const count = sheetDetentCount(name);
  const { stop, step } = useRouteSheetStop(count);
  const palette = isDark ? darkColors : colors;

  const onAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === 'increment') step('up');
      else if (event.nativeEvent.actionName === 'decrement') step('down');
    },
    [step]
  );

  return (
    <PressTarget
      testID="sheet-handle"
      style={styles.handleArea}
      onPress={() => step('toggle')}
      hitSlop={slopToMinTapTarget(HANDLE_AREA_HEIGHT)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={t('common.sheetSize')}
      accessibilityValue={{
        text: stop >= count - 1 ? t('maps.sheetStop.full') : t('maps.sheetStop.half'),
      }}
      accessibilityActions={STOP_ACTIONS}
      onAccessibilityAction={onAccessibilityAction}
    >
      <View style={[styles.handle, { backgroundColor: palette.track }]} />
    </PressTarget>
  );
}

export function SheetFrame({ name, children }: { name: string; children: React.ReactNode }) {
  const { isDark } = useTheme();
  const insets = useWindowInsets();
  const { handle, paddingBottom, wraps, padsKeyboard } = sheetFrame(
    name,
    Platform.OS,
    insets.bottom
  );
  const backgroundColor = sheetSurface(Platform.OS, Platform.Version, isDark);

  if (!wraps) {
    return (
      <SheetFrameContext.Provider value={{ backgroundColor, paddingBottom }}>
        {children}
      </SheetFrameContext.Provider>
    );
  }

  // The host fills its parent, so a sheet sized to its content, with no fill of its own, holds none.
  const body = sheetHasDetents(name) ? <SheetPortalHost>{children}</SheetPortalHost> : children;

  return (
    <View
      testID="sheet-frame"
      style={[sheetHasDetents(name) && styles.fill, { backgroundColor, paddingBottom }]}
    >
      {handle ? <SheetHandle name={name} /> : null}
      {padsKeyboard ? <KeyboardClearance>{body}</KeyboardClearance> : body}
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
