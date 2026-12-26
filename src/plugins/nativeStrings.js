const fs = require('fs');
const path = require('path');

/**
 * The text native code compiles in and shows before the app has written any
 * snapshot: the widget gallery, the empty widget, the Control, the App Intents
 * and their Siri phrases, and the names of the Android notification channels. A snapshot
 * cannot carry it because none exists yet when it is read, so prebuild
 * generates each platform's catalogue from the app's own locale bundles and the
 * translation stays in one place.
 *
 * On iOS the key is the English literal the Swift already passes: `Text`,
 * `LocalizedStringResource`, `IntentDescription` and the widget configuration
 * modifiers all look a literal up in the bundle's `Localizable` table, and an
 * App Shortcut phrase can only be keyed by its English text, so a catalogue
 * keyed the same way needs no change at the call sites. On Android the key is
 * a resource name, read with `getString` or `@string/`.
 */

const LOCALES_DIR = path.join(__dirname, '..', 'i18n', 'locales');

/**
 * Where each locale bundle lands on each platform. The root bundle, en-GB, is
 * also the bare `en` and Android's default `values`, so a language nobody
 * translated reads it rather than the Swift literal or nothing. de-DE is the
 * bare `de`, so German in Austria reads it too. An Android qualifier with a
 * script or a numeric region needs the BCP 47 `b+` form.
 */
const PLATFORM_LOCALES = {
  'en-GB': { apple: ['en', 'en-GB'], android: [''] },
  'en-US': { apple: ['en-US'], android: ['en-rUS'] },
  'en-AU': { apple: ['en-AU'], android: ['en-rAU'] },
  es: { apple: ['es'], android: ['es'] },
  'es-ES': { apple: ['es-ES'], android: ['es-rES'] },
  'es-419': { apple: ['es-419'], android: ['b+es+419'] },
  fr: { apple: ['fr'], android: ['fr'] },
  'de-DE': { apple: ['de'], android: ['de'] },
  'de-CH': { apple: ['de-CH'], android: ['de-rCH'] },
  nl: { apple: ['nl'], android: ['nl'] },
  it: { apple: ['it'], android: ['it'] },
  pt: { apple: ['pt'], android: ['pt'] },
  'pt-BR': { apple: ['pt-BR'], android: ['pt-rBR'] },
  ja: { apple: ['ja'], android: ['ja'] },
  'zh-Hans': { apple: ['zh-Hans'], android: ['b+zh+Hans'] },
  pl: { apple: ['pl'], android: ['pl'] },
  da: { apple: ['da'], android: ['da'] },
};

/**
 * The `Localizable` keys, each the literal the Swift passes, and the bundle
 * path its translation is read from. Both targets get the whole table: the
 * shared sources are compiled into each, and a key a target never reads costs
 * nothing.
 */
