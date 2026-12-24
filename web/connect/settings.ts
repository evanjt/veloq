// The connect page's settings: which of the phone's settings screens the page
// lays out, which it keeps to the phone, and what each address shows. Pure, so
// a test drives it without a browser.
//
// The sections are one flat list in the site map's order. A section whose
// screen the page reads opens a readable pane; a screen the phone keeps to
// itself opens a pane that says why and carries no control. `#/settings`
// names no section and opens the first.

import { weight } from './format';
import type { ParseKeys } from 'i18next';

import type { AthleteProfile, FfiThresholdSource } from './schema';
import { SOURCE_KEYS, type ListedSource } from './figureSources';

/** A settings section the page lists on the left. */
export type SettingsRow = { screen: string; title: ParseKeys };

/** An entry the phone keeps to itself, and the one sentence on why. */
export type PhoneOnly = { title: ParseKeys; why: ParseKeys; screen?: string };

/** What the right-hand pane shows for an address. */
export type Pane =
  | { kind: 'readable'; title: ParseKeys; note: ParseKeys | null }
  | { kind: 'phone'; title: ParseKeys; why: ParseKeys }
  | { kind: 'unknown' };

/** The key of the one line at the top of every readable pane whose values are not written here yet. */
export const PANE_NOTE: ParseKeys = 'connectPage.settings.paneNote';

/** The key of the line at the top of the display pane: what it writes and what stays on the phone. */
export const DISPLAY_NOTE: ParseKeys = 'connectPage.settings.displayNote';

/** The screen whose pane writes, drawn by the detection pane. */
export const DETECTION_SCREEN = 'detection-settings';

/** The screen whose table sets each sport's thresholds and shows the zones. */
export const THRESHOLDS_SCREEN = 'thresholds-settings';

/** The screen whose pane edits the athlete's bars, plates and fixed weights. */
export const EQUIPMENT_SCREEN = 'strength-equipment';

/** The screen whose pane sets how the page reaches the phone: directly on this network, or only so. */
export const LINK_SCREEN = 'link-settings';

/** The screen whose choices write through `settings.set`. */
const DISPLAY_SCREEN = 'display-settings';

/** The section that holds the choices this browser keeps for itself. */
export const THIS_BROWSER_SCREEN = 'this-browser';

/** Where a setting is kept. */
export type Kept = 'browser' | 'phone' | 'intervals';

/** The words for each place a setting is kept. */
export const KEPT_LABELS: Readonly<Record<Kept, ParseKeys>> = {
  browser: 'connectPage.settings.kept.browser',
  phone: 'connectPage.settings.kept.phone',
  intervals: 'connectPage.settings.kept.intervals',
};

/** One setting the page lists: the section that draws it, its name and where it is kept. */
export type SettingRow = {
  id: string;
  screen: string;
  label: ParseKeys;
  kept: Kept;
  /** The phone's settings key, for a row the phone keeps as one value. */
  key?: string;
};

/**
 * Every setting the page lists, each with where it is kept. The one table the
 * section panes, the search and the palette read.
 */
