#!/usr/bin/env node
// Fails when a component exported from src/shared/ui/index.ts has no gallery entry and no
// exemption. An entry's id is the export's name in kebab-case.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { coverageProblems } from './lib/galleryCoverage.mjs';

/** Exports that are drawn only inside something else or need a running app, with the reason. */
/** A visual component whose states are not drawn yet; each is to leave this list for an entry. */
const VISUAL_OWED = 'Visual: its entry is still to be drawn.';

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
  FloatingPill: VISUAL_OWED,
  FloatingPillStack: VISUAL_OWED,
  MapSheetToggleHandle: VISUAL_OWED,
  TrackPreview: VISUAL_OWED,
  TrackFetchPill: 'Reads the track download store, whose state a fixture cannot set.',
  BodyNotDownloaded: VISUAL_OWED,
  SyncErrorBanner: 'Reads the sync store, whose state a fixture cannot set.',
  SyncPill: 'Reads the sync store, whose state a fixture cannot set.',
  PermissionNotice: VISUAL_OWED,
  OpenSettingsButton: VISUAL_OWED,
  DeviceAttribution: VISUAL_OWED,
  LanguageList: VISUAL_OWED,
  TipButtons: VISUAL_OWED,
  ExplanationCard:
    'Draws engine-supplied explanation records, which a fixture would have to invent.',
  HeroDateLine: VISUAL_OWED,
  HeroNameRow: VISUAL_OWED,
  HeroPeek: VISUAL_OWED,
  HeroStatsRow: VISUAL_OWED,
  ChartReadout: VISUAL_OWED,
  BlockListEditor: VISUAL_OWED,
  CircleOptionRow: VISUAL_OWED,
  CollapsibleSection: VISUAL_OWED,
  CompassArrow:
    'Takes an Animated.Value driven by the map bearing; StaticCompassArrow has entries.',
  ChromeIcon: VISUAL_OWED,
  ExternalLinkRow: VISUAL_OWED,
  FitText: VISUAL_OWED,
  InlineLink: VISUAL_OWED,
  ProgressRow: VISUAL_OWED,
  SheetActions: VISUAL_OWED,
  StepperControl: VISUAL_OWED,
};

function main() {
  const root = new URL('..', import.meta.url);
  const index = readFileSync(new URL('src/shared/ui/index.ts', root), 'utf8');
  const registry = readFileSync(new URL('src/shared/gallery/registry.tsx', root), 'utf8');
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