const APPLE_STRINGS = [
  { key: 'Open Veloq', path: 'systemSurfaces.openApp' },
  { key: 'to see your training', path: 'systemSurfaces.toSeeTraining' },
  { key: 'Record', path: 'systemSurfaces.record' },
  { key: 'Start recording an activity.', path: 'systemSurfaces.recordDescription' },
  { key: 'Your summary card from the app.', path: 'systemSurfaces.summaryDescription' },
  { key: 'Latest Activity', path: 'systemSurfaces.latestActivity' },
  {
    key: 'Your most recent activity with its route.',
    path: 'systemSurfaces.latestActivityDescription',
  },
  { key: 'Metric', path: 'systemSurfaces.metric' },
  { key: 'Choose which metric the widget features.', path: 'systemSurfaces.metricDescription' },
  { key: 'Form', path: 'metrics.form' },
  { key: 'Fitness', path: 'metrics.fitness' },
  { key: 'HRV', path: 'metrics.hrv' },
  { key: 'RHR', path: 'metrics.rhr' },
  { key: 'Summary', path: 'systemSurfaces.summary' },
  { key: 'Summary Card', path: 'settings.summaryCard' },
  { key: 'Show Sparkline', path: 'settings.showSparkline' },
  { key: 'Show Fatigue Line', path: 'settings.showFatigueLine' },
  // What a screen reader says for a Summary plot, keyed by its English words with its slots.
  { key: '{{metric}} plotted from {{low}} to {{high}}', path: 'systemSurfaces.spoken.plotLimits' },
  { key: 'Supporting Metrics', path: 'settings.supportingMetrics' },
  { key: 'Week', path: 'metrics.week' },
  { key: 'Activities', path: 'metrics.activityCount' },
  { key: 'eFTP', path: 'metrics.eftp' },
  { key: 'Pace', path: 'metrics.pace' },
  { key: 'CSS', path: 'metrics.css' },
  { key: 'Weight', path: 'metrics.weight' },
  { key: 'On', path: 'common.on' },
  { key: 'Off', path: 'common.off' },
  { key: 'Sport', path: 'systemSurfaces.sport' },
  { key: 'Start recording', path: 'systemSurfaces.startRecording' },
  {
    key: 'Opens Veloq ready to record the last sport.',
    path: 'systemSurfaces.startRecordingDescription',
  },
  {
    key: 'Opens Veloq ready to record.',
    path: 'systemSurfaces.controlDescription',
  },
  { key: 'Start a sport', path: 'systemSurfaces.startSport' },
  {
    key: 'Opens Veloq ready to record the chosen sport.',
    path: 'systemSurfaces.startSportDescription',
  },
  { key: 'Recording control', path: 'systemSurfaces.recordingControl' },
  { key: 'Action', path: 'systemSurfaces.action' },
  { key: 'Insights', path: 'systemSurfaces.insights' },
  { key: 'The top cards from your Insights tab.', path: 'systemSurfaces.insightsDescription' },
  { key: 'No new insights', path: 'systemSurfaces.insightsEmpty' },
  { key: '+{{rest}} more', path: 'systemSurfaces.insightsMore' },
  { key: 'Kinds', path: 'systemSurfaces.insightKinds' },
  {
    key: 'Choose the kinds of insight to list. None chosen lists them all.',
    path: 'systemSurfaces.insightKindsDescription',
  },
  { key: 'Section PRs', path: 'systemSurfaces.insightKind.sectionPr' },
  { key: 'Section trends', path: 'systemSurfaces.insightKind.sectionTrend' },
  { key: 'Route records', path: 'systemSurfaces.insightKind.route' },
  { key: 'Old PRs', path: 'systemSurfaces.insightKind.stalePr' },
  { key: 'Fitness milestones', path: 'systemSurfaces.insightKind.fitnessMilestone' },
  { key: 'Period comparisons', path: 'systemSurfaces.insightKind.periodComparison' },
  { key: 'Strength progression', path: 'systemSurfaces.insightKind.strengthProgression' },
  { key: 'Strength balance', path: 'systemSurfaces.insightKind.strengthBalance' },
  { key: 'HRV trends', path: 'systemSurfaces.insightKind.hrvTrend' },
  { key: 'Efficiency trends', path: 'systemSurfaces.insightKind.efficiencyTrend' },
  { key: 'Changed sections', path: 'systemSurfaces.insightKind.sectionChanged' },
  { key: 'Strength', path: 'insights.strength' },
  { key: 'The muscles you trained, shaded by sets.', path: 'systemSurfaces.strengthDescription' },
  { key: 'Plan', path: 'plan.title' },
  { key: 'Today and the next two days of your plan.', path: 'systemSurfaces.planDescription' },
  { key: 'Nothing planned', path: 'systemSurfaces.planEmpty' },
  { key: 'Today', path: 'time.today' },
  { key: 'Tomorrow', path: 'systemSurfaces.planTomorrow' },
  // What a screen reader says for the recording card's clock, distance, status and controls.
  { key: 'Moving time', path: 'recording.fields.movingTime' },
  { key: 'Distance', path: 'activity.distance' },
  { key: 'Recording', path: 'recording.status.recording' },
  { key: 'Paused', path: 'recording.paused' },
  { key: 'Pause recording', path: 'systemSurfaces.spoken.pauseRecording' },
  { key: 'Resume recording', path: 'systemSurfaces.spoken.resumeRecording' },
  // The strength card's rest countdown and the set that follows.
  { key: 'Rest', path: 'recording.strengthRest' },
  { key: 'Next step', path: 'recording.workoutNext' },
];

/**
 * The push extension's own `Localizable` keys. It shares no sources with the
 * widget, so it carries only what it reads: the title it posts over the
 * server's English line when the engine cannot answer, the same string the
 * engine's fallback entry reads from the stored templates, and the two lines a
 * visible link wake is rewritten to: the title naming the browser the engine
 * answers for the wake id, with the general one for a wake it names none for.
 */
