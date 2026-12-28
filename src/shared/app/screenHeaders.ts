/**
 * The navigation chrome for every route the root stack owns, in one place.
 *
 * `null` is a screen that draws its own and takes no header: the tab group,
 * the two auth screens, the redirect, the full-screen recorder and the routes
 * list. The recorder's route turns the platform's header on itself when it
 * shows the manual or strength form, titled with the sport. Everything else
 * takes the platform's header, titled from one i18n key. The settings hub titles
 * the row that opens a screen from the same key, so the two never read
 * differently. A screen has no header code of its own. `overMap` is the header
 * of a map-hero detail screen: transparent
 * and visually untitled, so the platform's back control floats over the hero.
 * A state of that screen with no hero to show takes the opaque header instead,
 * through `noHeroHeaderOptions`.
 *
 * The tab group's children are not root-stack routes, so their headers are in `TAB_HEADERS`.
 */

import type { ParseKeys } from 'i18next';
import React from 'react';

import { HeroBackButton } from '@/shared/app/HeroHeaderButtons';

import { colors, colorWithOpacity, darkColors, SHEET_CORNER_RADIUS, spacing } from '@/theme';

interface ScreenHeader {
  /** i18n key for the title. Resolved in the layout, so the screen stays pure. */
  titleKey?: ParseKeys;
  /** Literal title, for the developer screen, which is not translated. */
  title?: string;
  /** The layout supplies a headerTitle of its own; the key above is what shows until it loads. */
  dynamic?: boolean;
  /** Transparent header with no visible title, laid over a full-bleed map hero. */
  overMap?: boolean;
  /**
   * Collapsing large title on iOS. Only a screen whose first child is its scroll view can take
   * one, so an entry sets it when its screen is ready. The rest stay small: a screen with a row
   * above its scroll view, one with no scroll view, and the three `overMap` entries, which are
   * transparent.
   */
  largeTitle?: boolean;
}

