#!/usr/bin/env node
// Fails when a component exported from src/shared/ui/index.ts has no gallery entry and no
// exemption. An entry's id is the export's name in kebab-case.

import { fileURLToPath } from 'node:url';
import { coverageProblems } from './lib/galleryCoverage.mjs';
import { requiredTrackedText } from './lib/indexedSources.mjs';

/** Exports that are drawn only inside something else or need a running app, with the reason. */
export const EXEMPTIONS = {
  BottomTabBar: 'Needs the navigator it draws tabs for; a fixture would be a stub of the router.',
  BottomPillSlot: 'A positioning host for pills over the tab bar, with nothing of its own to draw.',
  BottomPillStack:
    'A positioning host for pills over the tab bar, with nothing of its own to draw.',
  ComponentErrorBoundary: 'An error boundary: it renders its child, or the fallback it is given.',
  GlobalErrorBoundary: 'An error boundary at the app root; its fallback is drawn by the app shell.',
  ScreenErrorBoundary:
    'An error boundary around a screen; its fallback is drawn by ErrorState, which has entries.',
  ReduceMotionSync: 'Renders nothing: it mirrors the system reduce-motion setting into a store.',
  ShaderWarmup: 'Renders nothing visible: it compiles GPU shaders off-screen at start-up.',
  KeyboardClearance:
    'Renders an empty spacer sized by the keyboard, which a static fixture does not have.',
  KeyboardLift:
    'Pads its children by the keyboard height, which a static fixture does not have, so it draws as a bare wrapper.',
  DialogHost:
    'The mount point of imperative dialogs; its content comes from confirmAction, chooseAction and inform calls, which a fixture cannot make.',
  NoticeHost: 'The mount point of imperative notices; its content comes from showNotice calls.',
  ScreenSafeAreaView:
    'A layout wrapper over the device safe-area insets, with nothing of its own to draw.',
  ScreenScrollView: 'A screen-level scroller; a gallery stage is already inside one.',
  SheetScrollView:
    'A sheet-level scroller that reads the sheet frame context a stage does not provide.',
  ScreenRefreshControl: 'A pull-to-refresh control the scroller mounts, with no static appearance.',
  FullWindowModal: 'A native modal window over the app; it cannot render inside a gallery stage.',
  SwipeableTabs: 'A pager that needs gesture handlers and measured pages from its screen.',
  PressTarget: 'The hit area every pressable wraps; its look is that of its child.',
  Stack: 'A flex layout helper, drawn by every entry that lays out children.',
  HeldRender:
    'Renders its child, or holds a previous child while a transition runs; no appearance of its own.',
  SyncErrorBanner: 'Reads the sync store, whose state a fixture cannot set.',
  SyncPill: 'Reads the sync store, whose state a fixture cannot set.',
  ExplanationCard:
    'Draws engine-supplied explanation records, which a fixture would have to invent.',
  ExplanationBody:
    'Draws engine-supplied explanation records, which a fixture would have to invent.',
  CompassArrow:
    'Takes an Animated.Value driven by the map bearing; StaticCompassArrow has entries.',
};

function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const index = requiredTrackedText(root, 'src/shared/ui/index.ts');
  const registry = requiredTrackedText(root, 'src/shared/gallery/registry.tsx');
  const problems = coverageProblems(index, registry, EXEMPTIONS);
  if (problems.length > 0) {
    console.error(`check-gallery-coverage: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  ${p}`);
    console.error(
      'Add an entry to src/shared/gallery/registry.tsx, or an exemption with its reason.'
    );
    process.exit(1);
  }
  console.log('check-gallery-coverage: every shared component has an entry or an exemption');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