const PUSH_EXTENSION_STRINGS = [
  { key: 'Activity Recorded', path: 'notifications.activityRecorded.title' },
  { key: 'Open Veloq to update {{name}}', path: 'remoteLink.wakeTitle' },
  { key: 'Open Veloq to update a linked browser', path: 'remoteLink.wakeTitleUnnamed' },
  { key: 'It has not been able to update for a day.', path: 'remoteLink.wakeBody' },
];

/**
 * The Siri phrases, keyed as an `AppShortcuts` table requires: the English
 * phrase with each interpolation written `${name}`. The bundles write the same
 * slots the i18next way, `{{app}}` and `{{sport}}`.
 */
const APP_SHORTCUT_PHRASES = [
  { key: 'Start a ride on ${applicationName}', path: 'systemSurfaces.phrases.startRide' },
  { key: 'Start recording on ${applicationName}', path: 'systemSurfaces.phrases.startRecording' },
  { key: 'Start a ${applicationName} ride', path: 'systemSurfaces.phrases.startAppRide' },
  { key: 'Start a ${sport} on ${applicationName}', path: 'systemSurfaces.phrases.startSport' },
  { key: 'Record a ${sport} on ${applicationName}', path: 'systemSurfaces.phrases.recordSport' },
];

const PHRASE_SLOTS = { app: '${applicationName}', sport: '${sport}' };

/**
 * The purpose strings iOS shows inside its permission prompts, by Info.plist
 * key, and the bundle path each reads. Every one the generated Info.plist
 * carries is here, including those a plugin adds for an API the app links but
 * never asks for, which keep their key so the binary's linked APIs still have a
 * stated purpose. Legacy location access shares the background text.
 */
const INFO_PLIST_STRINGS = [
  { key: 'NSLocationWhenInUseUsageDescription', path: 'permissions.locationWhenInUse' },
  { key: 'NSLocationAlwaysAndWhenInUseUsageDescription', path: 'permissions.locationBackground' },
  { key: 'NSLocationAlwaysUsageDescription', path: 'permissions.locationBackground' },
  { key: 'NSBluetoothAlwaysUsageDescription', path: 'permissions.bluetooth' },
  { key: 'NSCameraUsageDescription', path: 'permissions.camera' },
  { key: 'NSMicrophoneUsageDescription', path: 'permissions.microphone' },
  { key: 'NSFaceIDUsageDescription', path: 'permissions.faceId' },
  { key: 'NSMotionUsageDescription', path: 'permissions.motion' },
  { key: 'NSLocalNetworkUsageDescription', path: 'permissions.localNetwork' },
  { key: 'NSHealthShareUsageDescription', path: 'permissions.healthShare' },
];

