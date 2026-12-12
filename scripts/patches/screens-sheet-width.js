#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// react-native-screens builds an Android form sheet's behaviour with Material's
// no-argument `BottomSheetBehavior`, which has no maximum width, and gives the sheet no
// gravity. On a window wider than 640 dp the sheet then spans the window from the left
// edge. The cap belongs to the native sheet, since its surface, corners and scrim are
// drawn there, so this gives the behaviour Material's 640 dp modal width and centres the
// sheet. A window under 640 dp, a phone in portrait, lays out as before.
const { definePatch, runCli } = require('./lib');

const FILE = 'android/src/main/java/com/swmansion/rnscreens/ScreenStackFragment.kt';
const VERSION = '4.30.1';
const HASH = 'bc1e41a12139946bdd11aa502486df93c1d75fb05f6fd5463946a10044d38bcb';

/** Each edit as the package ships the lines and as the patch leaves them. */
const EDITS = [
  ['import android.os.Bundle\n', 'import android.os.Bundle\nimport android.view.Gravity\n'],
  [
    `                ).apply {
                    behavior =
`,
    `                ).apply {
                    if (screen.usesFormSheetPresentation()) {
                        gravity = Gravity.CENTER_HORIZONTAL
                    }
                    behavior =
`,
  ],
  [
    `    private fun createBottomSheetBehaviour(): BottomSheetBehavior<Screen> = BottomSheetBehavior<Screen>()
`,
    `    private fun createBottomSheetBehaviour(): BottomSheetBehavior<Screen> =
        BottomSheetBehavior<Screen>().apply {
            maxWidth = PixelUtil.toPixelFromDIP(640f).toInt()
        }
`,
  ],
];

const patch = definePatch({
  id: 'screens-sheet-width',
  label: 'Screens sheet width patch',
  sourceName: 'Screens',
  package: 'react-native-screens',
  version: VERSION,
  hash: HASH,
  file: FILE,
  edits: EDITS,
});

if (require.main === module) runCli('screens-sheet-width', patch.applyPatch);

module.exports = patch;