export const SETTING_ROWS: readonly SettingRow[] = [
  {
    id: 'theme',
    screen: THIS_BROWSER_SCREEN,
    label: 'connectPage.settings.values.theme',
    kept: 'browser',
  },
  {
    id: 'language',
    screen: THIS_BROWSER_SCREEN,
    label: 'connectPage.settings.values.language',
    kept: 'browser',
  },
  {
    id: 'shortcuts',
    screen: THIS_BROWSER_SCREEN,
    label: 'connectPage.settings.browser.shortcuts',
    kept: 'browser',
  },
  {
    id: 'sidebar',
    screen: THIS_BROWSER_SCREEN,
    label: 'connectPage.settings.browser.sidebar',
    kept: 'browser',
  },
  {
    id: 'phone-theme',
    screen: 'display-settings',
    label: 'connectPage.settings.values.theme',
    kept: 'phone',
    key: 'veloq-theme-preference',
  },
  {
    id: 'phone-language',
    screen: 'display-settings',
    label: 'connectPage.settings.values.language',
    kept: 'phone',
    key: 'veloq-language-preference',
  },
  {
    id: 'units',
    screen: 'display-settings',
    label: 'connectPage.settings.values.units',
    kept: 'phone',
    key: 'veloq-unit-preference',
  },
  {
    id: 'primary-sport',
    screen: 'display-settings',
    label: 'connectPage.settings.values.primarySport',
    kept: 'phone',
    key: 'veloq-primary-sport',
  },
  {
    id: 'wellness-smoothing',
    screen: 'display-settings',
    label: 'connectPage.settings.values.wellnessSmoothing',
    kept: 'phone',
    key: 'veloq-wellness-smoothing',
  },
  { id: 'maps', screen: 'map-settings', label: 'connectPage.settings.rows.maps', kept: 'phone' },
  {
    id: 'summary-card',
    screen: 'summary-card-settings',
    label: 'connectPage.settings.rows.summaryCard',
    kept: 'phone',
  },
  {
    id: 'notifications',
    screen: 'notification-settings',
    label: 'connectPage.settings.rows.notifications',
    kept: 'phone',
  },
];

/** The address that opens a row's section with the row in focus. */
export const settingRowHref = (row: SettingRow): string => `#/settings/${row.screen}?row=${row.id}`;

/**
 * The rows whose label or value holds the text, ignoring case; every row for
 * empty text. `words` gives a row's label and value as the page shows them.
 */
export function searchRows(
  query: string,
  words: (row: SettingRow) => { label: string; value: string | null }
): SettingRow[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return [...SETTING_ROWS];
  return SETTING_ROWS.filter((row) => {
    const { label, value } = words(row);
    return (
      label.toLocaleLowerCase().includes(needle) ||
      (value?.toLocaleLowerCase().includes(needle) ?? false)
    );
  });
}

/** How many of the rows each section draws. */
export function matchCounts(rows: readonly SettingRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.screen] = (counts[row.screen] ?? 0) + 1;
  return counts;
}

/**
 * The sections in the site map's order. The link's pane leaves for Devices
 * once its new home renders it; until then it keeps its place at the end.
 * Garmin, backup, import and export and storage are Library sections.
 */
export const SETTINGS_SECTIONS: readonly [SettingsRow, ...SettingsRow[]] = [
  { screen: THIS_BROWSER_SCREEN, title: 'connectPage.settings.rows.thisBrowser' },
  { screen: THRESHOLDS_SCREEN, title: 'connectPage.settings.rows.thresholds' },
  { screen: EQUIPMENT_SCREEN, title: 'strength.equipment.title' },
  { screen: DISPLAY_SCREEN, title: 'connectPage.settings.rows.display' },
  { screen: 'map-settings', title: 'connectPage.settings.rows.maps' },
  { screen: 'summary-card-settings', title: 'connectPage.settings.rows.summaryCard' },
  { screen: 'notification-settings', title: 'connectPage.settings.rows.notifications' },
  { screen: DETECTION_SCREEN, title: 'connectPage.settings.rows.detection' },
  { screen: 'linked-devices', title: 'connectPage.settings.rows.linkedDevices' },
  { screen: LINK_SCREEN, title: 'connectPage.settings.rows.link' },
];

/** The section an address shows: the one it names, or the first when it names none. */
export function shownSection(screen: string | null): string {
  return screen || SETTINGS_SECTIONS[0].screen;
}