/** The Android resources, by name, and the bundle path each reads. */
const ANDROID_STRINGS = [
  { name: 'widget_open_app', path: 'systemSurfaces.openApp' },
  { name: 'widget_refresh', path: 'systemSurfaces.refresh' },
  { name: 'widget_refreshing', path: 'systemSurfaces.refreshing' },
  { name: 'widget_to_see_training', path: 'systemSurfaces.toSeeTraining' },
  { name: 'widget_recording', path: 'recording.status.recording' },
  { name: 'widget_activity_label', path: 'systemSurfaces.latestActivity' },
  { name: 'widget_activity_description', path: 'systemSurfaces.latestActivityDescription' },
  { name: 'widget_summary_label', path: 'systemSurfaces.summary' },
  { name: 'widget_summary_description', path: 'systemSurfaces.summaryDescription' },
  { name: 'widget_summary_choose', path: 'systemSurfaces.metricDescription' },
  { name: 'widget_summary_metric', path: 'systemSurfaces.metric' },
  { name: 'widget_summary_follow_card', path: 'settings.summaryCard' },
  { name: 'widget_summary_sparkline', path: 'settings.showSparkline' },
  { name: 'widget_summary_fatigue_line', path: 'settings.showFatigueLine' },
  { name: 'widget_summary_plot_limits', path: 'systemSurfaces.spoken.plotLimits' },
  { name: 'widget_summary_period', path: 'systemSurfaces.spoken.periodButton' },
  { name: 'widget_summary_supporting', path: 'settings.supportingMetrics' },
  { name: 'widget_summary_on', path: 'common.on' },
  { name: 'widget_summary_off', path: 'common.off' },
  { name: 'widget_summary_save', path: 'common.save' },
  { name: 'widget_insights_label', path: 'systemSurfaces.insights' },
  { name: 'widget_insights_description', path: 'systemSurfaces.insightsDescription' },
  { name: 'widget_insights_empty', path: 'systemSurfaces.insightsEmpty' },
  { name: 'widget_insights_more', path: 'systemSurfaces.insightsMore' },
  { name: 'widget_insights_kinds_choose', path: 'systemSurfaces.insightKindsDescription' },
  { name: 'widget_insights_save', path: 'common.save' },
  { name: 'widget_strength_label', path: 'insights.strength' },
  { name: 'widget_strength_description', path: 'systemSurfaces.strengthDescription' },
  { name: 'widget_plan_label', path: 'plan.title' },
  { name: 'widget_plan_description', path: 'systemSurfaces.planDescription' },
  { name: 'widget_plan_empty', path: 'systemSurfaces.planEmpty' },
  { name: 'widget_plan_more', path: 'systemSurfaces.insightsMore' },
  { name: 'widget_plan_today', path: 'time.today' },
  { name: 'widget_plan_tomorrow', path: 'systemSurfaces.planTomorrow' },
  { name: 'widget_insight_kind_section_pr', path: 'systemSurfaces.insightKind.sectionPr' },
  { name: 'widget_insight_kind_section_trend', path: 'systemSurfaces.insightKind.sectionTrend' },
  { name: 'widget_insight_kind_route', path: 'systemSurfaces.insightKind.route' },
  { name: 'widget_insight_kind_stale_pr', path: 'systemSurfaces.insightKind.stalePr' },
  {
    name: 'widget_insight_kind_fitness_milestone',
    path: 'systemSurfaces.insightKind.fitnessMilestone',
  },
  {
    name: 'widget_insight_kind_period_comparison',
    path: 'systemSurfaces.insightKind.periodComparison',
  },
  {
    name: 'widget_insight_kind_strength_progression',
    path: 'systemSurfaces.insightKind.strengthProgression',
  },
  {
    name: 'widget_insight_kind_strength_balance',
    path: 'systemSurfaces.insightKind.strengthBalance',
  },
  { name: 'widget_insight_kind_hrv_trend', path: 'systemSurfaces.insightKind.hrvTrend' },
  {
    name: 'widget_insight_kind_efficiency_trend',
    path: 'systemSurfaces.insightKind.efficiencyTrend',
  },
  {
    name: 'widget_insight_kind_section_changed',
    path: 'systemSurfaces.insightKind.sectionChanged',
  },
  { name: 'notification_channel_sectionPr_name', path: 'notifications.settings.sectionPr' },
  {
    name: 'notification_channel_fasterThanUsual_name',
    path: 'notifications.settings.fasterThanUsual',
  },
  {
    name: 'notification_channel_fitnessMilestone_name',
    path: 'notifications.settings.fitnessMilestone',
  },
  {
    name: 'notification_channel_slowerThanUsual_name',
    path: 'notifications.settings.slowerThanUsual',
  },
  {
    name: 'notification_channel_newSection_name',
    path: 'notifications.settings.newSection',
  },
  {
    name: 'notification_channel_strengthSession_name',
    path: 'notifications.settings.strengthSession',
  },
  { name: 'notification_channel_recorded_name', path: 'notifications.activityRecorded.title' },
];

const LOCALIZABLE_FILE = 'Localizable.xcstrings';
// A `.strings` table per language rather than a catalogue: Xcode refuses an
// `AppShortcuts` catalogue below iOS 17, and the app deploys to 16.4.
const APP_SHORTCUTS_FILE = 'AppShortcuts.strings';
const STALE_APP_SHORTCUTS_FILE = 'AppShortcuts.xcstrings';
const INFO_PLIST_STRINGS_FILE = 'InfoPlist.strings';
const ANDROID_STRINGS_FILE = 'native_strings.xml';

const REGIONAL_BASES = {
  'en-AU': 'en-GB',
  'en-US': 'en-GB',
  'es-ES': 'es',
  'es-419': 'es',
};

function withOverrides(base, overrides) {
  const result = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    const inherited = result[key];
    result[key] =
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      inherited &&
      typeof inherited === 'object' &&
      !Array.isArray(inherited)
        ? withOverrides(inherited, value)
        : value;
  }
  return result;
}