export const SCREEN_HEADERS: Record<string, ScreenHeader | null> = {
  '(tabs)': null,
  login: null,
  'oauth/callback': null,
  'recording/[type]': null,
  routes: null,
  'sheets/activity-type': null,
  'sheets/plan-entry': null,
  'sheets/insight': null,
  'sheets/tile-cache-budget': null,
  'sheets/param-editor': null,
  'sheets/rename': null,
  'sheets/plan-day': null,
  'sheets/plan-activity': null,
  'sheets/plan-places': null,
  'sheets/plan-for-activity': null,
  'sheets/plan-line': null,
  'sheets/plan-week': null,
  'sheets/pick-date': null,
  'sheets/plan-fill': null,
  'sheets/plan-move': null,
  'sheets/plan-steps': null,
  'sheets/plan-weeks': null,
  'sheets/plan-share': null,
  'sheets/plan-stand-in': null,
  'sheets/plan-race': null,
  'sheets/plan-use': null,
  'sheets/plan-file': null,
  'sheets/recorded-set': null,
  'sheets/strength-set': null,
  'sheets/strength-build': null,
  'sheets/strength-import': null,
  'sheets/strength-watch': null,
  'sheets/recovery-key': null,
  'sheets/export-form': null,
  'sheets/webdav': null,
  'sheets/home-privacy': null,
  'sheets/pairing-ask': null,
  'sheets/day-activities': null,
  'sheets/smoothing': null,
  'sheets/stat-detail': null,
  'sheets/intervals-adds': null,
  'sheets/chart-data': null,
  'sheets/crash-log': null,
  'sheets/strength-pairs-info': null,
  'sheets/field-picker': null,
  'sheets/route-overlay': null,
  'sheets/merge-confirm': null,
  'sheets/section-chooser': null,
  'sheets/under-point': null,
  'sheets/explainer': null,
  'sheets/history-range': null,
  'sheets/remote-link': null,
  'sheets/export': null,
  'sheets/add-source': null,
  'sheets/language': null,
  'sheets/map-override': null,
  'sheets/explore-map-style': null,
  'sheets/insight-debug': null,
  'sheets/edit-layout': null,
  'sheets/activity-changes': null,
  'sheets/activity-edit': null,
  'sheets/activity-labels': null,
  'sheets/exercise-picker': null,
  'sheets/exercise-source-info': null,

  'activity/[id]': { overMap: true },
  'exercise/[category]': { titleKey: 'strength.history', largeTitle: true },
  'route/[id]': { overMap: true },
  'section/[id]': { overMap: true },
  // No large title: on iOS 26 the lap list scrolled under a title that never collapsed.
  'activity/zones/[id]': { titleKey: 'activityDetail.zones.title' },
  'section/laps/[id]': { titleKey: 'sections.laps' },
  'section/history/[id]': { titleKey: 'sectionHistory.title', largeTitle: true },
  'route/history/[id]': { titleKey: 'sectionHistory.title', largeTitle: true },

  about: { titleKey: 'about.title', largeTitle: true },
  'health-data': { titleKey: 'healthData.title', largeTitle: true },
  account: { titleKey: 'settings.account', largeTitle: true },
  'athlete-thresholds': { titleKey: 'thresholds.title', largeTitle: true },
  'threshold-changes': { titleKey: 'thresholds.changes.title', largeTitle: true },
  'background-jobs': { titleKey: 'backgroundJobs.title', largeTitle: true },
  // The page replaces this with the job's own title once it knows the token.
  'background-jobs/[job]': { titleKey: 'backgroundJobs.jobTitle.unknown' },
  // The page replaces this with the reason's own name once it knows it.
  'background-jobs/[job]/errors/[reason]': { titleKey: 'backgroundJobs.errors.title' },
  'background-jobs/[job]/left-alone': { titleKey: 'backgroundJobs.errors.leftAloneTitle' },
  // The page replaces this with the job's own title once it knows the token.
  'background-jobs/[job]/runs/[id]': { titleKey: 'backgroundJobs.run.title' },
  'background-jobs/log': { titleKey: 'backgroundJobs.log.title', largeTitle: true },
  'backup-destinations': { titleKey: 'backup.sectionDestinations', largeTitle: true },
  'backup-export': { titleKey: 'backup.sectionExport', largeTitle: true },
  'backup-history': { titleKey: 'backup.history', largeTitle: true },
  'backup-restore': { titleKey: 'backup.sectionRestore', largeTitle: true },
  'backup-settings': { titleKey: 'backup.title', largeTitle: true },
  'best-efforts': { titleKey: 'bestEffortsScreen.title' },
  'cache-settings': { titleKey: 'settings.storage', largeTitle: true },
  // No large title: on iOS 26 the dashboard scrolled under a title that never collapsed.
  debug: { title: 'Developer dashboard' },
  'dev-gallery': { title: 'Component gallery' },
  'detection-preview': { titleKey: 'settings.previewSections' },
  'detection-settings': { titleKey: 'settings.routesAndSections', largeTitle: true },
  'display-settings': { titleKey: 'settings.display', largeTitle: true },
  experimental: { titleKey: 'experimental.title', largeTitle: true },
  sources: null,
  'source/[kind]': { titleKey: 'sources.title', dynamic: true },
  'garmin-connector': { titleKey: 'garmin.title', largeTitle: true },
  'garmin-watch': { titleKey: 'garminWatch.title', largeTitle: true },
  'watch-import': { titleKey: 'watchImport.title', largeTitle: true },
  'import-collection': { titleKey: 'importCollection.title', largeTitle: true },
  'insights-category': { titleKey: 'insights.title', dynamic: true },
  'import-entries': { titleKey: 'importEntries.title' },
  licenses: { titleKey: 'licenses.title', largeTitle: true },
  'app-lock-settings': { titleKey: 'appLock.settings.title', largeTitle: true },
  'linked-devices': { titleKey: 'remoteLink.title', largeTitle: true },
  'linked-devices/[id]': { titleKey: 'remoteLink.title' },
  'map-settings': { titleKey: 'settings.maps', largeTitle: true },
  'map-overrides': { titleKey: 'settings.customiseByActivity' },
  'named-corridors': { titleKey: 'namedCorridors.title', largeTitle: true },
  'plan-assign': { titleKey: 'weekPlan.assignTitle' },
  'plan-library': { titleKey: 'planLibrary.title' },
  'plan-template': { titleKey: 'planLibrary.plan' },
  'plan-settings': { titleKey: 'planReminder.pageTitle', largeTitle: true },
  'notification-faster': { titleKey: 'notifications.settings.fasterThanUsual' },
  'notification-milestones': { titleKey: 'notifications.settings.fitnessMilestone' },
  'notification-records': { titleKey: 'notifications.settings.recordsFrom' },
  'notification-settings': { titleKey: 'notifications.settings.title', largeTitle: true },
  // No large title: the week's figures sit above its scroll view.
  plan: { titleKey: 'plan.title' },
  record: { titleKey: 'recording.startActivity' },
  'recovery-key': { titleKey: 'backup.sectionRecoveryKey', largeTitle: true },
  'recording-data-fields': { titleKey: 'recording.settingsDataFields', largeTitle: true },
  'recording-settings': { titleKey: 'recording.settings', largeTitle: true },
  'route-grouping-preview': { titleKey: 'settings.previewRouteGrouping' },
  'recording/review': { titleKey: 'recording.reviewActivity', largeTitle: true },
  'recordings/[id]': { titleKey: 'recording.library.title', dynamic: true },
  'recordings/index': { titleKey: 'recording.library.title', largeTitle: true },
  'sensor-settings': { titleKey: 'sensors.title', largeTitle: true },
  'strength-equipment': { titleKey: 'strength.equipment.title', largeTitle: true },
  'summary-card-settings': { titleKey: 'settings.summaryCard', largeTitle: true },
};

/**
 * The header of each tab root, by the name the tab group registers it under. A headered tab is a
 * stack of one screen, so the platform draws its title, its trailing items and its search field
 * the way it draws every other screen's. `null` is the map, which is full-bleed under its own
 * controls. The Feed, Fitness and Insights keep a small title: the Feed's pinned cards and the
 * Fitness and Insights page strips sit above their scroll views, and a large title's translucent
 * bar would draw them under the status bar.
 */
