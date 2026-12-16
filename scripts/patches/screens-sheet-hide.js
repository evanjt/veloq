#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// react-native-screens makes every Android form sheet hideable, so a drag below its lowest
// detent dismisses the sheet's route whatever the route asked for. iOS keeps a sheet whose
// route sets `gestureEnabled: false` on screen. This gives Android the same rule: a sheet is
// hideable by drag only while its screen allows the dismiss gesture, so a sheet that rests
// over a map stops at its lowest detent. Back and a navigation call still close it.
//
// It also reports the window's keyboard to every sheet on screen, and a sheet with several
// detents goes to its highest when it hears one and stays there when the keyboard goes. A sheet
// under another is still on screen, so typing in the upper one left the lower one fully open.
// Here a sheet answers the keyboard only while the focused view is inside it, and lifts with the
// keyboard from then until the keyboard is gone, so one closed with its keyboard up still settles.
const { definePatch, runCli } = require('./lib');

const FILE = 'android/src/main/java/com/swmansion/rnscreens/bottomsheet/SheetDelegate.kt';
const VERSION = '4.30.1';
const HASH = '6fa84feaed18a2751d12951e88a67aa35234f0bd9e70474b05f3a7f1dff70029';

const HIDE_EDIT = [
  `        behavior.apply {
            isHideable = true
            isDraggable = true
        }
`,
  `        behavior.apply {
            isHideable = screen.isGestureEnabled
            isDraggable = true
        }
`,
];

/** Each edit as the package ships the lines and as the patch leaves them. */
const EDITS = [
  HIDE_EDIT,
  [
    `    private var keyboardState: KeyboardState = KeyboardNotVisible
`,
    `    private var keyboardState: KeyboardState = KeyboardNotVisible
    private var liftsWithKeyboard: Boolean = false
`,
  ],
  [
    `        val isImeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
        val imeInset`,
    `        val isImeVisible = insets.isVisible(WindowInsetsCompat.Type.ime()) && screen.hasFocus()
        val imeInset`,
  ],
  [
    `    internal fun handleKeyboardInsetsProgress(insets: WindowInsetsCompat) {
        screen.sheetAnimationCoordinator.handleKeyboardInsetsProgress(insets)
        screen.footer?.handleKeyboardInsetsProgress(insets)
    }
`,
    `    internal fun handleKeyboardInsetsProgress(insets: WindowInsetsCompat) {
        if (isKeyboardVisible || screen.hasFocus()) liftsWithKeyboard = true
        if (!liftsWithKeyboard) return
        screen.sheetAnimationCoordinator.handleKeyboardInsetsProgress(insets)
        screen.footer?.handleKeyboardInsetsProgress(insets)
        if (insets.getInsets(WindowInsetsCompat.Type.ime()).bottom == 0) liftsWithKeyboard = false
    }
`,
  ],
];

/** The edits as an earlier revision left them, which an installed package may still carry. */
const SUPERSEDED = [[HIDE_EDIT]];

const patch = definePatch({
  id: 'screens-sheet-hide',
  label: 'Screens sheet hide patch',
  sourceName: 'Screens',
  package: 'react-native-screens',
  version: VERSION,
  hash: HASH,
  file: FILE,
  edits: EDITS,
  superseded: SUPERSEDED,
});

if (require.main === module) runCli('screens-sheet-hide', patch.applyPatch);

module.exports = patch;