/** What the phone keeps to itself, each with its reason. */
export const ON_THE_PHONE: PhoneOnly[] = [
  {
    title: 'connectPage.settings.phoneOnly.sensors.title',
    screen: 'sensor-settings',
    why: 'connectPage.settings.phoneOnly.sensors.why',
  },
  {
    title: 'connectPage.settings.phoneOnly.recording.title',
    screen: 'recording-settings',
    why: 'connectPage.settings.phoneOnly.recording.why',
  },
  {
    title: 'connectPage.settings.phoneOnly.account.title',
    screen: 'account-settings',
    why: 'connectPage.settings.phoneOnly.account.why',
  },
  {
    title: 'connectPage.settings.phoneOnly.backupRestore.title',
    screen: 'backup-restore-settings',
    why: 'connectPage.settings.phoneOnly.backupRestore.why',
  },
  {
    title: 'connectPage.settings.phoneOnly.clearCache.title',
    screen: 'clear-cache-settings',
    why: 'connectPage.settings.phoneOnly.clearCache.why',
  },
];

/** The line a readable pane opens with, or null for a pane that writes everything it shows. */
function noteOf(screen: string): ParseKeys | null {
  if (
    screen === DETECTION_SCREEN ||
    screen === THRESHOLDS_SCREEN ||
    screen === EQUIPMENT_SCREEN ||
    screen === LINK_SCREEN ||
    screen === THIS_BROWSER_SCREEN
  ) {
    return null;
  }
  return screen === DISPLAY_SCREEN ? DISPLAY_NOTE : PANE_NOTE;
}

/**
 * What an address under `#/settings` shows. No screen is the first section; a
 * screen the page lays out is readable; one the phone keeps is named with its
 * reason; anything else is not on the browser yet.
 */
export function pane(screen: string | null): Pane {
  const shown = shownSection(screen);
  const row = SETTINGS_SECTIONS.find((candidate) => candidate.screen === shown);
  if (row) return { kind: 'readable', title: row.title, note: noteOf(row.screen) };
  const phone = ON_THE_PHONE.find((entry) => entry.screen === shown);
  if (phone) return { kind: 'phone', title: phone.title, why: phone.why };
  return { kind: 'unknown' };
}

/** One option of a choice control. */
export type ChoiceOption = { value: string; label: ParseKeys };

/**
 * A control a readable pane draws from the phone's read. A choice is written
 * through `settings.set`; a text is shown and kept to the phone. `value` is
 * what the phone holds, or null when the setting is not set there.
 */
export type PaneControl =
  | {
      kind: 'choice';
      key: string;
      label: ParseKeys;
      value: string | null;
      isDefault: boolean;
      scope: 'phone';
      options: ChoiceOption[];
    }
  | {
      kind: 'text';
      key: string;
      label: ParseKeys;
      value: string | null;
      isDefault: boolean;
      scope: 'phone';
    };

/** `fallback` is the value in effect while the phone holds none; null where the phone has none to name. */
type SettingSpec = { label: ParseKeys; options?: ChoiceOption[]; fallback?: string };

const SETTING_SPECS: Readonly<Record<string, SettingSpec>> = {
  'veloq-theme-preference': {
    label: 'connectPage.settings.values.theme',
    fallback: 'system',
    options: [
      { value: 'system', label: 'connectPage.settings.options.system' },
      { value: 'light', label: 'connectPage.settings.options.light' },
      { value: 'dark', label: 'connectPage.settings.options.dark' },
    ],
  },
  'veloq-language-preference': {
    label: 'connectPage.settings.values.language',
    fallback: 'system',
  },
  'veloq-unit-preference': {
    label: 'connectPage.settings.values.units',
    fallback: 'auto',
    options: [
      { value: 'auto', label: 'connectPage.settings.options.auto' },
      { value: 'metric', label: 'connectPage.settings.options.metric' },
      { value: 'imperial', label: 'connectPage.settings.options.imperial' },
    ],
  },
  'veloq-primary-sport': {
    label: 'connectPage.settings.values.primarySport',
    options: [
      { value: 'Cycling', label: 'connectPage.settings.options.cycling' },
      { value: 'Running', label: 'connectPage.settings.options.running' },
      { value: 'Swimming', label: 'connectPage.settings.options.swimming' },
    ],
  },
  'veloq-wellness-smoothing': {
    label: 'connectPage.settings.values.wellnessSmoothing',
    fallback: 'auto',
  },
  'veloq-route-settings': { label: 'connectPage.settings.values.routes' },
};