export const TAB_HEADERS: Record<string, ScreenHeader | null> = {
  '(feed)': { titleKey: 'navigation.feed' },
  fitness: { titleKey: 'navigation.fitness' },
  map: null,
  insights: { titleKey: 'insights.title' },
  settings: { titleKey: 'settings.title', largeTitle: true },
};

/** The title a header shows: the literal one, else its key translated, else none. */
export function headerTitleOf(
  header: ScreenHeader | null | undefined,
  t: (key: ParseKeys) => string
): string {
  return header?.title ?? (header?.titleKey ? t(header.titleKey) : '');
}

/**
 * The title of each tab, by its route name in `(tabs)/_layout`. The tab group's entry in the root
 * stack takes the focused tab's title, which is what the next screen's back control is named
 * after.
 */
export const TAB_TITLE_KEYS: Record<string, ParseKeys> = {
  '(feed)': 'navigation.feed',
  fitness: 'navigation.fitness',
  map: 'navigation.map',
  insights: 'navigation.insights',
  settings: 'navigation.settings',
};

/**
 * The colour an over-map header draws its title in: the least alpha a colour can carry, which the
 * eye cannot see. Not fully transparent, because that packs to 0 and the Android header reads a
 * title colour of 0 as unset and draws its default colour instead.
 */
const OVER_MAP_TITLE_COLOR = colorWithOpacity(colors.textOnFill, 1 / 255);

/**
 * The transition a root-stack route opens with. The tabs switch instantly. Every
 * other route takes the platform's own default. The stack sets no animation of
 * its own, so this is the only place a route's transition is chosen.
 */
export function screenAnimation(name: string): 'none' | 'default' {
  return name === '(tabs)' ? 'none' : 'default';
}

/**
 * What a sheet route is for, which decides the stops it rests at. A route names a purpose and
 * never a list of fractions, so two sheets for the same job open the same way.
 *
 * - `read`: shows something short, so the sheet is as tall as its content.
 * - `form`: a few fields and their actions, so the sheet is as tall as its content: a floor
 *   under short content leaves empty space between the fields and the actions.
 * - `choose`: a picker or long list, opening at 60% and dragging to the full window.
 * - `fullscreen`: a long scrolling body that takes the whole window at one stop.
 */
const SHEET_PURPOSES = {
  read: 'fitToContents',
  form: 'fitToContents',
  choose: [0.6, 1],
  fullscreen: [1],
} as const satisfies Record<string, number[] | 'fitToContents'>;

type SheetPurpose = keyof typeof SHEET_PURPOSES;

/** A sheet whose stops are decided by its own content, so no shared purpose fits it. */
interface ContentSheet {
  purpose: 'content';
  detents: number[] | 'fitToContents';
}

type SheetEntry = SheetPurpose | ContentSheet;

/**
 * Routes presented as a platform sheet, by name to the purpose that sets their stops. Each is
 * also listed in `SCREEN_HEADERS` as `null`, because a sheet draws its title row with
 * `SheetHeader` from `src/shared/ui`. The insight sheet opens at half the window because its
 * chart and first paragraph fit there, and the under-point list at 40% so the map stays in view.
 */
export const SCREEN_SHEETS: Record<string, SheetEntry> = {
  'sheets/activity-type': 'choose',
  'sheets/plan-entry': 'choose',
  'sheets/insight': { purpose: 'content', detents: [0.5, 1] },
  'sheets/tile-cache-budget': 'read',
  'sheets/param-editor': 'form',
  'sheets/rename': 'form',
  'sheets/plan-day': 'choose',
  'sheets/plan-activity': 'choose',
  'sheets/plan-places': 'choose',
  'sheets/plan-for-activity': 'choose',
  'sheets/plan-line': 'choose',
  'sheets/plan-week': 'choose',
  'sheets/pick-date': 'choose',
  'sheets/plan-fill': 'choose',
  'sheets/plan-move': 'choose',
  'sheets/plan-steps': 'form',
  'sheets/plan-weeks': 'choose',
  'sheets/plan-share': 'choose',
  'sheets/plan-stand-in': 'choose',
  'sheets/plan-race': 'choose',
  'sheets/plan-use': 'choose',
  'sheets/plan-file': 'choose',
  'sheets/recorded-set': 'form',
  'sheets/strength-set': 'form',
  'sheets/strength-build': 'form',
  'sheets/strength-import': 'choose',
  'sheets/strength-watch': 'read',
  'sheets/recovery-key': 'choose',
  'sheets/export-form': 'choose',
  'sheets/webdav': 'form',
  'sheets/home-privacy': 'choose',
  'sheets/pairing-ask': 'choose',
  'sheets/day-activities': 'read',
  'sheets/smoothing': 'read',
  'sheets/stat-detail': 'read',
  'sheets/intervals-adds': 'read',
  'sheets/chart-data': 'choose',
  'sheets/crash-log': 'read',
  'sheets/strength-pairs-info': 'read',
  'sheets/field-picker': 'choose',
  'sheets/route-overlay': 'choose',
  'sheets/merge-confirm': 'choose',
  'sheets/section-chooser': 'read',
  'sheets/under-point': { purpose: 'content', detents: [0.4, 1] },
  'sheets/explainer': 'read',
  'sheets/history-range': 'read',
  'sheets/remote-link': 'read',
  'sheets/export': 'read',
  'sheets/add-source': 'choose',
  'sheets/language': 'choose',
  'sheets/map-override': 'choose',
  'sheets/explore-map-style': 'choose',
  'sheets/insight-debug': 'fullscreen',
  'sheets/edit-layout': 'choose',
  'sheets/activity-changes': 'read',
  'sheets/activity-edit': 'choose',
  'sheets/activity-labels': 'choose',
  'sheets/exercise-picker': 'choose',
  'sheets/exercise-source-info': 'read',
};

