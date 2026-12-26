// Every install patch, in the order `postinstall` applies them. This is the one list the
// installer, the native-tree check and the worktree link step read.
//
//   id           the patch's file name under `scripts/patches/`, without `.js`
//   package      the installed package it edits, or null when it edits the Expo CLI
//   consequence  what a build without it does, printed when `check-native-tree` finds it missing
//   checked      whether `check-native-tree` refuses an installation that lacks it
//   linkedTree   whether `link-worktree-modules` applies it to a worktree's own installation
//
// Each patch's module exports `applyPatch(root, check)`, which throws when the patch cannot be
// applied or, in check mode, is not in place.
const path = require('node:path');

const ENTRIES = [
  {
    id: 'expo-signing',
    package: null,
    consequence: 'A simulator build would ask for a development certificate.',
    checked: false,
    linkedTree: false,
  },
  {
    id: 'expo-location',
    package: 'expo-location',
    consequence: 'A build here would record Android altitude above the ellipsoid.',
    checked: false,
    linkedTree: true,
  },
  {
    id: 'expo-sharing',
    package: 'expo-sharing',
    consequence:
      'A build here would let any app on an Android phone overwrite the library by sharing a file named with a path, and would give every app that answers the share chooser a lasting read grant on each file Veloq shares, the recovery key file included.',
    checked: true,
    linkedTree: true,
  },
  {
    id: 'screens-sheet-width',
    package: 'react-native-screens',
    consequence: 'A build here would draw every sheet across the full width of a tablet.',
    checked: true,
    linkedTree: false,
  },
  {
    id: 'screens-sheet-hide',
    package: 'react-native-screens',
    consequence:
      'A build here would let a drag dismiss a sheet that is meant to stay on screen, and the keyboard of a sheet above open the one under it.',
    checked: true,
    linkedTree: false,
  },
  {
    id: 'screens-sheet-scroll',
    package: 'react-native-screens',
    consequence: 'A build here would leave a card pushed into a sheet unable to scroll on Android.',
    checked: true,
    linkedTree: false,
  },
  {
    id: 'screens-sheet-slide',
    package: 'react-native-screens',
    consequence:
      'A build here would report no Android sheet position between stops, so the map layers jump as the sheet settles rather than fade with the drag, and an open sheet could not be moved to a stop without presenting it again.',
    checked: true,
    linkedTree: false,
  },
  {
    id: 'rn-uimanager',
    package: 'react-native',
    consequence:
      'A build here would load the constants of every native view manager when the app starts.',
    checked: true,
    linkedTree: false,
  },
];

module.exports = ENTRIES.map((entry) => ({
  ...entry,
  script: `${entry.id}.js`,
  applyPatch: (...args) => require(path.join(__dirname, entry.id)).applyPatch(...args),
}));