/** The settings each readable screen draws, by the screen's address. */
export const SCREEN_SETTINGS: Readonly<Record<string, readonly string[]>> = {
  [DISPLAY_SCREEN]: [
    'veloq-theme-preference',
    'veloq-language-preference',
    'veloq-unit-preference',
    'veloq-primary-sport',
    'veloq-wellness-smoothing',
  ],
};

/**
 * The screens drawn from `settings.preferences`: the phone keeps each as one
 * stored object, and the engine names its fields, so no value reaches the
 * page as the stored text.
 */
export const PREFERENCE_SCREENS = {
  'map-settings': 'settings-maps',
  'summary-card-settings': 'settings-summary-card',
  'notification-settings': 'settings-notifications',
} as const;

export type PreferenceScreen = keyof typeof PREFERENCE_SCREENS;

export const isPreferenceScreen = (screen: string): screen is PreferenceScreen =>
  screen in PREFERENCE_SCREENS;

/**
 * The controls of a readable screen, from the phone's `settings.get`. Every
 * key the screen draws has a control: one the phone holds nothing for shows
 * the value in effect and is marked as the default.
 */
export function paneControls(
  screen: string,
  answer: { values: { key: string; value: string | null }[] } | undefined
): PaneControl[] {
  const keys = SCREEN_SETTINGS[screen];
  if (!keys || !answer) return [];
  const held = new Map(answer.values.map((entry) => [entry.key, entry.value]));
  return keys.flatMap((key): PaneControl[] => {
    const spec = SETTING_SPECS[key];
    const isHeld = held.get(key) != null;
    if (!spec) return [];
    const value = held.get(key) ?? spec.fallback ?? null;
    const base = { key, label: spec.label, value, isDefault: !isHeld, scope: 'phone' } as const;
    return [
      spec.options ? { kind: 'choice', ...base, options: spec.options } : { kind: 'text', ...base },
    ];
  });
}

/** The page's words for what decided the unit system, by the engine's word for it. */
const UNIT_SOURCE_KEYS: Readonly<Record<string, ParseKeys>> = {
  athlete: 'connectPage.settings.source.phone',
  'intervals.icu': 'connectPage.settings.source.intervals',
  device: 'connectPage.settings.source.device',
};

/** The page's words for where a profile value came from, or null when it has none. */
const originKey = (origin: FfiThresholdSource | null | undefined): ParseKeys | null =>
  (origin && SOURCE_KEYS[origin as ListedSource]) || null;

/** One row of the Profile pane: its value, its source's words and the pane where it is changed. */
export type ProfileRow = {
  key: 'name' | 'units' | 'weight';
  value: string;
  source: ParseKeys | null;
  link: string | null;
};

/**
 * The Profile pane's rows, each value and its origin as the engine resolved
 * them. Weight is the profile's figure; the thresholds table edits it.
 */
export function profileRows(
  profile:
    | Partial<
        Pick<
          AthleteProfile,
          'name' | 'nameSource' | 'unitSystem' | 'unitSystemSource' | 'weightKg' | 'weightSource'
        >
      >
    | null
    | undefined
): ProfileRow[] {
  const rows: ProfileRow[] = [];
  if (profile?.name) {
    rows.push({
      key: 'name',
      value: profile.name,
      source: originKey(profile.nameSource),
      link: null,
    });
  }
  if (profile?.unitSystem) {
    rows.push({
      key: 'units',
      value: profile.unitSystem,
      source: UNIT_SOURCE_KEYS[profile.unitSystemSource ?? ''] ?? null,
      link: DISPLAY_SCREEN,
    });
  }
  if (profile?.weightKg != null) {
    rows.push({
      key: 'weight',
      value: weight(profile.weightKg) ?? '',
      source: originKey(profile.weightSource),
      link: THRESHOLDS_SCREEN,
    });
  }
  return rows;
}