/** The stops a sheet route rests at, or undefined for a route that is not a sheet. */
function sheetDetents(name: string): number[] | 'fitToContents' | undefined {
  const entry = SCREEN_SHEETS[name];
  if (!entry) return undefined;
  const detents = typeof entry === 'string' ? SHEET_PURPOSES[entry] : entry.detents;
  return Array.isArray(detents) ? [...detents] : detents;
}

/**
 * Sheet routes whose root is their scroll view, drawn with `SheetScrollView`. The iOS form sheet
 * sizes a scroll view only when it is the first view of the sheet's content: one inside a wrapping
 * view gets the sheet's frame in that view's coordinates and is drawn out of sight, leaving the
 * sheet blank. So on iOS the shared frame draws no view around these routes and hands its fill and
 * padding to the scroll view instead.
 */
const SCROLL_ROOT_SHEETS: ReadonlySet<string> = new Set([
  'sheets/insight',
  'sheets/chart-data',
  'sheets/crash-log',
  'sheets/merge-confirm',
  'sheets/language',
  'sheets/insight-debug',
  'sheets/edit-layout',
  'sheets/activity-changes',
  'sheets/activity-edit',
  'sheets/activity-labels',
  'sheets/plan-day',
  'sheets/plan-activity',
  'sheets/plan-places',
  'sheets/plan-for-activity',
  'sheets/plan-line',
  'sheets/plan-week',
  'sheets/plan-fill',
  'sheets/plan-move',
  'sheets/strength-build',
  'sheets/plan-steps',
  'sheets/plan-weeks',
  'sheets/plan-stand-in',
  'sheets/plan-race',
  'sheets/plan-use',
  'sheets/plan-file',
]);

/** The height the map sheet's lowest stop shows above the bottom inset: the title and key stats. */
const MAP_SHEET_PEEK = 150;
/** The map sheet's resting stop, as a fraction of the window. */
const MAP_SHEET_HALF = 0.65;
/** The least strip of map the map sheet leaves above itself at its highest stop. */
const MAP_SHEET_STRIP = 72;
/** The least gap between two stops, so a window too short for the sizes above keeps three. */
const MAP_SHEET_MIN_STEP = 0.05;
/**
 * The height of the stack's bar under the status bar: 56 dp on Android, and on iOS 44 pt upright
 * and 32 on a phone on its side, where the window is wider than it is tall.
 */
const HEADER_BAR_ANDROID = 56;
const HEADER_BAR_IOS = 44;
const HEADER_BAR_IOS_COMPACT = 32;

/**
 * The bottom edge of the transparent header floating over a map host, from the window's top: the
 * status bar and the stack's bar under it. The bar takes every touch on it, so the sheet at its
 * highest stop starts here or lower, or the bar covers the line the athlete takes it by.
 */
export function mapHostHeaderBottom(os: string, window: SheetWindow): number {
  if (os === 'android') return window.topInset + HEADER_BAR_ANDROID;
  if (os === 'ios') {
    const bar = window.width > window.height ? HEADER_BAR_IOS_COMPACT : HEADER_BAR_IOS;
    return window.topInset + bar;
  }
  return window.topInset;
}

/** The map sheet's three stops as fractions of the window, low to high, or null with no window. */
function mapSheetFractions(os: string, window: SheetWindow): [number, number, number] | null {
  const { height: windowHeight, bottomInset } = window;
  if (windowHeight <= 0) return null;
  const peek = Math.min(
    (MAP_SHEET_PEEK + bottomInset) / windowHeight,
    MAP_SHEET_HALF - MAP_SHEET_MIN_STEP
  );
  const strip = Math.max(MAP_SHEET_STRIP, mapHostHeaderBottom(os, window));
  const full = Math.min(
    Math.max((windowHeight - strip) / windowHeight, MAP_SHEET_HALF + MAP_SHEET_MIN_STEP),
    1
  );
  return [peek, MAP_SHEET_HALF, full];
}

/**
 * The narrowest window that takes the map sheet as a side panel: Material's medium width class,
 * which every iPad window and every Android tablet in portrait reaches and no phone in portrait
 * does. Detents and a map behind the sheet belong to compact width; at regular width a form
 * sheet is a centred card with no detents, so the data docks beside the map instead.
 */
const MAP_SHEET_PANEL_MIN_WINDOW = 600;
/**
 * The shortest window that takes it: Material's compact height class ends at 480 dp. A phone on
 * its side is wide enough and 440 pt or less tall, so it keeps its sheet, and turning it does
 * not mount the open screen again, which the full-screen chart's landscape lock would do.
 */
