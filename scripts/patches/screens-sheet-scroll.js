#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// Material's sheet behaviour hands a drag to its content only through one view, the first
// depth first that scrolls nested, and it looks for that view only when the sheet is laid
// out. React Native lays a sheet's content out without laying the sheet out, so a card pushed
// into a map sheet, a pager page changed inside one, or a body mounted after a loading state
// leaves the behaviour holding the view it found before: a covered card moved out of view, or
// one already gone. Every drag then starts outside that view and the sheet takes it, so at the
// sheet's top stop the card on show does not scroll at all. This finds the view again as each
// touch starts, before the behaviour reads it.
//
// The behaviour keeps that view in a package-private field, so the finder is a class in
// Material's package compiled into this library. A Material release that renames the field
// fails the build rather than the gesture.
const { definePatch, runCli } = require('./lib');

const FILE =
  'android/src/main/java/com/swmansion/rnscreens/stack/views/ScreensCoordinatorLayout.kt';
const FINDER_FILE =
  'android/src/main/java/com/google/android/material/bottomsheet/SheetScrollingChild.java';
const VERSION = '4.30.1';
const HASH = '5dc4c64bdebedb3de9a705d2914244bb25b0e21a0281e39892bbc67d2ecfa104';

const FINDER_SOURCE = `package com.google.android.material.bottomsheet;

import android.graphics.Rect;
import android.view.View;
import android.view.ViewGroup;
import java.lang.ref.WeakReference;

/**
 * Finds a sheet's scrolling child again, which the behaviour otherwise does only at layout. The
 * child is the first one depth first that scrolls nested, can move in at least one direction and
 * is under the touch, so a bounded scroller above a pager does not take the drags that start on
 * the pager, and a scroller too short to move holds nothing: the drag goes to the sheet, or to a
 * scrollable view inside it. A touch on a fixed title, under no such view, falls back to the first
 * view anywhere in the sheet that can move.
 */
public final class SheetScrollingChild {
    private SheetScrollingChild() {}

    public static void refresh(BottomSheetBehavior<?> behavior, View sheet, float rawX, float rawY) {
        View child = findUnder(sheet, Math.round(rawX), Math.round(rawY), new Rect());
        if (child == null) child = findMovable(sheet);
        behavior.nestedScrollingChildRef = new WeakReference<>(child);
    }

    private static boolean canMove(View view) {
        return view.canScrollVertically(-1) || view.canScrollVertically(1);
    }

    private static View findUnder(View view, int x, int y, Rect bounds) {
        if (view.getVisibility() != View.VISIBLE) return null;
        if (!view.getGlobalVisibleRect(bounds) || !bounds.contains(x, y)) return null;
        if (view.isNestedScrollingEnabled() && canMove(view)) return view;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0, count = group.getChildCount(); i < count; i++) {
                View found = findUnder(group.getChildAt(i), x, y, bounds);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static View findMovable(View view) {
        if (view.getVisibility() != View.VISIBLE) return null;
        if (view.isNestedScrollingEnabled() && canMove(view)) return view;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0, count = group.getChildCount(); i < count; i++) {
                View found = findMovable(group.getChildAt(i));
                if (found != null) return found;
            }
        }
        return null;
    }
}
`;

/** Each edit as the package ships the lines and as the patch leaves them. */
const EDITS = [
  [
    'import android.content.Context\n',
    'import android.content.Context\nimport android.view.MotionEvent\n',
  ],
  [
    'import androidx.coordinatorlayout.widget.CoordinatorLayout\n',
    'import androidx.coordinatorlayout.widget.CoordinatorLayout\n' +
      'import com.google.android.material.bottomsheet.SheetScrollingChild\n',
  ],
  [
    'import com.facebook.react.uimanager.ReactPointerEventsView\n',
    'import com.facebook.react.uimanager.ReactPointerEventsView\nimport com.facebook.react.uimanager.RootView\n',
  ],
  [
    `    override fun shouldDelayChildPressedState(): Boolean = fragment.screen.usesFormSheetPresentation()
`,
    `    override fun shouldDelayChildPressedState(): Boolean = fragment.screen.usesFormSheetPresentation()

    private var tookGesture = false

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
            tookGesture = false
            fragment.screen.sheetBehavior?.let { SheetScrollingChild.refresh(it, fragment.screen, ev.rawX, ev.rawY) }
        }
        val taken = super.onInterceptTouchEvent(ev)
        if (taken && !tookGesture && ev.actionMasked == MotionEvent.ACTION_MOVE) {
            tookGesture = true
            var up = parent
            while (up != null && up !is RootView) up = up.parent
            (up as? RootView)?.onChildStartedNativeGesture(this, ev)
        }
        return taken
    }
`,
  ],
];

/** The edits as an earlier revision left them, which an installed package may still carry. */
const PREVIOUS_INTERCEPT = `
    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
            fragment.screen.sheetBehavior?.let { SheetScrollingChild.refresh(it, fragment.screen, ev.rawX, ev.rawY) }
        }
        return super.onInterceptTouchEvent(ev)
    }
`;
const PREVIOUS = EDITS.filter(([shipped]) => !shipped.includes('ReactPointerEventsView')).map(
  ([shipped, patched]) => [
    shipped,
    patched.includes('tookGesture') ? shipped + PREVIOUS_INTERCEPT : patched,
  ]
);

const SUPERSEDED = [
  PREVIOUS,
  PREVIOUS.map(([shipped, patched]) => [
    shipped,
    patched.replace(
      'refresh(it, fragment.screen, ev.rawX, ev.rawY)',
      'refresh(it, fragment.screen)'
    ),
  ]),
];

const patch = definePatch({
  id: 'screens-sheet-scroll',
  label: 'Screens sheet scroll patch',
  sourceName: 'Screens',
  package: 'react-native-screens',
  version: VERSION,
  hash: HASH,
  file: FILE,
  edits: EDITS,
  superseded: SUPERSEDED,
  extraFiles: [{ file: FINDER_FILE, source: FINDER_SOURCE }],
});

if (require.main === module) runCli('screens-sheet-scroll', patch.applyPatch);

module.exports = { ...patch, FINDER_FILE, FINDER_SOURCE };