/** The page's words for the unit system intervals.icu's `measurementPreference` names. */
export function measurementKey(preference: string | null | undefined): ParseKeys | null {
  if (preference === 'meters') return 'connectPage.settings.options.metric';
  if (preference === 'feet') return 'connectPage.settings.options.imperial';
  return null;
}

const SYNC_STATE_KEYS: Readonly<Record<string, ParseKeys>> = {
  idle: 'connectPage.settings.syncState.idle',
  syncing: 'connectPage.settings.syncState.syncing',
  paused: 'connectPage.settings.syncState.paused',
  authExpired: 'connectPage.settings.syncState.authExpired',
};

/** The page's words for a sync state, or null for a state it has none for. */
export const syncStateKey = (state: string | null | undefined): ParseKeys | null =>
  (state && SYNC_STATE_KEYS[state]) || null;

const STATUS_SCREENS = new Set(['linked-devices']);

/** Whether the page reads the values of a screen from the phone. */
export const readsScreen = (screen: string) =>
  screen in SCREEN_SETTINGS ||
  isPreferenceScreen(screen) ||
  screen === DETECTION_SCREEN ||
  screen === THRESHOLDS_SCREEN ||
  screen === EQUIPMENT_SCREEN ||
  screen === LINK_SCREEN ||
  screen === THIS_BROWSER_SCREEN ||
  STATUS_SCREENS.has(screen);

/** The page's words for each choice the preference panes name; a value the page has no word for is written as the phone sent it. */
const PREFERENCE_NAMES: Readonly<Record<string, ParseKeys>> = {
  light: 'connectPage.settings.preferences.style.light',
  dark: 'connectPage.settings.preferences.style.dark',
  satellite: 'connectPage.settings.preferences.style.satellite',
  off: 'connectPage.settings.preferences.terrain.off',
  smart: 'connectPage.settings.preferences.terrain.smart',
  always: 'connectPage.settings.preferences.terrain.always',
};

const METRIC_NAMES: Readonly<Record<string, ParseKeys>> = {
  hrv: 'connectPage.settings.preferences.metrics.hrv',
  rhr: 'connectPage.settings.preferences.metrics.rhr',
  weekHours: 'connectPage.settings.preferences.metrics.weekHours',
  weekCount: 'connectPage.settings.preferences.metrics.weekCount',
  ftp: 'connectPage.settings.preferences.metrics.ftp',
  thresholdPace: 'connectPage.settings.preferences.metrics.thresholdPace',
  css: 'connectPage.settings.preferences.metrics.css',
  fitness: 'connectPage.settings.preferences.metrics.fitness',
  form: 'connectPage.settings.preferences.metrics.form',
  weight: 'connectPage.settings.preferences.metrics.weight',
};

/** The key of a map style or a 3D terrain mode name, or null for one the page has no word for. */
export const preferenceNameKey = (value: string): ParseKeys | null =>
  PREFERENCE_NAMES[value] ?? null;

/** The key of a summary card metric's name, or null for one the page has no word for. */
export const metricNameKey = (metric: string): ParseKeys | null => METRIC_NAMES[metric] ?? null;

/** The settings the page shows, in the order the phone's settings list has them. */
export const SETTING_LABELS: readonly (readonly [key: string, label: ParseKeys])[] = [
  ['veloq-theme-preference', 'connectPage.settings.values.theme'],
  ['veloq-language-preference', 'connectPage.settings.values.language'],
  ['veloq-unit-preference', 'connectPage.settings.values.units'],
  ['veloq-primary-sport', 'connectPage.settings.values.primarySport'],
  ['veloq-wellness-smoothing', 'connectPage.settings.values.wellnessSmoothing'],
  ['veloq-route-settings', 'connectPage.settings.values.routes'],
  ['veloq-recording-preferences', 'connectPage.settings.values.recording'],
  ['veloq-experimental', 'connectPage.settings.values.experimental'],
];