const MAP_SHEET_PANEL_MIN_HEIGHT = 480;
/** The side panel's width bounds, and the share of the window it takes between them. */
const MAP_SHEET_PANEL_MIN = 360;
const MAP_SHEET_PANEL_MAX = 400;
const MAP_SHEET_PANEL_SHARE = 0.4;

/**
 * The width of the side panel a map screen's data docks in at the window's leading edge, or null
 * on a compact window, where the data is the three-stop sheet. A window is compact when it is
 * narrow or short.
 */
export function mapSheetPanelWidth(window: Pick<SheetWindow, 'width' | 'height'>): number | null {
  if (window.width < MAP_SHEET_PANEL_MIN_WINDOW || window.height < MAP_SHEET_PANEL_MIN_HEIGHT) {
    return null;
  }
  return Math.round(
    Math.min(
      Math.max(window.width * MAP_SHEET_PANEL_SHARE, MAP_SHEET_PANEL_MIN),
      MAP_SHEET_PANEL_MAX
    )
  );
}

/** The classes of window the engine keeps a 3D angle for, by the frames the activity is shown in. */
export type TerrainPoseWindowClass = 'sheet' | 'panel';

/** The bar over a map page and the column of map controls on its trailing side, in dp. */
const PANEL_PAGE_HEADER_BAR = 56;
const PANEL_PAGE_CONTROL_COLUMN = 64;

/**
 * Which 3D angle a window draws an activity at. A window that docks the data as a side panel and
 * whose page, the map beside the panel, is taller than it is wide takes `panel`: a card as wide as
 * the window sits beside a tall, narrow page, and the angle picked for a phone draws far less of
 * the line there. Every other window takes `sheet`, a landscape one with the panel included.
 */
export function terrainPoseWindowClass(
  window: Pick<SheetWindow, 'width' | 'height' | 'topInset'>
): TerrainPoseWindowClass {
  const panel = mapSheetPanelWidth(window);
  if (panel === null) return 'sheet';
  const clearWidth = window.width - panel - PANEL_PAGE_CONTROL_COLUMN;
  const clearHeight = window.height - window.topInset - PANEL_PAGE_HEADER_BAR;
  return clearHeight > clearWidth ? 'panel' : 'sheet';
}

/** A window and the safe-area insets the system gives it, in points. */
export interface SheetWindow {
  width: number;
  height: number;
  topInset: number;
  bottomInset: number;
}

/*
 * The iOS sheet's geometry, measured on the iOS 26.2 simulator with a sheet given custom detents
 * of `maximumDetentValue * fraction`, which is how `react-native-screens` resolves them. The
 * largest height is the window less both insets, and less 10 more under a 20 pt status bar:
 * 860 of 956 on iPhone 17 Pro Max (insets 62, 34), 778 of 874 on iPhone 17 (62, 34), 810 of 912
 * on iPhone Air (68, 34), 734 of 812 on iPhone 11 Pro (44, 34) and 637 of 667 on iPhone SE
 * (20, 0). A detent's height leaves out the bottom inset, which the sheet adds below it. At the
 * largest height the sheet is attached to the window's edges, its top on the top inset. Below
 * it iOS 26 floats the sheet: its bottom 8 above the window's, and the whole sheet scaled by
 * the width less 8 each side over the width. Every top read on those phones is within half a
 * point of that. A detent under about 0.15 floats higher still, and no stop goes that low.
 */
const IOS_SHEET_STATUS_BAR_OFFSET = 10;
/** The largest top inset with a plain status bar, under which the sheet keeps its gap. */
const IOS_PLAIN_STATUS_BAR_MAX = 40;
const IOS_SHEET_FLOAT_MARGIN = spacing.sm;

function iosSheetFloats(osVersion: string | number): boolean {
  return parseInt(String(osVersion), 10) >= 26;
}

/** The iOS sheet's largest height, the `maximumDetentValue` its detents are fractions of. */
function iosSheetLargest(window: SheetWindow): number {
  const gap = window.topInset <= IOS_PLAIN_STATUS_BAR_MAX ? IOS_SHEET_STATUS_BAR_OFFSET : 0;
  return window.height - window.topInset - window.bottomInset - gap;
}

/** The scale a floating iOS sheet is drawn at, and its bottom edge's lift off the window's. */
function iosSheetFloat(osVersion: string | number, window: SheetWindow) {
  if (!iosSheetFloats(osVersion) || window.width <= 0) return { scale: 1, lift: 0 };
  const scale = (window.width - 2 * IOS_SHEET_FLOAT_MARGIN) / window.width;
  return { scale, lift: IOS_SHEET_FLOAT_MARGIN };
}

/** Where the top edge of an iOS sheet at this fraction of its largest height sits in the window. */
function iosSheetTop(fraction: number, osVersion: string | number, window: SheetWindow): number {
  const largest = iosSheetLargest(window);
  if (fraction >= 1) return window.height - window.bottomInset - largest;
  const { scale, lift } = iosSheetFloat(osVersion, window);
  return window.height - lift - scale * (fraction * largest + window.bottomInset);
}

/**
 * The fraction of its largest height that puts an iOS sheet's top edge at `top`, or 1, the
 * edge-attached sheet, where no floating sheet reaches that high.
 */