function loadLocaleBundles(dir = LOCALES_DIR) {
  const bundles = {};
  for (const locale of Object.keys(PLATFORM_LOCALES)) {
    bundles[locale] = JSON.parse(fs.readFileSync(path.join(dir, `${locale}.json`), 'utf8'));
  }
  for (const [variant, base] of Object.entries(REGIONAL_BASES)) {
    bundles[variant] = withOverrides(bundles[base], bundles[variant]);
  }
  return bundles;
}

/**
 * A translation, or a refused prebuild naming the gap. Falling back to English
 * here would ship the untranslated string the catalogue exists to remove, and
 * the parity test keeps every bundle complete, so a gap is a defect.
 */
function translation(bundles, locale, dotted) {
  const value = dotted.split('.').reduce((node, part) => node?.[part], bundles[locale]);
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`native strings: ${locale} has no translation at ${dotted}`);
  }
  return value;
}

function catalogue(entries, bundles) {
  const strings = {};
  for (const { key, path: dotted } of entries) {
    const localizations = {};
    for (const [locale, { apple }] of Object.entries(PLATFORM_LOCALES)) {
      const value = translation(bundles, locale, dotted);
      for (const language of apple) {
        localizations[language] = { stringUnit: { state: 'translated', value } };
      }
    }
    strings[key] = { extractionState: 'manual', localizations };
  }
  return { sourceLanguage: 'en', strings, version: '1.0' };
}

function localizableCatalogue(bundles) {
  return catalogue(APPLE_STRINGS, bundles);
}

function pushExtensionCatalogue(bundles) {
  return catalogue(PUSH_EXTENSION_STRINGS, bundles);
}

/** Each Apple language's phrases, keyed by the English phrase. */
function appShortcutPhrases(bundles) {
  const byLanguage = {};
  for (const [locale, { apple }] of Object.entries(PLATFORM_LOCALES)) {
    const phrases = {};
    for (const { key, path: dotted } of APP_SHORTCUT_PHRASES) {
      phrases[key] = translation(bundles, locale, dotted).replace(
        /\{\{(\w+)\}\}/g,
        (slot, name) => PHRASE_SLOTS[name] ?? slot
      );
    }
    for (const language of apple) byLanguage[language] = phrases;
  }
  return byLanguage;
}

