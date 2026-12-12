#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// react-native-screens makes every Android form sheet hideable, so a drag below its lowest
// detent dismisses the sheet's route whatever the route asked for. iOS keeps a sheet whose
// route sets `gestureEnabled: false` on screen. This gives Android the same rule: a sheet is
// hideable by drag only while its screen allows the dismiss gesture, so a sheet that rests
// over a map stops at its lowest detent. Back and a navigation call still close it.
const { definePatch, runCli } = require('./lib');

const FILE = 'android/src/main/java/com/swmansion/rnscreens/bottomsheet/SheetDelegate.kt';
const VERSION = '4.30.1';
const HASH = '6fa84feaed18a2751d12951e88a67aa35234f0bd9e70474b05f3a7f1dff70029';

const SHIPPED = `        behavior.apply {
            isHideable = true
            isDraggable = true
        }
`;
const PATCHED = `        behavior.apply {
            isHideable = screen.isGestureEnabled
            isDraggable = true
        }
`;

const EDITS = [[SHIPPED, PATCHED]];

const patch = definePatch({
  id: 'screens-sheet-hide',
  label: 'Screens sheet hide patch',
  sourceName: 'Screens',
  package: 'react-native-screens',
  version: VERSION,
  hash: HASH,
  file: FILE,
  edits: EDITS,
});

if (require.main === module) runCli('screens-sheet-hide', patch.applyPatch);

module.exports = patch;