function iosSheetFraction(top: number, osVersion: string | number, window: SheetWindow): number {
  const { scale, lift } = iosSheetFloat(osVersion, window);
  const fraction =
    ((window.height - lift - top) / scale - window.bottomInset) / iosSheetLargest(window);
  return Math.min(Math.max(fraction, 0), 1);
}

/** The map sheet's stops as the detents the platform's sheet takes, or null where it has none. */
function mapSheetDetents(
  os: string,
  osVersion: string | number,
  window: SheetWindow
): number[] | null {
  if (mapSheetPanelWidth(window) !== null) return null;
  const stops = mapSheetFractions(os, window);
  if (!stops) return null;
  if (os === 'ios') {
    return stops.map((stop) => iosSheetFraction(window.height * (1 - stop), osVersion, window));
  }
  if (os === 'android') return [stops[0], stops[1] * stops[2], stops[2]];
  return stops;
}

/**
 * The three stops a map screen's data sheet rests at, low to high, as fractions of the window,
 * with the height of map left visible above the sheet at each. Peek shows its row clear of the
 * bottom inset, because the sheet runs under the navigation bar and the frame pads it. A window
 * too short for those sizes still gets three ascending stops, and one with no height yet gets
 * none. On iOS each stop is where the sheet actually rests, which at full is the edge-attached
 * sheet's top where the strip is higher than a floating sheet reaches.
 *
 * A regular-width window has no stops: the data is a side panel `panelWidth` wide at the leading
 * edge, the full height of the map, and `panelWidth` is null everywhere else.
 */
export function sheetStops(
  os: string,
  osVersion: string | number,
  window: SheetWindow
): { detents: number[]; visibleMap: number[]; panelWidth: number | null } {
  const panelWidth = mapSheetPanelWidth(window);
  const detents = mapSheetDetents(os, osVersion, window);
  if (!detents) return { detents: [], visibleMap: [], panelWidth };
  const stops = mapSheetFractions(os, window) ?? [];
  const visibleMap =
    os === 'ios'
      ? detents.map((fraction) => iosSheetTop(fraction, osVersion, window))
      : stops.map((stop) => window.height * (1 - stop));
  return { detents: visibleMap.map((map) => 1 - map / window.height), visibleMap, panelWidth };
}

/**
 * Whether the system draws the sheet's background itself. iOS 26 gives a form sheet a
 * translucent material that follows the colour scheme, and an opaque fill laid over it stops
 * short of the sheet's bottom edge and leaves a seam where the material shows below it.
 */
function sheetHasSystemMaterial(os: string, osVersion: string | number): boolean {
  return os === 'ios' && parseInt(String(osVersion), 10) >= 26;
}

/**
 * The stack options that make a listed route a sheet, or undefined for any other route.
 *
 * The grabber is iOS only. Android's sheet defaults to square top corners, so it takes
 * Material's extra-large radius there, and iOS keeps the system's own corners. Where the
 * system draws the sheet's material, the container is cleared so the stack's theme background
 * does not cover it; elsewhere the theme background stays.
 */
export function sheetScreenOptions(name: string, os: string, osVersion: string | number) {
  const detents = sheetDetents(name);
  if (!detents) return undefined;
  return sheetOptions(detents, os, osVersion);
}

/** The stack options of the map sheet route, as `mapSheetScreenOptions` gives them. */
interface MapSheetScreenOptions {
  presentation: 'formSheet' | 'card';
  headerShown: boolean;
  gestureEnabled: boolean;
  sheetGrabberVisible: boolean;
  /** Absent on a card, since the stack reads an empty list as a sheet with no stop to open at. */
  sheetAllowedDetents?: number[] | 'fitToContents';
  sheetInitialDetentIndex?: number;
  sheetLargestUndimmedDetentIndex?: 'last';
  sheetShouldOverflowTopInset?: boolean;
  sheetCornerRadius?: number;
  contentStyle?: { backgroundColor: string };
}

/**
 * The stack options of a map screen's data sheet: the sheet edges every other sheet takes, at
 * the three stops of `sheetStops`, opened at the middle one. No stop dims what is behind, so the
 * map under the sheet stays lit and takes its gestures at every stop. The dismiss gesture is
 * off, so a drag stops at the lowest stop and back is what leaves.
 *
 * The Android sheet sizes its middle detent as that detent over the highest, of the whole
 * window, and its highest below the top inset unless told to overflow it. So Android is given
 * the middle stop scaled by the highest, and overflows the inset, which puts all three where
 * `sheetStops` says. iOS takes each detent as a fraction of its largest sheet, so it is given
 * the fraction that puts the sheet's top edge on the stop.
 *
 * A regular-width window presents no sheet: the map screen draws the data in its side panel, so
 * the sheet route is a plain card with no detents and no grabber, which the host never pushes.
 */