/** A `.strings` literal: a backslash, a quote or a newline would end or bend it. */
function encodeStringsLiteral(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function stringsTable(entries, source) {
  const lines = Object.entries(entries).map(
    ([key, value]) => `"${encodeStringsLiteral(key)}" = "${encodeStringsLiteral(value)}";`
  );
  return `/* Generated at prebuild from ${source}. Do not edit. */\n${lines.join('\n')}\n`;
}

/** Every `AppShortcuts.strings`, keyed by its path under the app directory. */
function appShortcutsStringFiles(bundles) {
  const files = {};
  for (const [language, phrases] of Object.entries(appShortcutPhrases(bundles))) {
    files[path.join(`${language}.lproj`, APP_SHORTCUTS_FILE)] = stringsTable(
      phrases,
      'src/i18n/locales'
    );
  }
  return files;
}

/** One locale's purpose strings, keyed by Info.plist key. */
function infoPlistPurposes(bundles, locale) {
  return Object.fromEntries(
    INFO_PLIST_STRINGS.map(({ key, path: dotted }) => [key, translation(bundles, locale, dotted)])
  );
}

/**
 * The purpose strings Info.plist itself carries: those of the development
 * region, which a device language with no table of its own reads. A config
 * naming no region gets Xcode's own, `en`.
 */
function infoPlistFallback(developmentRegion = 'en', bundles = loadLocaleBundles()) {
  const locale = Object.keys(PLATFORM_LOCALES).find((candidate) =>
    PLATFORM_LOCALES[candidate].apple.includes(developmentRegion)
  );
  if (!locale) throw new Error(`native strings: no locale bundle for ${developmentRegion}`);
  return infoPlistPurposes(bundles, locale);
}

/** Every `InfoPlist.strings`, keyed by its path under the app directory. */
function infoPlistStringFiles(bundles) {
  const files = {};
  for (const [locale, { apple }] of Object.entries(PLATFORM_LOCALES)) {
    const table = stringsTable(
      infoPlistPurposes(bundles, locale),
      `src/i18n/locales/${locale}.json`
    );
    for (const language of apple) {
      files[path.join(`${language}.lproj`, INFO_PLIST_STRINGS_FILE)] = table;
    }
  }
  return files;
}

/**
 * A value as aapt reads it back unchanged. Markup characters are entities, and
 * a backslash, a quote or an apostrophe is escaped, since aapt strips an
 * unescaped quote and refuses an unescaped apostrophe. A leading `@` or `?`
 * would read as a reference.
 */
function encodeAndroidString(value) {
  const escaped = value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n');
  return /^[@?]/.test(escaped) ? `\\${escaped}` : escaped;
}

/** The inverse of `encodeAndroidString` once the XML parser has read the entities. */
function decodeAndroidString(text) {
  return text.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
}

function androidStringsXml(bundles, locale) {
  const lines = ANDROID_STRINGS.map(
    ({ name, path: dotted }) =>
      `  <string name="${name}">${encodeAndroidString(translation(bundles, locale, dotted))}</string>`
  );
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated at prebuild from src/i18n/locales/${locale}.json. Do not edit. -->
<resources>
${lines.join('\n')}
</resources>
`;
}

/** Every strings file, keyed by its `values` directory. */
function androidStringFiles(bundles) {
  const files = {};
  for (const [locale, { android }] of Object.entries(PLATFORM_LOCALES)) {
    for (const qualifier of android) {
      files[qualifier ? `values-${qualifier}` : 'values'] = androidStringsXml(bundles, locale);
    }
  }
  return files;
}

function writeAndroidStrings(resDir, bundles = loadLocaleBundles()) {
  for (const [dir, xml] of Object.entries(androidStringFiles(bundles))) {
    fs.mkdirSync(path.join(resDir, dir), { recursive: true });
    fs.writeFileSync(path.join(resDir, dir, ANDROID_STRINGS_FILE), xml);
  }
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * The extension and the app each get the string catalogue; the phrases go to
 * the app alone, since only the app target's `AppShortcutsProvider` counts, and
 * so do the purpose strings, since only the app asks for a permission.
 */
function writeIosCatalogues({ widgetDir, appDir }, bundles = loadLocaleBundles()) {
  const localizable = json(localizableCatalogue(bundles));
  for (const dir of [widgetDir, appDir]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, LOCALIZABLE_FILE), localizable);
  }
  const appFiles = { ...appShortcutsStringFiles(bundles), ...infoPlistStringFiles(bundles) };
  for (const [file, text] of Object.entries(appFiles)) {
    fs.mkdirSync(path.dirname(path.join(appDir, file)), { recursive: true });
    fs.writeFileSync(path.join(appDir, file), text);
  }
  // An earlier prebuild wrote the phrases as a catalogue, which fails the build.
  fs.rmSync(path.join(appDir, STALE_APP_SHORTCUTS_FILE), { force: true });
}

/** The push extension's string catalogue, written beside its sources. */
function writePushExtensionCatalogue(extensionDir, bundles = loadLocaleBundles()) {
  fs.mkdirSync(extensionDir, { recursive: true });
  fs.writeFileSync(
    path.join(extensionDir, LOCALIZABLE_FILE),
    json(pushExtensionCatalogue(bundles))
  );
}

/**
 * Every Apple language a catalogue carries, for the project's known regions.
 * The app config declares these as the bundle's localisations.
 */
function appleLanguages() {
  return Object.values(PLATFORM_LOCALES).flatMap(({ apple }) => apple);
}

module.exports = {
  PLATFORM_LOCALES,
  APPLE_STRINGS,
  APP_SHORTCUT_PHRASES,
  PUSH_EXTENSION_STRINGS,
  ANDROID_STRINGS,
  INFO_PLIST_STRINGS,
  LOCALIZABLE_FILE,
  APP_SHORTCUTS_FILE,
  INFO_PLIST_STRINGS_FILE,
  STALE_APP_SHORTCUTS_FILE,
  ANDROID_STRINGS_FILE,
  loadLocaleBundles,
  localizableCatalogue,
  pushExtensionCatalogue,
  appShortcutPhrases,
  appShortcutsStringFiles,
  infoPlistFallback,
  infoPlistStringFiles,
  androidStringFiles,
  encodeAndroidString,
  decodeAndroidString,
  writeAndroidStrings,
  writeIosCatalogues,
  writePushExtensionCatalogue,
  appleLanguages,
};