export function mapSheetScreenOptions(
  os: string,
  osVersion: string | number,
  window: SheetWindow
): MapSheetScreenOptions {
  if (mapSheetPanelWidth(window) !== null) {
    return {
      presentation: 'card',
      headerShown: false,
      gestureEnabled: false,
      sheetGrabberVisible: false,
    };
  }
  const detents = mapSheetDetents(os, osVersion, window);
  const android = os === 'android' && detents !== null;
  return {
    ...sheetOptions(detents ?? [], os, osVersion),
    sheetInitialDetentIndex: 1,
    sheetLargestUndimmedDetentIndex: 'last' as const,
    gestureEnabled: false,
    ...(android && { sheetShouldOverflowTopInset: true }),
  };
}

function sheetOptions(detents: number[] | 'fitToContents', os: string, osVersion: string | number) {
  return {
    presentation: 'formSheet' as const,
    sheetGrabberVisible: true,
    sheetAllowedDetents: detents,
    headerShown: false,
    ...(os === 'android' && { sheetCornerRadius: SHEET_CORNER_RADIUS }),
    ...(sheetHasSystemMaterial(os, osVersion) && {
      contentStyle: { backgroundColor: 'transparent' },
    }),
  };
}

/**
 * The fill the shared sheet frame paints: the theme's surface, or none where the system draws
 * the sheet's material. The frame is a sheet route's only fill, so no route paints its own.
 */
export function sheetSurface(
  os: string,
  osVersion: string | number,
  isDark: boolean
): string | undefined {
  if (sheetHasSystemMaterial(os, osVersion)) return undefined;
  return isDark ? darkColors.surface : colors.surface;
}

/** How many stops a sheet route rests at; one where it is sized to its content. */
export function sheetDetentCount(name: string): number {
  const detents = sheetDetents(name);
  return Array.isArray(detents) ? detents.length : 1;
}

/** Whether a sheet route rests at more than one detent, so it can be dragged between them. */
export function sheetHasDetents(name: string): boolean {
  const detents = sheetDetents(name);
  return Array.isArray(detents) && detents.length > 1;
}

/**
 * What the shared sheet frame adds around a sheet route's content.
 *
 * Android's stack sheet draws no drag handle, so the frame draws Material's on a sheet that
 * can be dragged between detents, and none on one sized to its content. iOS draws its own
 * grabber. The Android sheet runs under the navigation bar whatever its detents, so every
 * one is padded by the bottom inset. On iOS a sheet sized to its content already ends above
 * the home indicator, and only a resizable one, which reaches the screen's bottom edge, is
 * padded. `wraps` is false for a route in `SCROLL_ROOT_SHEETS` on iOS, where the frame draws no
 * view of its own and its scroll view takes the fill and the padding.
 *
 * `padsKeyboard` is true for an Android sheet with stops, which rises to its highest stop and
 * stays behind the keyboard, so its frame pads by the part covered. An Android sheet sized to its
 * content is lifted above the keyboard natively, and the lift is capped by its content height, so
 * padding it would cut the lift short. iOS lifts every sheet itself.
 */
export function sheetFrame(
  name: string,
  os: string,
  bottomInset: number
): { handle: boolean; paddingBottom: number; wraps: boolean; padsKeyboard: boolean } {
  const resizable = sheetHasDetents(name);
  if (os === 'android') {
    return {
      handle: resizable,
      paddingBottom: bottomInset,
      wraps: true,
      padsKeyboard: Array.isArray(sheetDetents(name)),
    };
  }
  return {
    handle: false,
    paddingBottom: resizable ? bottomInset : 0,
    wraps: !SCROLL_ROOT_SHEETS.has(name),
    padsKeyboard: false,
  };
}

/**
 * Whether a route's header is a large title. Only iOS has one, only an entry that sets
 * `largeTitle` takes it, and a transparent `overMap` header or a `dynamic` custom title never does.
 */
function headerLargeTitle(
  name: string,
  os: string,
  headers: Record<string, ScreenHeader | null> = SCREEN_HEADERS
): boolean {
  const header = headers[name];
  if (os !== 'ios' || !header?.largeTitle) return false;
  return !header.overMap && !header.dynamic;
}

/**
 * The large-title options a route passes to the stack. iOS 26 draws an opaque bar over its own
 * large title, so the large-title appearance is made transparent, the one form that keeps the
 * title visible. The collapsed bar keeps the stack's opaque surface, so content never scrolls
 * under a bare title on the earlier systems.
 */
export function largeTitleScreenOptions(
  name: string,
  os: string,
  headers: Record<string, ScreenHeader | null> = SCREEN_HEADERS
): { headerLargeTitle: boolean; headerLargeStyle?: { backgroundColor: 'transparent' } } {
  if (!headerLargeTitle(name, os, headers)) return { headerLargeTitle: false };
  return { headerLargeTitle: true, headerLargeStyle: { backgroundColor: 'transparent' } };
}

/** What lies under a hero header's controls: a map, the strength diagrams, or no hero at all. */
type HeroGround = 'map' | 'diagrams' | 'none';

/**
 * The chrome of a hero header, answered together so the tint, the control ground, the bar, the
 * status bar and the title never disagree. Over a map the controls sit on a round chip of the
 * theme's raised surface, in the theme's text ink, since the map follows the app theme and no
 * shade band is drawn over it. Over the diagrams the hero is the raised surface itself, so the
 * text ink reads directly and no chip is drawn. In both the bar is transparent and the title is
 * left to the hero. Past the hero, or with no hero, the bar is opaque in the theme's surface and
 * draws the title.
 */
export function heroChrome({
  ground,
  scrolledPastHero,
  isDark,
}: {
  ground: HeroGround;
  scrolledPastHero: boolean;
  isDark: boolean;
}): {
  tint: string;
  statusBarStyle: 'light' | 'dark';
  headerBackgroundColor: string;
  controlGround: string | null;
  titleDrawn: boolean;
} {
  const palette = isDark ? darkColors : colors;
  const statusBarStyle = isDark ? 'light' : 'dark';
  if (ground === 'none' || scrolledPastHero) {
    return {
      tint: palette.textPrimary,
      statusBarStyle,
      headerBackgroundColor: palette.surface,
      controlGround: null,
      titleDrawn: true,
    };
  }
  return {
    tint: palette.textPrimary,
    statusBarStyle,
    headerBackgroundColor: 'transparent',
    controlGround: ground === 'map' ? palette.surfaceRaised : null,
    titleDrawn: false,
  };
}

/**
 * The stack header's own options: the theme surface behind it, the theme text for its controls,
 * and each platform's own title metrics. The Material 3 top app bar is flat at rest, so Android
 * draws no toolbar shadow; iOS keeps its bar's separator. Android's native header applies the
 * status bar inset itself, whatever the JavaScript insets read, so while a banner in the top slot
 * has already padded the status bar the header is told to leave it alone.
 */
export function stackHeaderOptions(os: string, isDark: boolean, topSlotFilled = false) {
  const chrome = heroChrome({ ground: 'none', scrolledPastHero: true, isDark });
  return {
    headerShadowVisible: os !== 'android',
    headerStyle: { backgroundColor: chrome.headerBackgroundColor },
    headerTintColor: chrome.tint,
    ...(os === 'android' &&
      topSlotFilled && {
        unstable_nativeProps: { headerConfig: { disableTopInsetApplication: true } },
      }),
  };
}

/**
 * The height of the native stack header's bar, beneath the status bar inset. A notice with no
 * mark in front centres on half of it, so it sits in the header's row.
 */
export function nativeHeaderBarHeight(os: string): number {
  return os === 'android' ? 56 : 44;
}

/**
 * The back-gesture options of a root stack screen. iOS 26 and later pops a pushed screen with a
 * drag that starts anywhere on it, which on a screen whose whole content is a map takes every
 * quick rightward pan. A map-hero screen turns that off and keeps the system's edge swipe, so the
 * map keeps its pan everywhere but the leading edge. Every other screen keeps the default. The
 * option is iOS only.
 */
export function screenGestureOptions(name: string): { fullScreenGestureEnabled?: false } {
  return SCREEN_HEADERS[name]?.overMap ? { fullScreenGestureEnabled: false } : {};
}

/**
 * The header of a map-hero detail screen while it shows its hero: a transparent bar with a title
 * nobody can see. The native stack hands a string `headerTitle` to the native item in place of
 * `title`, so neither this nor the route sets one, and the screen's `title` is its subject's name
 * once the read has it. Both screen readers then find the screen's name in its header and iOS
 * names the next screen's back control after it, while nothing is drawn over the hero. Once the
 * hero has scrolled away the bar stays laid over the page, so nothing under it moves, and takes
 * the colours `heroChrome` gives that state.
 */
export function overMapHeaderOptions({
  title,
  isDark,
  scrolledPastHero = false,
  ground = 'map',
}: {
  title?: string | undefined;
  isDark: boolean;
  scrolledPastHero?: boolean;
  ground?: Exclude<HeroGround, 'none'>;
}) {
  const chrome = heroChrome({ ground, scrolledPastHero, isDark });
  const chipGround = chrome.controlGround;
  return {
    ...(chipGround !== null && {
      headerLeft: () =>
        React.createElement(HeroBackButton, { ground: chipGround, tint: chrome.tint }),
    }),
    headerTransparent: true,
    headerShadowVisible: false,
    headerStyle: { backgroundColor: chrome.headerBackgroundColor },
    headerTitleStyle: { color: OVER_MAP_TITLE_COLOR },
    headerTintColor: chrome.tint,
    ...(title !== undefined && { title }),
  };
}

/**
 * Clears a `headerLeft` an earlier state set, so the platform's own back control draws again. The
 * navigator reads an absent function as the platform's, but its option type forbids an explicit
 * `undefined`, so the value is typed as the function it replaces.
 */
const PLATFORM_BACK = undefined as never;

/**
 * The header of a map-hero detail screen in a state with no hero: the opaque platform header in
 * the theme, as the stack draws it, so content starts directly under it. With a title it names
 * the screen; without one the route keeps the title it has. It sets every option
 * `overMapHeaderOptions` does, because options a screen sets outlast the state that set them.
 */
export function noHeroHeaderOptions({
  title,
  isDark,
  os,
}: {
  title?: string | undefined;
  isDark: boolean;
  os: string;
}) {
  const themed = stackHeaderOptions(os, isDark);
  return {
    headerTransparent: false,
    headerLeft: PLATFORM_BACK,
    ...themed,
    headerTitleStyle: { color: themed.headerTintColor },
    ...(title !== undefined && { title }),
  };
}
