/**
 * Scenario: a name is written in two languages, or in a native file and the
 * JavaScript or config that must agree with it. A rename on one side compiles
 * on both and fails on a device, as a push never enriched, a map with no tiles,
 * a widget that never decodes or a bridge call that answers undefined.
 *
 * Expected behaviour: every such pair agrees. Only agreements live here: what
 * one native file does inside itself is the build's business, not this suite's.
 */

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';

import { loadableLocales, loadLocale, localesToLoad } from '@/i18n/localeBundles';
import type { SupportedLocale } from '@/i18n/types';
import { WIPE_INVENTORY, WIPE_TABLE_OWNERS } from '@/shared/storage/wipeInventory';

import {
  MAPLIBRE_GL_CSS_FILE,
  MAPLIBRE_GL_CSS_SHA256,
  MAPLIBRE_GL_JS_FILE,
  MAPLIBRE_GL_JS_SHA256,
} from '@/features/maps/assets/maplibreRenderer.generated';

import {
  FLAG_GZIP,
  FLAG_LAST,
  FRAME_BYTES,
  FRAME_HEADER_BYTES,
  FRAME_VERSION,
  FRAMED_FROM,
  PAGE_MIN_PROTOCOL,
  PAGE_PROTOCOL,
  STUN_SERVER,
} from '../../../web/connect/link';
import { VELOQ_TILE_SCHEME, tileExtension } from '@/features/maps/lib/tileTransport';
import { sectionPalette } from '@/theme/colors';
import { underPointKey } from '@/features/maps/lib/underPoint';
import { STRENGTH_NAME_KEY } from '@/i18n/notificationTemplates';
import { FfiUnderPointKind } from '../__shared__/veloqrsStub';
import { VELOQ_WEBVIEW_COMPONENT_NAME } from '@/features/maps/lib/veloqWebView';
import { SATELLITE_SOURCES, TERRAIN_3D_CONFIG } from '@/features/maps/components/mapStyles';
import { mapPalette } from '@/theme';
import {
  EFFICIENCY_DIRECTION,
  IMPROVEMENT_BASIS,
  LOAD_METRIC,
} from '@/features/insights/lib/engineEnums';
import { SOURCE_KIND } from '@/shared/format/sourceKind';
import { recentRecordWindow } from '@/features/insights/lib/insightsParamsFor';
import { LIBERTY_SOURCES } from '@/features/maps/styles/liberty/sources';
import { widgetPalette } from '@/shared/theme/widgetTheme';
import { headerPrototypes, prototypeMismatches, rustPrototype } from './cPrototypes';
import { SPORT_FAMILY_ORDER } from '@/shared/activity/sportCategories';
import { RECORD_PICKER_URL, WIDGET_STRING_KEYS } from '@/features/home/lib/widgetSnapshot';
import { buildContentState } from '@/features/recording/lib/liveActivity/contentState';
import { KEYCHAIN_ACCESS_GROUP } from '@/shared/app/credentialKeychain';
import { VELOQ_OPEN_EXPORT_URL } from '@/shared/app/supportLinks';
import { PANIC_LOG_NAME, ROUTE_DB_FILES } from '@/shared/storage/routeDbLocation';
import { QUARANTINE_INFIX } from '@/features/settings/lib/backup/databaseSidecars';
import { RECORD_TEMP_PREFIX } from '@/shared/storage/platformRecord';
import { ACTIVITY_LINK_ATHLETE_PARAM } from '@/shared/app/entryRoutes';
import { LIFT_FIELD_APP_ID } from '@/shared/native/garminLiftField';
import { DEFAULT_ACTIVITY_DAYS } from '@/shared/native/activityWindow.generated';
import { EXPERIMENTAL_KEY, experimentalFromStored } from '@/features/settings/stores/DebugStore';
import { DETAIL_STREAM_TYPES, streamTypesKey } from '@/features/activity/lib/engineStreams';
import { ENGINE_ERROR_TAGS } from '@/shared/native/engineError';
import { LAYOUT_BLOCK_LABEL_KEYS } from '@/shared/app/layoutBlockLabels';
import { PHASE_DISPLAY_KEYS } from '@/features/routes/lib/detectionProgress';
import { SUPPORTED_LOCALES } from '@/i18n/types';
import { MUSCLE_NAME_KEYS } from '@/features/strength/lib/muscleNames';
import { MESSAGE_WORDS } from '@/features/insights/lib/candidateWords';
import { AVAILABLE_METRICS, HERO_METRICS } from '@/features/settings/stores/summaryCardPreferences';
import {
  ELEVATION_GAIN_HYSTERESIS_M,
  ELEVATION_SMOOTHING_POINTS,
} from '@/features/recording/lib/elevationChange';
import { GEO_KINDS } from '../../../web/connect/map/protocol';
import type { FfiLinkGeoTracksAsk } from '../../../web/connect/schema';
import { pushDataFor } from '../../../oauth-proxy/src/pushMessages';
import { READABLE_ACCEPT, isReadableName } from '../../../web/connect/importFiles';
import { IMPORT_PICK_TYPES, READABLE } from '@/shared/native/readable';
import { readRustReadable } from '../../../scripts/lib/readableTable';
import { resolvedLocale } from '../i18n/resolvedLocale';

import * as stub from '../__shared__/veloqrsStub';
import {
  BINDING,
  HELPERS,
  appBindingReads,
  engineSurface,
  overrides,
  previewSurface,
  valueExports,
  wrongDefaults,
} from '../__shared__/bindingSurface';

const ROOT = path.join(__dirname, '../../..');
const diskReads = new Map<string, number>();
const realReadFileSync = fs.readFileSync;
jest.spyOn(fs, 'readFileSync').mockImplementation(((
  file: fs.PathOrFileDescriptor,
  ...rest: never[]
) => {
  if (
    typeof file === 'string' &&
    file.startsWith(ROOT) &&
    !file.includes('node_modules') &&
    !/\.(?:[cm]?[jt]sx?|json)$/.test(file)
  ) {
    diskReads.set(file, (diskReads.get(file) ?? 0) + 1);
  }
  return (realReadFileSync as (...a: unknown[]) => unknown)(file, ...rest);
}) as typeof fs.readFileSync);
const texts = new Map<string, string>();
/** A file's text, read from disk the first time any case asks for it. */
const readAbs = (file: string): string => {
  let text = texts.get(file);
  if (text === undefined) {
    text = fs.readFileSync(file, 'utf8');
    texts.set(file, text);
  }
  return text;
};
const read = (rel: string) => readAbs(path.join(ROOT, rel));
const GENERATED = 'modules/veloqrs/src/generated/veloqrs.ts';
const RUST = 'modules/veloqrs/rust/veloqrs/src';
/** The shared link crate, which owns the frame layout and the protocol versions. */
const LINK = 'modules/veloqrs/rust/veloq-link/src';

it('limits native map release to pages with a registered rebuild path', () => {
  const manager = read('modules/veloqrs/android/src/main/java/com/veloq/VeloqWebViewManager.java');
  const marker = 'window._veloqReleasableMap';
  expect(manager).toContain(`${marker} && window.map`);
  expect(read('src/features/maps/lib/htmlBuilders/mapSurface.ts')).toContain(`${marker} = true`);
  expect(read('src/features/maps/lib/htmlBuilders/snapshotWorker.ts')).toContain(
    `${marker} = true`
  );
});

it('uses the Rust launch activity window as the TypeScript default', () => {
  const source = read('modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs');
  const days = source.match(/const ACTIVITY_DAYS: i64 = (\d+);/);
  expect(days).not.toBeNull();
  expect(DEFAULT_ACTIVITY_DAYS).toBe(Number(days?.[1]));
});

// The engine chooses each activity's 3D pose on the ground as the map draws it,
// so it judges heights at the exaggeration the map applies.
it('chooses the 3D pose on terrain at the exaggeration the map draws', () => {
  const source = read(`${RUST}/terrain_pose/mod.rs`);
  const exaggeration = source.match(/pub const TERRAIN_EXAGGERATION: f64 = ([\d.]+);/);
  expect(exaggeration).not.toBeNull();
  expect(TERRAIN_3D_CONFIG.defaultExaggeration).toBe(Number(exaggeration?.[1]));
});

// The Garmin update's gate in the engine reads the experimental row this file's
// fold writes. Both read the same rows: the engine's fixtures are the rows the
// front end writes and the row a master-era build left, and the fold must read
// the first as chosen and the second as not.
it('reads the experimental row the engine gates Garmin writes on, under the same rule', () => {
  const rust = read(`${RUST}/net/tests/garmin_auto_swap.rs`);
  const fixture = (name: string) =>
    rust.match(new RegExp(`const ${name}: &str = r#"(.*?)"#;`))?.[1];
  const chosen = fixture('CHOSEN');
  const underOffMaster = fixture('UNDER_OFF_MASTER');
  expect(chosen).toBeDefined();
  expect(underOffMaster).toBeDefined();

  expect(JSON.parse(chosen ?? '')).toEqual({ features: { garminUpdate: true } });
  expect(experimentalFromStored(chosen ?? null).features.garminUpdate).toBe(true);
  expect(experimentalFromStored(underOffMaster ?? null).features.garminUpdate).toBe(false);

  expect(read(`${RUST}/persistence/settings.rs`)).toMatch(
    /pub const EXPERIMENTAL: &str = "veloq-experimental";/
  );
  expect(EXPERIMENTAL_KEY).toBe('veloq-experimental');
});

// A recording's climbing is counted in TypeScript as it is recorded and
// uploaded as the activity's ascent, so it takes the engine's margin and mean.
it('counts recorded climbing on the margin and mean the engine uses', () => {
  const source = read('modules/veloqrs/rust/tracematch/src/geo_utils.rs');
  const margin = source.match(/const ELEVATION_GAIN_HYSTERESIS_M: f64 = ([\d.]+);/);
  expect(Number(margin?.[1])).toBe(ELEVATION_GAIN_HYSTERESIS_M);
  const window = source.match(
    /let lo = i\.saturating_sub\((\d+)\);\s*let hi = \(i \+ (\d+)\)\.min\(n - 1\);/
  );
  expect(window).not.toBeNull();
  expect(Number(window?.[1]) + Number(window?.[2]) + 1).toBe(ELEVATION_SMOOTHING_POINTS);
});

// The first-use step stores the detail streams under this key, and the detail
// screen reads them under the key the front end builds.
it('keys the first-use detail streams as the detail screen reads them', () => {
  const key = read(`${RUST}/net/sync/profile.rs`).match(
    /const DETAIL_STREAM_TYPES_KEY: &str = "([^"]*)"/s
  )?.[1];
  expect(key).toBeDefined();
  expect(key?.replace(/\\\s*/g, '')).toBe(streamTypesKey(DETAIL_STREAM_TYPES));
});

// The sheet builds a section group's key, and the engine's geo path parses the
// key by the prefix its own constant names. The key is built here and checked
// against that prefix read from the engine, so a rename on either side fails.
it('builds a section group key in the form the engine parses it by', () => {
  const prefix = read(`${RUST}/basemap/geo.rs`).match(
    /const SECTION_GROUP_PREFIX: &str = "([^"]*)";/
  )?.[1];
  expect(prefix).toBeDefined();
  const key = underPointKey(46.2, 7.35, 14, { kind: FfiUnderPointKind.Section, id: 'climb' });
  expect(key).toBe(`46200000_7350000_14_${prefix}climb`);
});

// The app stores the name a lift takes in its language under a key, and the engine saves a lift
// that ended with no name under what it reads at that key. A rename on either side fails.
it('stores the lift name under the key the engine reads it by', () => {
  const key = read(`${RUST}/notifications.rs`).match(
    /pub const STRENGTH_NAME_KEY: &str = "([^"]*)";/
  )?.[1];
  expect(key).toBe(STRENGTH_NAME_KEY);
});

// The profile hook, the account screens, the calories estimate and the strength
// body read the engine's athlete profile by these generated names. The test
// doubles for the profile are records, so a field the Rust record stops
// carrying, or carries under another name, reads as absent on every one of them.
it('types every field the screens read in the athlete profile record', () => {
  const block = read(GENERATED).match(/export type AthleteProfile = \{([\s\S]*?)\n\};/)?.[1];
  expect(block).toBeDefined();
  const fields = [...(block ?? '').matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]);
  expect(fields).toEqual(
    expect.arrayContaining([
      'id',
      'name',
      'profileMedium',
      'sex',
      'measurementPreference',
      'formAsPercent',
      'weightKg',
    ])
  );
});

// The detail screen's stat cards read the engine's activity record by these
// generated names. A field the Rust record stops carrying draws as a card that
// silently never appears, which no type check on the screen can catch once a
// test double stands in for the record.
it('types every field the activity stat cards read in the engine record', () => {
  const block = read(GENERATED).match(/export type FfiActivityRecord = \{([\s\S]*?)\n\};/)?.[1];
  expect(block).toBeDefined();
  const fields = [...(block ?? '').matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]);
  expect(fields).toEqual(
    expect.arrayContaining([
      'isDetail',
      'sportType',
      'movingTime',
      'trainingLoad',
      'intensity',
      'trimp',
      'strainScore',
      'avgHr',
      'maxHr',
      'hrRecovery',
      'calories',
      'weatherTemp',
      'sensorTemp',
      'feelsLike',
      'windSpeed',
      'hasWeather',
      'avgPower',
      'maxPower',
      'eftp',
      'ftp',
      'efficiencyFactor',
      'decoupling',
    ])
  );
});

// The feed card, its context menu and its map preview read the engine's card
// record by these generated names. The card doubles are plain objects, so a
// field the Rust record stops carrying, or carries under another name, draws
// as a figure every card silently leaves out.
it('types every field the feed card reads in the engine card record', () => {
  const block = read(GENERATED).match(/export type FfiFeedCard = \{([\s\S]*?)\n\};/)?.[1];
  expect(block).toBeDefined();
  const fields = [...(block ?? '').matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]);
  expect(fields).toEqual(
    expect.arrayContaining([
      'id',
      'intervalsWebId',
      'sportType',
      'name',
      'startDateLocal',
      'distance',
      'movingTime',
      'elevationGain',
      'avgHr',
      'avgPower',
      'trainingLoad',
      'calories',
      'hasWeather',
      'averageWeatherTemp',
      'skyline',
      'hasGps',
      'hasAltitude',
      'heatmapHidden',
    ])
  );
});

// The FTP milestone compares eFTP against the value this many days earlier,
// and every locale's methodology says so in words.
it('says the FTP comparison window Rust uses in every locale', () => {
  const days = read(`${RUST}/persistence/fitness/derivations/pooled/trends.rs`).match(
    /const FTP_LOOKBACK_DAYS: i64 = (\d+);/
  )?.[1];
  expect(days).toBeDefined();
  const locales = fs
    .readdirSync(path.join(ROOT, 'src/i18n/locales'))
    .filter((f) => f.endsWith('.json'));
  const missing = locales.filter((file) => {
    const bundle = resolvedLocale(file.replace('.json', ''));
    return !new RegExp(`\\b${days}\\b`).test(bundle.insights.methodology.ftpEstimation);
  });
  expect(missing).toEqual([]);
});

type Side = { file: string; has?: string | RegExp; lacks?: string | RegExp };
type Contract = { agree: string; a: Side; b: Side };

const PUSH = 'push/ios/VeloqPushExtension';
const PUSH_RS = 'modules/veloqrs/rust/veloqrs/src/push';
const TILE_IOS = 'modules/veloqrs/ios';
const TILE_ANDROID = 'modules/veloqrs/android/src/main/java/com/veloq';
const WATCH_ANDROID = 'modules/veloq-watch/android/src/main';
const WATCH_KOTLIN = `${WATCH_ANDROID}/java/com/veloq/watch`;
const APP_GROUP = KEYCHAIN_ACCESS_GROUP;

/** A string literal in a TypeScript or JavaScript source, in either quote the formatter may write. */
const quoted = (value: string): RegExp =>
  new RegExp(`(["'])${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`);

// Each native push parser, and how it reads one key of the worker's data.
const PUSH_PARSERS = [
  { file: `${PUSH}/VeloqPushPayload.swift`, read: (key: string) => `data["${key}"]` },
  { file: `${TILE_ANDROID}/ActivityPushEvent.kt`, read: (key: string) => `fields["${key}"]` },
];
// The keys come from running the worker's own builder, not from a copy of them.
const PUSH_KEYS = Object.keys(
  pushDataFor({ type: 'ACTIVITY_UPLOADED', athlete_id: 'i1', activity: { id: 'a1' } })
);

const CONTRACTS: Contract[] = [
  // The push extension and the engine it calls.
  ...[
    'veloq_push_prepare',
    'veloq_push_activity',
    'veloq_push_string_free',
    'veloq_push_record_refusal',
    'veloq_push_payload_reason',
    'veloq_push_widget_snapshot',
    'veloq_push_open_sealed',
    'veloq_push_admit',
  ].map((name) => ({
    agree: `the push extension's ${name} is a symbol Rust exports`,
    a: { file: `${PUSH}/VeloqPushExtension-Bridging-Header.h`, has: `${name}(` },
    b: { file: `${PUSH_RS}/c.rs`, has: new RegExp(`pub (unsafe )?extern "C" fn ${name}\\(`) },
  })),
  {
    agree: 'iOS and Android push through the one composed entry',
    a: {
      file: `${PUSH_RS}/c.rs`,
      has: 'super::activity_push_json_delivering(activity_id, athlete_id, event_type)',
    },
    b: {
      file: `${PUSH_RS}/jni.rs`,
      has: 'super::activity_push_json(&activity_id, &athlete_id, event_type.as_deref())',
    },
  },
  {
    agree: 'the plain and the delivering push entries share the one composed path',
    a: {
      file: `${PUSH_RS}/mod.rs`,
      has: /pub fn activity_push_json\([^)]*\)[^{]*\{\s*activity_push_json_for\(/,
    },
    b: {
      file: `${PUSH_RS}/mod.rs`,
      has: /pub fn activity_push_json_delivering\([^)]*\)[^{]*\{\s*activity_push_json_for\(/,
    },
  },
  {
    agree: 'Android reads the library key the engine names in its push answer',
    a: { file: `${PUSH_RS}/mod.rs`, has: '",\\"key\\":{}"' },
    b: { file: `${TILE_ANDROID}/ActivityPushResponse.kt`, has: 'notification?.optString("key")' },
  },
  {
    agree: 'iOS reads the library key the engine names in its push answer',
    a: { file: `${PUSH_RS}/mod.rs`, has: '",\\"key\\":{}"' },
    b: { file: `${PUSH}/VeloqPushEngine.swift`, has: 'fields["key"] as? String' },
  },
  {
    agree: 'the iOS extension writes the library key where the tap handler reads it',
    a: { file: `${PUSH}/VeloqPushPayload.swift`, has: 'body["activityKey"] = key' },
    b: { file: 'src/features/insights/lib/pushPayload.ts', has: 'text(obj.activityKey)' },
  },
  {
    agree: 'the iOS push payload passes its athlete to the native sentence call',
    a: { file: `${PUSH}/VeloqPushPayload.swift`, has: 'data["athlete_id"]' },
    b: { file: `${PUSH}/VeloqPushEngine.swift`, has: 'veloq_push_activity(id, athlete, event)' },
  },
  {
    agree: 'the iOS extension and the JavaScript task read a link wake by the same event type',
    a: { file: `${PUSH}/VeloqPushPayload.swift`, has: '"LINK_WAKE"' },
    b: { file: 'src/features/insights/lib/pushPayload.ts', has: "'LINK_WAKE'" },
  },
  {
    agree: 'the iOS extension rewrites a link wake only for the visible kind the page names',
    a: { file: `${PUSH}/VeloqPushPayload.swift`, has: 'data["kind"] as? String == "visible"' },
    b: { file: 'src/features/insights/lib/pushPayload.ts', has: "obj.kind === 'visible'" },
  },
  {
    agree: 'the extension point names the class the extension declares',
    a: { file: `${PUSH}/Info.plist`, has: '$(PRODUCT_MODULE_NAME).NotificationService' },
    b: {
      file: `${PUSH}/NotificationService.swift`,
      has: 'class NotificationService: UNNotificationServiceExtension',
    },
  },
  {
    agree: 'the worker asks APNs for the extension the plist registers',
    a: { file: 'oauth-proxy/src/pushMessages.ts', has: 'mutableContent: true' },
    b: { file: `${PUSH}/Info.plist`, has: 'com.apple.usernotifications.service' },
  },
  {
    agree: 'the prebuild runs the plugin that writes the extension target',
    a: { file: 'app.json', has: '"./src/plugins/with-ios-push-extension"' },
    b: { file: 'src/plugins/with-ios-push-extension.js' },
  },
  {
    agree: 'the iCloud carrier loads the module whose plugin entitles its container',
    a: { file: 'app.json', has: '"iCloudContainerIdentifier": "iCloud.com.veloq.app"' },
    b: {
      file: 'src/features/settings/lib/autobackup/backends/icloudBackend.ts',
      has: "require('react-native-cloud-storage')",
    },
  },
  {
    agree: 'the iCloud carrier names the container the config plugin entitles',
    a: { file: 'app.json', has: '"iCloudContainerIdentifier": "iCloud.com.veloq.app"' },
    b: {
      file: 'src/features/settings/lib/autobackup/backends/icloudBackend.ts',
      has: "ICLOUD_CONTAINER = 'iCloud.com.veloq.app'",
    },
  },
  {
    agree: 'the extension reads push data where expo-notifications puts it',
    a: { file: `${PUSH}/VeloqPushPayload.swift`, has: 'userInfo["body"]' },
    b: {
      file: 'node_modules/expo-notifications/ios/ExpoNotifications/Notifications/NotificationRecords.swift',
      has: 'userInfo["body"]',
    },
  },
  ...PUSH_PARSERS.flatMap((parser) =>
    PUSH_KEYS.map((key) => ({
      agree: `${path.basename(parser.file)} reads ${key}, a key pushDataFor writes`,
      a: { file: parser.file, has: parser.read(key) },
      b: { file: 'oauth-proxy/src/pushMessages.ts', has: 'export function pushDataFor(' },
    }))
  ),
  ...PUSH_PARSERS.flatMap((parser) =>
    ['ACTIVITY_UPLOADED', 'ACTIVITY_ANALYZED'].map((event) => ({
      agree: `${path.basename(parser.file)} enriches ${event}, which the worker sends`,
      a: { file: parser.file, has: `"${event}"` },
      b: { file: 'oauth-proxy/src/webhook.ts', has: quoted(event) },
    }))
  ),
  {
    agree: 'the extension opens the database under the name the app moved it to',
    a: { file: `${PUSH}/WidgetSnapshotFile.swift`, has: `"${ROUTE_DB_FILES[0]}"` },
    b: { file: 'src/shared/storage/routeDbLocation.ts', has: `'${ROUTE_DB_FILES[0]}'` },
  },
  {
    agree: 'the wipe deletes the quarantined copy under the name the engine gives it',
    a: {
      file: `${RUST}/persistence/persistent_engine_ffi.rs`,
      has: `format!("{}${QUARANTINE_INFIX}{}{}", db_path, ts, suffix)`,
    },
    b: {
      file: 'src/features/settings/lib/backup/databaseSidecars.ts',
      has: `QUARANTINE_INFIX = '${QUARANTINE_INFIX}'`,
    },
  },
  ...[
    {
      rust: 'EXPORT_HOME_LAT: &str = "__export_home_lat"',
      file: 'src/features/settings/components/ExportPrivacyRow.tsx',
      ts: "HOME_LAT_KEY = '__export_home_lat'",
    },
    {
      rust: 'EXPORT_HOME_LNG: &str = "__export_home_lng"',
      file: 'src/features/settings/components/ExportPrivacyRow.tsx',
      ts: "HOME_LNG_KEY = '__export_home_lng'",
    },
    {
      rust: 'EXPORT_PRIVACY_RADIUS_M: &str = "__export_privacy_radius_m"',
      file: 'src/features/settings/components/ExportPrivacyRow.tsx',
      ts: "RADIUS_KEY = '__export_privacy_radius_m'",
    },
    {
      rustFile: 'net/sync/calendar.rs',
      rust: 'OLDEST_ACTIVITY_DATE_KEY: &str = "oldest_activity_date"',
      file: 'src/shared/app/useOldestActivityDate.ts',
      ts: "OLDEST_ACTIVITY_DATE_KEY = 'oldest_activity_date'",
    },
  ].map(({ rustFile = 'persistence/settings.rs', rust, file, ts }) => ({
    agree: `the engine's clear takes the setting ${file} reads as ${ts.split(' =')[0]}`,
    a: { file: `${RUST}/${rustFile}`, has: rust },
    b: { file, has: ts },
  })),
  ...[
    {
      rust: 'APPLE_HEALTH_ANCHOR: &str = "apple_health.anchor"',
      file: 'src/features/health/lib/appleHealthAnchor.ts',
      ts: "getSetting('apple_health.anchor')",
    },
    {
      rust: 'APPLE_HEALTH_WELLNESS_READ_FROM: &str = "apple_health.wellness_nights_from"',
      file: 'src/features/health/lib/appleHealthWellnessState.ts',
      ts: "SINCE_KEY = 'apple_health.wellness_nights_from'",
    },
    {
      rust: 'APPLE_HEALTH_WELLNESS_ZONES: &str = "apple_health.wellness_zones"',
      file: 'src/features/health/lib/appleHealthWellnessState.ts',
      ts: "ZONES_KEY = 'apple_health.wellness_zones'",
    },
    {
      rust: 'HEALTH_CONNECT_SYNC_STATE: &str = "health_connect_sync_state"',
      file: 'src/features/health/lib/healthConnectSyncState.ts',
      ts: "KEY = 'health_connect_sync_state'",
    },
    {
      rust: 'HEALTH_CONNECT_WELLNESS_READ_FROM: &str = "health_connect.wellness_read_from"',
      file: 'src/features/health/lib/healthConnectSyncState.ts',
      ts: "WELLNESS_SINCE_KEY = 'health_connect.wellness_read_from'",
    },
  ].map(({ rust, file, ts }) => ({
    agree: `${file} keeps the health read cursor the engine leaves out of a record`,
    a: { file: `${RUST}/persistence/settings.rs`, has: rust },
    b: { file, has: ts },
  })),
  {
    agree: 'the Apple Health module defines readWorkouts, which the bridge calls',
    a: {
      file: 'modules/veloq-health/ios/VeloqHealthModule.swift',
      has: 'AsyncFunction("readWorkouts")',
    },
    b: { file: 'src/features/health/lib/appleHealthNative.ts', has: 'native.readWorkouts(' },
  },
  {
    agree: 'the wipe and the open use the panic log name the engine appends to',
    a: { file: `${RUST}/persistence/persistent_engine_ffi.rs`, has: `.join("${PANIC_LOG_NAME}")` },
    b: {
      file: 'src/shared/storage/routeDbLocation.ts',
      has: `PANIC_LOG_NAME = '${PANIC_LOG_NAME}'`,
    },
  },
  {
    agree: 'the wipe deletes the record temporaries under the prefix the engine gives them',
    a: {
      file: `${RUST}/persistence/record_backup.rs`,
      has: `RECORD_TEMP_PREFIX: &str = "${RECORD_TEMP_PREFIX}";`,
    },
    b: {
      file: 'src/shared/storage/platformRecord.ts',
      has: `RECORD_TEMP_PREFIX = '${RECORD_TEMP_PREFIX}'`,
    },
  },
  ...[
    'SEALED_NEEDS_SECRET: &str = "This backup is sealed and needs its secret"',
    'SEALED_WRONG_SECRET: &str = "The secret does not open this backup"',
  ].map((rust) => ({
    agree: `a restore reads the engine's sealed refusal ${rust.split(':')[0]}`,
    a: { file: `${RUST}/persistence/record_backup.rs`, has: rust },
    b: {
      file: 'src/features/settings/lib/backup/restoreRefusal.ts',
      has: `${rust.split(':')[0]} = '${rust.split('"')[1]}'`,
    },
  })),
  {
    agree: 'the native activity entry names its athlete where the app reads it',
    a: {
      file: `${TILE_ANDROID}/ActivityNotificationPoster.kt`,
      has: `veloq://activity/\${Uri.encode(activityId)}?${ACTIVITY_LINK_ATHLETE_PARAM}=`,
    },
    b: {
      file: 'src/shared/app/entryRoutes.ts',
      has: `ACTIVITY_LINK_ATHLETE_PARAM = '${ACTIVITY_LINK_ATHLETE_PARAM}'`,
    },
  },
  {
    agree: 'the Health Connect permission intents open the health data page the app serves',
    a: { file: 'src/plugins/with-android-new-intent.js', has: 'Uri.parse("veloq://health-data")' },
    b: { file: 'src/shared/app/entryRoutes.ts', has: '/^health-data$/' },
  },
  {
    agree: 'the app deletes the folder the share extension copies a shared file into',
    a: { file: 'share/ios/ShareIntoViewController.swift', has: 'sharedIntoFolder = "shared-into"' },
    b: {
      file: 'src/features/settings/lib/backup/openedBackup.ts',
      has: "SHARED_INTO_FOLDER = 'shared-into'",
    },
  },
  {
    agree: 'the extension reads the keychain group the app writes into',
    a: { file: `${PUSH}/VeloqCredentials.swift`, has: `accessGroup = "${KEYCHAIN_ACCESS_GROUP}"` },
    b: { file: 'src/shared/app/credentialKeychain.ts', has: `'${KEYCHAIN_ACCESS_GROUP}'` },
  },
  {
    agree: 'the extension is entitled to the App Group it reads credentials through',
    a: {
      file: `${PUSH}/VeloqPushExtension.entitlements`,
      has: 'com.apple.security.application-groups',
    },
    b: {
      file: `${PUSH}/VeloqPushExtension.entitlements`,
      has: `<string>${KEYCHAIN_ACCESS_GROUP}</string>`,
    },
  },
  {
    agree: 'the extension is entitled to the App Group whose container it opens',
    a: {
      file: `${PUSH}/VeloqPushExtension.entitlements`,
      has: 'com.apple.security.application-groups',
    },
    b: { file: `${PUSH}/WidgetSnapshotFile.swift`, has: `"${APP_GROUP}"` },
  },
  ...['intervals_athlete_id', 'intervals_access_token', 'intervals_api_key'].map((key) => ({
    agree: `the extension reads ${key}, which the auth store writes`,
    a: { file: `${PUSH}/VeloqCredentials.swift`, has: `"${key}"` },
    b: { file: 'src/shared/app/AuthStore.ts', has: `'${key}'` },
  })),
  {
    agree: 'the extension reads the push key under the name the app writes it',
    a: { file: `${PUSH}/VeloqCredentials.swift`, has: '"veloq_push_key"' },
    b: { file: 'src/shared/app/pushKey.ts', has: "'veloq_push_key'" },
  },
  {
    agree: 'the Android push service reads the push key under the name the app writes it',
    a: { file: `${TILE_ANDROID}/PushCredential.kt`, has: '"veloq_push_key"' },
    b: { file: 'src/shared/app/pushKey.ts', has: "'veloq_push_key'" },
  },
  ...['nativeOpenSealed', 'nativeAdmitPush', 'nativePrewarm'].map((name) => ({
    agree: `the Android push bridge declares ${name}, a JNI symbol Rust exports`,
    a: { file: `${TILE_ANDROID}/PushBridge.java`, has: ` ${name}(` },
    b: { file: `${PUSH_RS}/jni.rs`, has: `fn Java_com_veloq_PushBridge_${name}<'local>(` },
  })),
  {
    agree: 'the extension queries the services expo-secure-store writes under',
    a: { file: `${PUSH}/VeloqCredentials.swift`, has: '["app:no-auth", "app:auth", "app"]' },
    b: {
      file: 'node_modules/expo-secure-store/ios/SecureStoreModule.swift',
      has: '"auth" : "no-auth"',
    },
  },

  // A torn-down JavaScript runtime lets go of its observer, on both platforms.
  ...[`${TILE_IOS}/Veloqrs.mm`, 'modules/veloqrs/android/cpp-adapter.cpp'].map((file) => ({
    agree: `${file} tears the runtime down through a symbol Rust exports`,
    a: { file, has: 'veloq_runtime_torn_down();' },
    b: {
      file: `${RUST}/observer.rs`,
      has: 'pub extern "C" fn veloq_runtime_torn_down()',
    },
  })),
  {
    agree: 'the Android module declares the JNI symbol its runtime teardown calls',
    a: { file: `${TILE_ANDROID}/VeloqrsModule.kt`, has: 'external fun nativeRuntimeTornDown()' },
    b: {
      file: 'modules/veloqrs/android/cpp-adapter.cpp',
      has: 'Java_com_veloq_VeloqrsModule_nativeRuntimeTornDown(',
    },
  },
  {
    agree: 'both platforms tear the runtime down when React invalidates the module',
    a: {
      file: `${TILE_ANDROID}/VeloqrsModule.kt`,
      has: /override fun invalidate\(\) \{[^}]*\bnativeRuntimeTornDown\(\)/,
    },
    b: {
      file: `${TILE_IOS}/Veloqrs.mm`,
      has: /- \(void\)invalidate\s*\{(?:(?!\n\})[\s\S])*\bveloq_runtime_torn_down\(\);/,
    },
  },

  // The tile transport, on both platforms.
  ...['veloq_tile_answer', 'veloq_tile_free', 'veloq_glyph_get_or_fetch', 'veloq_geo_get'].map(
    (name) => ({
      agree: `the iOS scheme handler's ${name} is a symbol Rust exports`,
      a: { file: `${TILE_IOS}/VeloqTileSchemeHandler.m`, has: `${name}(` },
      b: {
        file: 'modules/veloqrs/rust/veloqrs/src/basemap/c.rs',
        has: `pub unsafe extern "C" fn ${name}(`,
      },
    })
  ),
  {
    agree: 'the iOS scheme handler takes a tile answer in the shape Rust calls it with',
    a: {
      file: `${TILE_IOS}/VeloqTileSchemeHandler.m`,
      has: 'typedef void (*VeloqTileDone)(void *context, uint8_t *bytes, size_t len, uint16_t status);',
    },
    b: {
      file: 'modules/veloqrs/rust/veloqrs/src/basemap/c.rs',
      has: /unsafe extern "C" fn\(context: \*mut c_void, bytes: \*mut u8, len: usize, status: u16\)/,
    },
  },
  {
    agree: 'the Android tile bridge hands Rust the status array its JNI symbol takes',
    a: {
      file: `${TILE_ANDROID}/TileBridge.java`,
      has: 'private static native byte[] nativeAnswer(String source, int z, int x, int y, int[] status);',
    },
    b: {
      file: 'modules/veloqrs/rust/veloqrs/src/basemap/jni.rs',
      has: /y: jint,\s*status: JIntArray<'local>,\s*\) -> jbyteArray/,
    },
  },
  {
    agree: 'the loopback tile listener admits the origin the Android map page loads on',
    a: {
      file: 'src/features/maps/lib/tileTransport.ts',
      has: "Platform.OS === 'ios' ? `${VELOQ_TILE_SCHEME}://map/` : 'https://veloq.fit/'",
    },
    b: {
      file: 'modules/veloqrs/rust/veloqrs/src/basemap/listener.rs',
      has: 'pub const PAGE_ORIGIN: &str = "https://veloq.fit";',
    },
  },
  {
    agree: 'the iOS scheme handler passes the status out-parameter its C symbol writes',
    a: { file: `${TILE_IOS}/VeloqTileSchemeHandler.m`, has: 'size_t *len, uint16_t *status)' },
    b: { file: 'modules/veloqrs/rust/veloqrs/src/basemap/c.rs', has: 'status: *mut u16,' },
  },
  {
    agree:
      'a throttling tile host reaches the page as the statuses the snapshot worker backs off on',
    a: {
      file: 'src/features/maps/lib/htmlBuilders/snapshotWorker.ts',
      has: 'status === 429 || status === 503',
    },
    b: {
      file: 'modules/veloqrs/rust/veloqrs/src/basemap/mod.rs',
      has: /Rejected \{ status: 429 \} => 429,\s*TileFetchError::Rejected \{ status: 503 \} => 503,/,
    },
  },
  {
    agree: 'the Android interceptor answers tiles through the bridge',
    a: {
      file: `${TILE_ANDROID}/VeloqTileWebViewClient.java`,
      has: 'new TileIntercept(TileBridge::answer)',
    },
    b: {
      file: `${TILE_ANDROID}/TileBridge.java`,
      has: 'public static byte[] answer(String source, int z, int x, int y, int[] status)',
    },
  },
  {
    agree: 'the Android geo bridge hands Rust the path and status array its JNI symbol takes',
    a: {
      file: `${TILE_ANDROID}/TileBridge.java`,
      has: 'private static native byte[] nativeGeo(String path, int[] status);',
    },
    b: {
      file: 'modules/veloqrs/rust/veloqrs/src/basemap/jni.rs',
      has: /fn Java_com_veloq_TileBridge_nativeGeo<'local>\(\s*mut env: JNIEnv<'local>,\s*_class: JClass<'local>,\s*path: JString<'local>,\s*status: JIntArray<'local>,\s*\)/,
    },
  },
  {
    agree: 'the Android interceptor answers geo requests through the bridge',
    a: {
      file: `${TILE_ANDROID}/VeloqTileWebViewClient.java`,
      has: 'new GeoIntercept(TileBridge::geo)',
    },
    b: {
      file: `${TILE_ANDROID}/TileBridge.java`,
      has: 'public static byte[] geo(String path, int[] status)',
    },
  },
  {
    agree: 'the Android interceptor routes the geo marker the page asks under',
    a: { file: `${TILE_ANDROID}/MapRequestPath.java`, has: 'GEO_PATH = "/veloq-geo/";' },
    b: { file: 'src/features/maps/lib/tileTransport.ts', has: '}veloq-geo/${kind}/' },
  },
  {
    agree: 'the iOS handler routes the geo marker the page asks under',
    a: { file: `${TILE_IOS}/VeloqTileSchemeHandler.m`, has: 'GeoPath = @"/veloq-geo/";' },
    b: { file: 'src/features/maps/lib/tileTransport.ts', has: '}veloq-geo/${kind}/' },
  },
  {
    agree: 'the iOS handler registers the scheme the page loads on',
    a: {
      file: `${TILE_IOS}/VeloqTileSchemeHandler.m`,
      has: `VeloqTileScheme = @"${VELOQ_TILE_SCHEME}";`,
    },
    b: { file: 'src/features/maps/lib/tileTransport.ts', has: `'${VELOQ_TILE_SCHEME}'` },
  },
  {
    agree: 'the iOS view manager is named what the map mounts ask for',
    a: {
      file: `${TILE_IOS}/VeloqWebViewManager.mm`,
      has: `RCT_EXPORT_MODULE(${VELOQ_WEBVIEW_COMPONENT_NAME})`,
    },
    b: { file: 'src/features/maps/lib/veloqWebView.ts', has: `'${VELOQ_WEBVIEW_COMPONENT_NAME}'` },
  },
  {
    agree: 'the Android view manager is named what the map mounts ask for',
    a: {
      file: `${TILE_ANDROID}/VeloqWebViewManager.java`,
      has: `NAME = "${VELOQ_WEBVIEW_COMPONENT_NAME}";`,
    },
    b: { file: 'src/features/maps/lib/veloqWebView.ts', has: `'${VELOQ_WEBVIEW_COMPONENT_NAME}'` },
  },
  {
    agree: 'the Android package registers that view manager',
    a: { file: `${TILE_ANDROID}/VeloqrsPackage.kt`, has: 'VeloqWebViewManager()' },
    b: { file: `${TILE_ANDROID}/VeloqWebViewManager.java`, has: 'class VeloqWebViewManager' },
  },

  // Native module functions the JavaScript bridge calls.
  {
    agree: 'the iOS accessibility module defines the Button Shapes read the button calls',
    a: {
      file: 'modules/veloq-accessibility/ios/VeloqAccessibilityModule.swift',
      has: 'Function("buttonShapes")',
    },
    b: { file: 'src/shared/ui/buttonShapes.ts', has: 'native?.buttonShapes()' },
  },
  {
    agree:
      'the Android accessibility module defines the same read, so it answers rather than throws',
    a: {
      file: 'modules/veloq-accessibility/android/src/main/java/com/veloq/accessibility/VeloqAccessibilityModule.kt',
      has: 'Function("buttonShapes")',
    },
    b: { file: 'src/shared/ui/buttonShapes.ts', has: 'native?.buttonShapes()' },
  },
  {
    agree: 'the iOS accessibility module sends the change event the button follows',
    a: {
      file: 'modules/veloq-accessibility/ios/VeloqAccessibilityModule.swift',
      has: 'sendEvent("onButtonShapesChange", ["enabled": enabled])',
    },
    b: { file: 'src/shared/ui/buttonShapes.ts', has: "addListener?.('onButtonShapesChange'" },
  },
  {
    agree: 'the Android push module has the name the wipe looks up',
    a: { file: `${TILE_ANDROID}/VeloqPushModule.kt`, has: 'Name("VeloqPush")' },
    b: {
      file: 'src/features/insights/lib/activityPushJobs.ts',
      has: "requireOptionalNativeModule<VeloqPushModule>('VeloqPush')",
    },
  },
  {
    agree: 'the Android push module defines the cancellation the wipe calls',
    a: {
      file: `${TILE_ANDROID}/VeloqPushModule.kt`,
      has: 'AsyncFunction("cancelQueuedActivityPushes")',
    },
    b: {
      file: 'src/features/insights/lib/activityPushJobs.ts',
      has: '?.cancelQueuedActivityPushes()',
    },
  },
  {
    agree: 'the Android wipe removes finished push records after cancellation',
    a: {
      file: `${TILE_ANDROID}/ActivityPushWorker.kt`,
      has: /cancelAllWorkByTag\(ActivityPushWorker::class\.java\.name\)\.result\.get\(\)[\s\S]*?pruneWork\(\)\.result\.get\(\)/,
    },
    b: {
      file: 'src/features/insights/lib/activityPushJobs.ts',
      has: 'await requireOptionalNativeModule<VeloqPushModule>',
    },
  },
  {
    agree: 'the library wipe waits for native push records to be removed',
    a: {
      file: 'src/features/insights/lib/activityPushJobs.ts',
      has: 'await requireOptionalNativeModule<VeloqPushModule>',
    },
    b: {
      file: 'src/features/insights/lib/lifecycleRegistration.ts',
      has: 'await cancelQueuedActivityPushes()',
    },
  },
  {
    agree: 'autolinking registers the Android push module class',
    a: {
      file: 'modules/veloqrs/expo-module.config.json',
      has: '"com.veloq.VeloqPushModule"',
    },
    b: {
      file: `${TILE_ANDROID}/VeloqPushModule.kt`,
      has: /^package com\.veloq\s[\s\S]*class VeloqPushModule\b/m,
    },
  },
  {
    agree: 'the widget module defines publishRecordShortcuts, which the bridge calls',
    a: {
      file: 'modules/veloq-widget/android/src/main/java/com/veloq/widget/VeloqWidgetModule.kt',
      has: 'Function("publishRecordShortcuts")',
    },
    b: { file: 'src/features/home/lib/widgetBridge.ts', has: 'publishRecordShortcuts?.(' },
  },
  {
    agree: 'the iOS widget module defines publishRecordShortcuts, which the bridge calls',
    a: {
      file: 'modules/veloq-widget/ios/VeloqWidgetModule.swift',
      has: 'Function("publishRecordShortcuts")',
    },
    b: { file: 'src/features/home/lib/widgetBridge.ts', has: 'publishRecordShortcuts?.(' },
  },
  {
    agree: 'autolinking registers the subscriber that opens a chosen quick action',
    a: {
      file: 'modules/veloq-widget/expo-module.config.json',
      has: '"VeloqQuickActionSubscriber"',
    },
    b: {
      file: 'modules/veloq-widget/ios/VeloqQuickActionSubscriber.swift',
      has: 'class VeloqQuickActionSubscriber: ExpoAppDelegateSubscriber',
    },
  },
  ...[
    'modules/veloq-widget/android/src/main/java/com/veloq/widget/VeloqWidgetModule.kt',
    'modules/veloq-widget/ios/RecordQuickActions.swift',
  ].map((file) => ({
    agree: `${path.basename(file)} reads the glyph the shortcut list carries`,
    a: { file, has: 'entry["glyph"]' },
    b: {
      file: 'src/features/home/lib/widgetSnapshot.ts',
      has: 'glyph: getActivityCategory(type).toLowerCase()',
    },
  })),
  ...SPORT_FAMILY_ORDER.filter((family) => family !== 'Other').flatMap((family) => {
    const key = family.toLowerCase();
    const engine = {
      file: 'modules/veloqrs/rust/veloqrs/src/sport.rs',
      has: `("${family}", FAMILY_${family.toUpperCase()})`,
    };
    return [
      {
        agree: `the Android launcher draws its own glyph for the ${key} family`,
        a: {
          file: 'modules/veloq-widget/android/src/main/java/com/veloq/widget/RecordShortcutIcons.kt',
          has: `"${key}" -> R.drawable.shortcut_glyph_`,
        },
        b: engine,
      },
      {
        agree: `the iOS quick actions draw their own symbol for the ${key} family`,
        a: { file: 'modules/veloq-widget/ios/RecordQuickActions.swift', has: `case "${key}":` },
        b: engine,
      },
    ];
  }),
  ...[
    'modules/veloq-widget/android/src/main/java/com/veloq/widget/VeloqWidgetModule.kt',
    'modules/veloq-widget/ios/VeloqWidgetModule.swift',
  ].map((file) => ({
    agree: `${path.basename(file)} defines clearSnapshot, which the wipe calls through the bridge`,
    a: { file, has: 'Function("clearSnapshot")' },
    b: { file: 'src/features/home/lib/widgetBridge.ts', has: 'VeloqWidget.clearSnapshot()' },
  })),
  ...['startIndoorService', 'stopIndoorService'].map((name) => ({
    agree: `the recording notification module defines ${name}, which the bridge calls`,
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationModule.kt',
      has: `Function("${name}")`,
    },
    b: {
      file: 'src/features/recording/lib/recordingNotification.ts',
      has: `VeloqRecordingNotification.${name}(`,
    },
  })),
  {
    agree: 'the indoor service is declared with the foreground type it starts with',
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/AndroidManifest.xml',
      has: /android:name="\.IndoorRecordingService"[\s\S]*?android:foregroundServiceType="connectedDevice"/,
    },
    b: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/IndoorRecordingService.kt',
      has: 'ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE',
    },
  },
  {
    agree: 'the app holds the permission the indoor service type needs to start',
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/AndroidManifest.xml',
      has: 'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE',
    },
    b: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/IndoorRecordingService.kt',
      has: 'ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE',
    },
  },
  {
    agree: 'the watch module declares the Garmin Connect package it checks is installed',
    a: {
      file: `${WATCH_ANDROID}/AndroidManifest.xml`,
      has: '<package android:name="com.garmin.android.apps.connectmobile" />',
    },
    b: { file: `${WATCH_KOTLIN}/WatchLink.kt`, has: '"com.garmin.android.apps.connectmobile"' },
  },
  {
    agree: "R8 keeps every class of the Garmin library the watch module's link uses",
    a: {
      file: 'modules/veloq-watch/android/proguard-rules.pro',
      has: '-keep class com.garmin.android.connectiq.** { *; }',
    },
    b: { file: `${WATCH_KOTLIN}/ConnectIQLibrary.kt`, has: 'import com.garmin.android.connectiq.' },
  },
  {
    agree: "the watch module hands its keep rule to the app's release build",
    a: {
      file: 'modules/veloq-watch/android/build.gradle',
      has: "consumerProguardFiles 'proguard-rules.pro'",
    },
    b: { file: 'modules/veloq-watch/android/proguard-rules.pro', has: '-keep class' },
  },
  {
    agree: 'the watch link service is declared with the foreground type it starts with',
    a: {
      file: `${WATCH_ANDROID}/AndroidManifest.xml`,
      has: /android:name="\.WatchLinkService"[\s\S]*?android:foregroundServiceType="connectedDevice"/,
    },
    b: {
      file: `${WATCH_KOTLIN}/WatchLinkService.kt`,
      has: 'ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE',
    },
  },
  {
    agree: 'the app holds the permission the watch link service type needs to start',
    a: {
      file: `${WATCH_ANDROID}/AndroidManifest.xml`,
      has: 'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE',
    },
    b: {
      file: `${WATCH_KOTLIN}/WatchLinkService.kt`,
      has: 'ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE',
    },
  },
  {
    agree: "the watch link service posts on the channel a workout's notification is posted over",
    a: {
      file: `${WATCH_KOTLIN}/WatchLinkService.kt`,
      has: 'const val RECORDING_CHANNEL_SUFFIX = "veloq-indoor-recording"',
    },
    b: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/IndoorRecordingService.kt',
      has: 'const val INDOOR_CHANNEL_SUFFIX = "veloq-indoor-recording"',
    },
  },
  {
    agree: 'the watch module is registered under the name the bridge asks for',
    a: {
      file: 'modules/veloq-watch/expo-module.config.json',
      has: '"com.veloq.watch.VeloqWatchModule"',
    },
    b: { file: `${WATCH_KOTLIN}/VeloqWatchModule.kt`, has: 'Name("VeloqWatch")' },
  },
  {
    agree: 'the bridge asks for the watch module by the name it is registered under',
    a: { file: `${WATCH_KOTLIN}/VeloqWatchModule.kt`, has: 'Name("VeloqWatch")' },
    b: {
      file: 'src/shared/native/modules.ts',
      has: "requireOptionalNativeModule<VeloqWatchModule>('VeloqWatch')",
    },
  },
  ...[
    ['Function("state")', 'module.state()'],
    ['Function("start")', 'module.start(appId, '],
    ['Function("stop")', 'module.stop()'],
    ['AsyncFunction("send")', 'module.send(message)'],
    ['"onMessage"', "addListener('onMessage', "],
    ['"onState"', "addListener('onState', "],
    ['Function("askRetry")', 'module.askRetry(delayMs)'],
    ['Function("cancelRetry")', 'module.cancelRetry()'],
    ['"onRetry"', "addListener('onRetry', "],
    ['Function("askBackgroundSync")', 'module.askBackgroundSync()'],
  ].map(([native, bridge]) => ({
    agree: `the watch module defines ${native}, which the bridge reaches as ${bridge}`,
    a: { file: `${WATCH_KOTLIN}/VeloqWatchModule.kt`, has: native },
    b: { file: 'src/shared/native/garminWatch.ts', has: bridge },
  })),
  {
    agree: 'the import bridge declares the JNI symbol Rust exports for the job read',
    a: {
      file: `${TILE_ANDROID}/ImportBridge.java`,
      has: 'private static native String nativeProgress();',
    },
    b: {
      file: `${RUST}/net/import/jni.rs`,
      has: 'pub extern "system" fn Java_com_veloq_ImportBridge_nativeProgress<',
    },
  },
  {
    agree: 'the watch sections bridge declares the JNI symbol Rust exports for an acknowledgement',
    a: {
      file: `${TILE_ANDROID}/WatchSectionsBridge.java`,
      has: 'private static native boolean nativeHeld(String dbPath, String message);',
    },
    b: {
      file: `${PUSH_RS}/jni.rs`,
      has: "fn Java_com_veloq_WatchSectionsBridge_nativeHeld<'local>(",
    },
  },
  ...[
    ['nativeOwed', 'private static native String nativeOwed(String dbPath);'],
    [
      'nativeBatch',
      'private static native String nativeBatch(String dbPath, String watchId, long sync, int place);',
    ],
  ].map(([name, java]) => ({
    agree: `the watch sections bridge declares ${name}, which Rust exports for the background sync`,
    a: { file: `${TILE_ANDROID}/WatchSectionsBridge.java`, has: java },
    b: {
      file: `${PUSH_RS}/jni.rs`,
      has: `pub extern "system" fn Java_com_veloq_WatchSectionsBridge_${name}<`,
    },
  })),
  {
    agree: 'the background sync opens the link for the same watch app the open sync holds it for',
    a: {
      file: `${WATCH_KOTLIN}/BackgroundWatchSync.kt`,
      has: 'internal const val SECTIONS_APP_ID = "54b9abf4-76e6-4fdd-a19b-07e58a49266d"',
    },
    b: {
      file: 'src/shared/native/garminLiftField.ts',
      has: "export const LIFT_FIELD_APP_ID = '54b9abf4-76e6-4fdd-a19b-07e58a49266d';",
    },
  },
  {
    agree: 'the import service is declared with the foreground type it starts with',
    a: {
      file: 'modules/veloqrs/android/src/main/AndroidManifest.xml',
      has: /android:name="com\.veloq\.ImportService"[\s\S]*?android:foregroundServiceType="dataSync"/,
    },
    b: {
      file: `${TILE_ANDROID}/ImportService.kt`,
      has: 'ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC',
    },
  },
  {
    agree: 'the app holds the permission the import service type needs to start',
    a: {
      file: 'modules/veloqrs/android/src/main/AndroidManifest.xml',
      has: 'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
    },
    b: {
      file: `${TILE_ANDROID}/ImportService.kt`,
      has: 'ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC',
    },
  },
  {
    agree: 'the import module JavaScript holds an import running through is registered',
    a: {
      file: 'modules/veloqrs/expo-module.config.json',
      has: '"com.veloq.VeloqImportModule"',
    },
    b: { file: `${TILE_ANDROID}/VeloqImportModule.kt`, has: 'Name("VeloqImport")' },
  },
  ...[
    ['keepRunning', 'keepRunning(importNoticeTexts(), preparing)'],
    ['releasePreparing', 'releasePreparing()'],
    ['stage', 'module.stage(sources, dir)'],
    ['stageProgress', 'stageProgress()'],
    ['cancelStage', 'cancelStage()'],
  ].flatMap(([name, call]) => [
    {
      agree: `the Android import module defines ${name}, which the import bridge calls`,
      a: { file: `${TILE_ANDROID}/VeloqImportModule.kt`, has: `Function("${name}")` },
      b: { file: 'src/shared/native/importService.ts', has: call },
    },
    {
      agree: `the iOS import module defines ${name}, which the import bridge calls`,
      a: { file: 'modules/veloq-widget/ios/VeloqImportModule.swift', has: `Function("${name}")` },
      b: { file: 'src/shared/native/importService.ts', has: call },
    },
  ]),
  ...[
    ['Android', `${TILE_ANDROID}/VeloqImportModule.kt`],
    ['iOS', 'modules/veloq-widget/ios/VeloqImportModule.swift'],
  ].map(([platform, file]) => ({
    agree: `the ${platform} copy rejects a cancel with the code the import bridge reads`,
    a: { file, has: '"ERR_IMPORT_STAGE_CANCELLED"' },
    b: { file: 'src/shared/native/importService.ts', has: "'ERR_IMPORT_STAGE_CANCELLED'" },
  })),
  ...['copying', 'scanning', 'scanCounts', 'scanSeen'].map((text) => ({
    agree: `the import service draws the ${text} text the import bridge hands it`,
    a: { file: `${TILE_ANDROID}/ImportService.kt`, has: `extra("${text}")` },
    b: { file: 'src/shared/native/importService.ts', has: `${text}: i18n.t(` },
  })),
  {
    agree: 'the import service reads the phases the engine writes into its job read',
    a: { file: `${TILE_ANDROID}/ImportService.kt`, has: 'phase == "done" || phase == "stopped"' },
    b: {
      file: `${RUST}/net/import/mod.rs`,
      has: /State::Done => "done",[\s\S]*?State::Stopped\(_\) => "stopped",/,
    },
  },
  {
    agree: 'the import service and task stay through the scanning phase the engine writes',
    a: { file: `${TILE_ANDROID}/ImportService.kt`, has: 'phase == "scanning"' },
    b: { file: `${RUST}/net/import/mod.rs`, has: 'State::Scanning => "scanning",' },
  },
  {
    agree: 'the iOS import task stays through the scanning phase the engine writes',
    a: { file: 'modules/veloq-widget/ios/VeloqImportTask.swift', has: 'phase == "scanning"' },
    b: { file: `${RUST}/net/import/mod.rs`, has: 'State::Scanning => "scanning",' },
  },
  {
    agree:
      'iOS keeps delivering sensor notifications to a suspended app, which samples an indoor ride from them',
    a: { file: 'app.json', has: '"bluetooth-central"' },
    b: { file: 'src/features/recording/lib/recordingSession.ts', has: 'sampleFromSensor()' },
  },
  ...['serviceRunning', 'clear', 'clearInterrupted', 'batteryOptimisationExempt'].map((name) => ({
    agree: `the recording notification module defines ${name}, which the bridge calls`,
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationModule.kt',
      has: `Function("${name}")`,
    },
    b: {
      file: 'src/features/recording/lib/recordingNotification.ts',
      has: `VeloqRecordingNotification.${name}()`,
    },
  })),
  {
    agree: 'the recording notification module defines nameChannel, which the bridge calls',
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationModule.kt',
      has: 'Function("nameChannel")',
    },
    b: {
      file: 'src/features/recording/lib/recordingNotification.ts',
      has: 'VeloqRecordingNotification?.nameChannel(',
    },
  },
  // The recording channel is named only because it is created first under the
  // id the location service posts on, and the service leaves an existing one.
  {
    agree: 'the recording channel takes the id expo-location gives its service channel',
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/RecordingChannel.kt',
      has: '"$packageName:$LOCATION_TASK_NAME"',
    },
    b: {
      file: 'node_modules/expo-location/android/src/main/java/expo/modules/location/services/LocationTaskService.kt',
      has: 'mChannelId = extras.getString("appId") + ":" + extras.getString("taskName")',
    },
  },
  {
    agree: 'the app scope key in the channel id is the package name',
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationModule.kt',
      has: 'RecordingChannel.spec(context.packageName,',
    },
    b: {
      file: 'node_modules/expo-constants/android/src/main/java/expo/modules/constants/ConstantsService.kt',
      has: /appScopeKey: String\?\s*get\(\) = context\.packageName/,
    },
  },
  {
    agree: 'the recording channel names the task the app registers',
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/RecordingChannel.kt',
      has: 'LOCATION_TASK_NAME = "veloq-background-location"',
    },
    b: {
      file: 'src/features/recording/lib/backgroundLocationTask.ts',
      has: "BACKGROUND_LOCATION_TASK = 'veloq-background-location'",
    },
  },
  {
    agree: 'expo-location keeps a service channel that already exists',
    a: {
      file: 'node_modules/expo-location/android/src/main/java/expo/modules/location/services/LocationTaskService.kt',
      has: /var channel = notificationManager\.getNotificationChannel\(id\)\s*if \(channel == null\)/,
    },
    b: {
      file: 'src/features/recording/lib/backgroundLocation.ts',
      has: /nameRecordingChannel\(\);\s*await Location\.startLocationUpdatesAsync/,
    },
  },
  {
    agree: 'the iOS backup folder module defines bookmarkFolder, which the bridge calls',
    a: {
      file: 'modules/veloq-device-storage/ios/VeloqBackupFolderModule.swift',
      has: 'Function("bookmarkFolder")',
    },
    b: { file: 'src/shared/native/backupFolder.ts', has: 'folderModule().bookmarkFolder(' },
  },
  // A coordinated copy or listing in a cloud folder waits for the download, so
  // it runs off the JavaScript thread and the bridge awaits it.
  ...['writeToBookmarkedFolder', 'listBookmarkedFolder', 'readFromBookmarkedFolder'].map(
    (name) => ({
      agree: `the iOS backup folder module runs ${name} off the JavaScript thread, and the bridge awaits it`,
      a: {
        file: 'modules/veloq-device-storage/ios/VeloqBackupFolderModule.swift',
        has: `AsyncFunction("${name}")`,
      },
      b: { file: 'src/shared/native/backupFolder.ts', has: `await folderModule().${name}(` },
    })
  ),
  {
    agree: 'the Android backup folder module defines releaseFolderGrant, which the bridge calls',
    a: {
      file: 'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/VeloqBackupFolderModule.kt',
      has: 'Function("releaseFolderGrant")',
    },
    b: { file: 'src/shared/native/backupFolder.ts', has: '?.releaseFolderGrant(' },
  },
  ...['writeSharedDocument', 'listSharedDocuments', 'readSharedDocument'].map((name) => ({
    agree: `the Android shared documents module defines ${name}, which the shared folder bridge calls`,
    a: {
      file: 'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/VeloqSharedDocumentsModule.kt',
      has: `AsyncFunction("${name}")`,
    },
    b: {
      file: 'src/shared/native/backupFolder.ts',
      has: `await sharedDocumentsModule().${name}(`,
    },
  })),
  {
    agree:
      'the Android shared documents module defines sharedDocumentsSupported, which the folder default reads',
    a: {
      file: 'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/VeloqSharedDocumentsModule.kt',
      has: 'Function("sharedDocumentsSupported")',
    },
    b: { file: 'src/shared/native/backupFolder.ts', has: '?.sharedDocumentsSupported()' },
  },
  {
    agree:
      'the Android storage stats module defines getAppStorageStats, which the storage total calls',
    a: {
      file: 'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/VeloqAppStorageStatsModule.kt',
      has: 'AsyncFunction("getAppStorageStats")',
    },
    b: { file: 'src/shared/native/appStorageStats.ts', has: 'mod.getAppStorageStats' },
  },
  {
    agree:
      'the Android Google Drive module defines authorizeGoogleDrive, which the Drive bridge calls',
    a: {
      file: 'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/VeloqGoogleDriveModule.kt',
      has: 'AsyncFunction("authorizeGoogleDrive")',
    },
    b: { file: 'src/shared/native/googleDrive.ts', has: 'mod.authorizeGoogleDrive(' },
  },
  {
    agree:
      'the Android Google Drive module defines clearGoogleDriveToken, which the Drive bridge calls',
    a: {
      file: 'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/VeloqGoogleDriveModule.kt',
      has: 'AsyncFunction("clearGoogleDriveToken")',
    },
    b: { file: 'src/shared/native/googleDrive.ts', has: '?.clearGoogleDriveToken(' },
  },
  ...['ERR_GOOGLE_SIGN_IN_NEEDED', 'ERR_GOOGLE_SIGN_IN_CANCELLED'].map((code) => ({
    agree: `a Google Drive refusal crosses as ${code}, the code the bridge reads`,
    a: {
      file: 'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/GoogleDriveAuthorization.kt',
      has: `"${code}"`,
    },
    b: { file: 'src/shared/native/googleDrive.ts', has: `'${code}'` },
  })),
  ...['platformKeyAvailable', 'readPlatformKey', 'writePlatformKey', 'deletePlatformKey'].flatMap(
    (name) => [
      {
        agree: `the Android platform key module defines ${name}, which the platform key bridge calls`,
        a: {
          file: 'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/VeloqPlatformKeyModule.kt',
          has: `AsyncFunction("${name}")`,
        },
        b: { file: 'src/shared/native/platformKey.ts', has: `mod.${name}(` },
      },
      {
        agree: `the iOS platform key module defines ${name}, which the platform key bridge calls`,
        a: {
          file: 'modules/veloq-device-storage/ios/VeloqPlatformKeyModule.swift',
          has: `AsyncFunction("${name}")`,
        },
        b: { file: 'src/shared/native/platformKey.ts', has: `mod.${name}(` },
      },
    ]
  ),
  {
    agree: 'an unreachable backup folder crosses with the code the bridge reads',
    a: {
      file: 'modules/veloq-device-storage/ios/VeloqBackupFolderModule.swift',
      has: 'code: "ERR_FOLDER_UNAVAILABLE"',
    },
    b: { file: 'src/shared/native/backupFolder.ts', has: "'ERR_FOLDER_UNAVAILABLE'" },
  },
  ...['channel', 'title', 'body'].map((key) => ({
    agree: `the interrupted-ride notice reads its ${key} from the payload the bridge writes`,
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationModule.kt',
      has: `interrupted?.optString("${key}")`,
    },
    b: {
      file: 'src/features/recording/lib/recordingNotification.ts',
      has: `'recording.interruptedNotice.${key}'`,
    },
  })),
  {
    agree: 'the Live Activity module hands ActivityKit the stale date the state carries',
    a: {
      file: 'modules/veloq-live-activity/ios/VeloqLiveActivityModule.swift',
      has: /staleDate: state\.staleDate[\s\S]*staleDate: state\.staleDate/,
      lacks: 'staleDate: nil',
    },
    b: {
      file: 'widget/ios/VeloqWidget/RecordingActivityAttributes.swift',
      has: 'var staleDate: Date?',
    },
  },
  {
    agree: 'the stale card shows the stopped line the controller translates',
    a: { file: 'widget/ios/VeloqWidget/RecordingLiveActivity.swift', has: 'stoppedLabel' },
    b: {
      file: 'src/features/recording/lib/liveActivity/controller.ts',
      has: "'recording.interruptedNotice.card'",
    },
  },
  {
    agree: 'autolinking finds the package that posts the interrupted-ride notice at process start',
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationPackage.kt',
      has: 'import expo.modules.core.interfaces.Package',
    },
    b: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationPackage.kt',
      has: 'class VeloqRecordingNotificationPackage : Package',
    },
  },
  {
    agree: 'the running-service check names the service expo-location starts',
    a: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/LiveRide.kt',
      has: 'expo.modules.location.services.LocationTaskService',
    },
    b: {
      file: 'node_modules/expo-location/android/src/main/java/expo/modules/location/services/LocationTaskService.kt',
      has: 'package expo.modules.location.services',
    },
  },

  // The privacy page describes the webhook check the worker makes. A security
  // claim the code does not make is the one an athlete reads before trusting it.
  {
    agree:
      'the privacy page claims the shared-secret webhook check the worker makes, and no signature',
    a: {
      file: 'oauth-proxy/src/webhook.ts',
      has: 'secretsMatch(payload.secret, env.WEBHOOK_SECRET)',
    },
    b: {
      file: 'site/static/privacy/index.html',
      has: '"security.item4": "Webhook requests verified against a shared secret"',
      lacks: /HMAC/i,
    },
  },
  {
    agree: 'every language on the privacy page names the shared secret the worker checks',
    a: {
      file: 'oauth-proxy/src/webhook.ts',
      has: 'secretsMatch(payload.secret, env.WEBHOOK_SECRET)',
    },
    b: {
      file: 'site/static/privacy/index.html',
      lacks: /"security\.item4":\s*"(?![^"]*\b(?:[Ss]ecret|secreto)\b)[^"]*"/,
    },
  },
  ...['shared secret', 'secreto compartido', 'secret partagé'].map((claim) => ({
    agree: `the privacy page's "${claim}" claim is the check the worker makes`,
    a: {
      file: 'oauth-proxy/src/webhook.ts',
      has: 'secretsMatch(payload.secret, env.WEBHOOK_SECRET)',
    },
    b: {
      file: 'site/static/privacy/index.html',
      has: new RegExp(`"security\\.item4":\\s*"[^"]*${claim}[^"]*"`),
    },
  })),

  // The privacy page states what the worker holds and for how long. A retention
  // figure the page does not name is data the athlete was not told about.
  ...[
    ['en', 'IP address[^"]*60 seconds', '5 minutes', '2 minutes'],
    ['es', 'dirección IP[^"]*60 segundos', '5 minutos', '2 minutos'],
    ['fr', 'adresse IP[^"]*60 secondes', '5 minutes', '2 minutes'],
  ].flatMap(([lang, ip, dedupe, code]) => {
    const page = (key: string, text: string) => ({
      file: 'site/static/privacy/index.html',
      has: new RegExp(`"${key}":\\s*"[^"]*${text}[^"]*"`),
    });
    const rate = { file: 'oauth-proxy/src/http.ts', has: 'RATE_LIMIT_WINDOW_SECONDS = 60;' };
    // The lifetime constant is 300 and the ledger claim is the one that uses it.
    const seen = {
      file: 'oauth-proxy/src/webhook.ts',
      has: /(?=[\s\S]*DEDUPE_TTL_SECONDS = 300;)[\s\S]*claim\(seen, DEDUPE_TTL_SECONDS\)/,
    };
    const exchange = {
      file: 'oauth-proxy/src/oauth.ts',
      has: 'EXCHANGE_CODE_TTL_SECONDS = 120;',
    };
    return [
      {
        agree: `the ${lang} privacy page names the IP rate counter and its window`,
        a: rate,
        b: page('thirdParty.cloudflare.item3', ip),
      },
      {
        agree: `the ${lang} privacy page names the webhook dedupe record and its lifetime`,
        a: seen,
        b: page('thirdParty.cloudflare.item4', dedupe),
      },
      {
        agree: `the ${lang} privacy page names the parked sign-in code and its lifetime`,
        a: exchange,
        b: page('authMethods.oauth.item6', code),
      },
    ];
  }),
  {
    agree: 'the privacy page does not claim the proxy holds nothing about the athlete',
    a: {
      file: 'oauth-proxy/src/link/room.ts',
      has: 'admitsAddress(limiter, clientAddress(request))',
    },
    b: {
      file: 'site/static/privacy/index.html',
      lacks:
        /"thirdParty\.cloudflare\.item\d":\s*"[^"]*(?:or p\w+ data|ni datos \w+|ni les données \w+)/,
    },
  },

  // The widgets, the App Shortcut and the record link.
  {
    agree: 'the Android widgets read the snapshot file its one writer names',
    a: { file: `${TILE_ANDROID}/WidgetSnapshotFile.kt`, has: 'NAME = "widget-snapshot.json"' },
    b: {
      file: 'widget/android/java/WidgetSnapshot.kt',
      has: 'WidgetSnapshotFile.file(context.filesDir)',
      lacks: '"widget-snapshot.json"',
    },
  },
  {
    agree: 'the app writes and clears the snapshot through the writer the push worker uses',
    a: { file: `${TILE_ANDROID}/WidgetSnapshotFile.kt`, has: 'fun clear(dir: File)' },
    b: {
      file: 'modules/veloq-widget/android/src/main/java/com/veloq/widget/VeloqWidgetModule.kt',
      has: /WidgetSnapshotFile\.write\(context, json\)[\s\S]*WidgetSnapshotFile\.clear\(context\)/,
      lacks: '"widget-snapshot.json"',
    },
  },
  {
    agree: 'the Android widgets fall back to the picker link the snapshot names',
    a: { file: 'widget/android/java/WidgetRenderer.kt', has: `"${RECORD_PICKER_URL}"` },
    b: { file: 'src/features/home/lib/widgetSnapshot.ts', has: `'${RECORD_PICKER_URL}'` },
  },
  {
    agree: 'the Quick Settings tile opens a live ride where the ride notification does',
    a: { file: 'widget/android/java/RecordTile.kt', has: 'LIVE_URL = "veloq://record"' },
    b: {
      file: 'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/RideLink.kt',
      has: 'RECORD_URL = "veloq://record"',
    },
  },
  {
    agree: 'the small Android widget binds the snapshot age into a view its layout declares',
    a: {
      file: 'widget/android/java/WidgetRenderer.kt',
      has: /fun square\(\)[\s\S]*?bindUpdatedAt\(\w+, v, R\.id\.small_updated, snap\)/,
    },
    b: { file: 'widget/android/res/layout/widget_small.xml', has: '@+id/small_updated' },
  },
  {
    agree: 'the small iOS widget shows the snapshot age under the sparkline',
    a: {
      // The small size is the square, drawn by the Summary card's `square`: the plot, then the age
      // line beneath it whenever the size rule has not moved the age onto the name's line.
      file: 'widget/ios/VeloqWidget/WidgetViews.swift',
      has: /case \.small: parts\.square\b[\s\S]*?var square: some View \{[\s\S]*?heroPlot\(height: g\.plot\)[\s\S]*?if !g\.ageUp \{[\s\S]*?SnapshotAgeLine\(snapshot: snapshot[\s\S]*?\/\/\/ The wide row/,
    },
    b: { file: 'widget/ios/VeloqWidget/WidgetViews.swift', has: 'struct SnapshotAgeLine' },
  },
  {
    agree:
      'the iOS Summary widget draws no latest activity or impact, which belong to the Last activity widget',
    a: {
      file: 'widget/ios/VeloqWidget/WidgetViews.swift',
      has: 'struct SummaryWidgetView',
      lacks: /\.latest\b|\.impact\b|LatestBlock|ImpactView/,
    },
    b: { file: 'widget/ios/VeloqWidget/WidgetLatestActivity.swift', has: 'snapshot?.latest' },
  },
  {
    agree: 'a tap on the iOS Summary widget goes to the Fitness tab route',
    a: { file: 'widget/ios/VeloqWidget/SummaryWidgetModel.swift', has: '"veloq://fitness"' },
    b: { file: 'src/app/(tabs)/fitness/index.tsx' },
  },
  {
    agree: 'the iOS Summary widget decodes the metric list the engine writes for a placement',
    a: {
      file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
      has: 'let summaryMetrics: [WidgetSummaryEntry]?',
    },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub summary_metrics: Vec<SummaryEntry>' },
  },
  {
    agree: 'the iOS Summary widget decodes the six weeks of form the engine writes for Large',
    a: {
      file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
      has: 'let formHistory: WidgetFormHistory?',
    },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub form_history: Option<FormHistory>' },
  },
  {
    agree: 'the iOS Insights widget decodes the insight rows the engine writes',
    a: {
      file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
      has: 'let insights: [WidgetInsight]?',
    },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub insights: Vec<SnapshotInsight>' },
  },
  {
    agree: 'the Android Insights widget reads the insight rows the engine writes',
    a: { file: 'widget/android/java/WidgetSnapshot.kt', has: 'root.optJSONArray("insights")' },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub insights: Vec<SnapshotInsight>' },
  },
  {
    agree:
      'the iOS Last activity widget decodes the headline the engine writes for the latest activity',
    a: {
      file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
      has: 'let headline: WidgetHeadline?',
    },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub headline: Option<Headline>' },
  },
  {
    agree:
      'the Android Last activity widget reads the headline the engine writes for the latest activity',
    a: { file: 'widget/android/java/WidgetSnapshot.kt', has: 'latest.optJSONObject("headline")' },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub headline: Option<Headline>' },
  },
  {
    agree: 'the iOS Last activity widget decodes the load and section lines the engine words',
    a: {
      file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
      has: /let loadText: String\?[\s\S]*let sectionPrsText: String\?/,
    },
    b: {
      file: `${RUST}/widget_snapshot/types.rs`,
      has: /pub load_text: Option<String>,[\s\S]*pub section_prs_text: Option<String>/,
    },
  },
  ...['"key"', '"title"', '"body"', '"libraryId"'].map((field) => ({
    agree: `the iOS background Garmin check and the engine's check answer share the ${field} field`,
    a: { file: 'modules/veloq-widget/ios/VeloqGarminCheck.swift', has: field },
    b: { file: `${PUSH_RS}/garmin_check.rs`, has: field },
  })),
  ...[
    'veloq_widget_refresh(',
    'veloq_push_string_free(',
    'veloq_garmin_check(',
    'veloq_garmin_confirm_posted(',
    'veloq_engine_open(',
    'veloq_push_hold_garmin_key(',
  ].map((name) => ({
    agree: `the background refresh's ${name.slice(0, -1)} is a symbol Rust exports`,
    a: { file: 'modules/veloq-widget/ios/VeloqWidgetRefreshEngine.h', has: name },
    b: {
      file: `${PUSH_RS}/c.rs`,
      has: new RegExp(`pub (unsafe )?extern "C" fn ${name.slice(0, -1)}\\(`),
    },
  })),
  ...[
    'modules/veloq-widget/ios/VeloqWidgetRefreshEngine.h',
    'modules/veloq-app-group/ios/VeloqEngineSuspension.h',
  ].flatMap((header) =>
    [
      'veloq_engine_entered_background(',
      'veloq_engine_prepare_for_suspension(',
      'veloq_engine_resume_after_suspension(',
    ].map((name) => ({
      agree: `${path.basename(header)} declares ${name.slice(0, -1)}, a symbol Rust exports`,
      a: { file: header, has: name },
      b: {
        file: `${RUST}/persistence/suspension.rs`,
        has: new RegExp(`pub extern "C" fn ${name.slice(0, -1)}\\(`),
      },
    }))
  ),
  ...[
    'veloq_engine_resume_for_wake',
    'veloq_engine_release_wake',
    'veloq_engine_stop_unless_held',
  ].map((name) => ({
    agree: `VeloqEngineSuspension.h declares ${name}, a symbol Rust exports`,
    a: {
      file: 'modules/veloq-app-group/ios/VeloqEngineSuspension.h',
      has: `${name}(`,
    },
    b: {
      file: `${RUST}/persistence/suspension.rs`,
      has: new RegExp(`pub extern "C" fn ${name}\\(`),
    },
  })),
  {
    agree: 'the pod registers the subscriber that reports the background to the engine',
    a: {
      file: 'modules/veloq-app-group/expo-module.config.json',
      has: '"appDelegateSubscribers": ["VeloqEngineSuspensionSubscriber"]',
    },
    b: {
      file: 'modules/veloq-app-group/ios/VeloqEngineSuspensionSubscriber.swift',
      has: 'public final class VeloqEngineSuspensionSubscriber: ExpoAppDelegateSubscriber',
    },
  },
  ...['beginBackgroundTask', 'endBackgroundTask', 'resumeEngineForWake'].map((name) => ({
    agree: `the App Group module defines the ${name} the app calls`,
    a: { file: 'src/shared/native/appGroup.ts', has: `mod?.${name}` },
    b: {
      file: 'modules/veloq-app-group/ios/VeloqAppGroupModule.swift',
      has: `Function("${name}")`,
    },
  })),
  {
    agree: 'the App Group module sends the task expiry the app listens for',
    a: { file: 'src/shared/native/appGroup.ts', has: "addListener('onBackgroundTaskExpired'" },
    b: {
      file: 'modules/veloq-app-group/ios/VeloqAppGroupModule.swift',
      has: 'sendEvent("onBackgroundTaskExpired", ["id": id])',
    },
  },
  {
    agree: 'the App Group module defines the prepareEngineForSuspension the app calls',
    a: { file: 'src/shared/native/appGroup.ts', has: 'mod?.prepareEngineForSuspension' },
    b: {
      file: 'modules/veloq-app-group/ios/VeloqAppGroupModule.swift',
      has: 'AsyncFunction("prepareEngineForSuspension")',
    },
  },
  {
    agree: 'the App Group module defines the releaseEngineWake the app calls',
    a: { file: 'src/shared/native/appGroup.ts', has: 'mod?.releaseEngineWake' },
    b: {
      file: 'modules/veloq-app-group/ios/VeloqAppGroupModule.swift',
      has: 'AsyncFunction("releaseEngineWake")',
    },
  },
  ...[
    'modules/veloq-debug-crash/ios/VeloqDebugCrashModule.swift',
    'modules/veloq-debug-crash/android/src/main/java/com/veloq/debugcrash/VeloqDebugCrashModule.kt',
  ].flatMap((file) => [
    {
      agree: `the forced render crash reads the module ${file} registers`,
      a: { file: 'src/shared/debug/forcedRenderCrash.tsx', has: "'VeloqDebugCrash'" },
      b: { file, has: 'Name("VeloqDebugCrash")' },
    },
    {
      agree: `the forced render crash calls the takeRequest ${file} defines`,
      a: { file: 'src/shared/debug/forcedRenderCrash.tsx', has: '?.takeRequest()' },
      b: { file, has: 'Function("takeRequest")' },
    },
  ]),
  ...[
    'modules/veloq-discovery/ios/VeloqDiscoveryModule.swift',
    'modules/veloq-discovery/android/src/main/java/com/veloq/discovery/VeloqDiscoveryModule.kt',
  ].flatMap((file) => [
    {
      agree: `the service announcer reads the module ${file} registers`,
      a: { file: 'src/shared/native/serviceAnnouncer.ts', has: "('VeloqDiscovery')" },
      b: { file, has: 'Name("VeloqDiscovery")' },
    },
    {
      agree: `the service announcer calls the advertise ${file} defines`,
      a: { file: 'src/shared/native/serviceAnnouncer.ts', has: 'native?.advertise(' },
      b: { file, has: 'Function("advertise")' },
    },
    {
      agree: `the service announcer calls the stop ${file} defines`,
      a: { file: 'src/shared/native/serviceAnnouncer.ts', has: '?.stop()' },
      b: { file, has: 'Function("stop")' },
    },
    {
      agree: `the service announcer calls the syncNames ${file} defines`,
      a: { file: 'src/shared/native/serviceAnnouncer.ts', has: '?.syncNames(names)' },
      b: { file, has: 'Function("syncNames")' },
    },
    {
      agree: `the service announcer calls the registrationFailed ${file} defines`,
      a: { file: 'src/shared/native/serviceAnnouncer.ts', has: '?.registrationFailed?.()' },
      b: { file, has: 'Function("registrationFailed")' },
    },
    {
      agree: `the service announcer calls the holdMulticast ${file} defines`,
      a: { file: 'src/shared/native/serviceAnnouncer.ts', has: '?.holdMulticast(hold)' },
      b: { file, has: 'Function("holdMulticast")' },
    },
  ]),
  {
    agree: 'the service type the engine announces is one the Info.plist lets Bonjour announce',
    a: {
      file: 'modules/veloqrs/rust/veloq-link/src/discovery.rs',
      has: 'pub const SERVICE_TYPE: &str = "_veloq._udp";',
    },
    b: { file: 'app.json', has: /"NSBonjourServices": \[\s*"_veloq\._udp"/ },
  },
  {
    agree: 'the task identifier the refresh submits is one the Info.plist permits',
    a: { file: 'app.json', has: '"$(PRODUCT_BUNDLE_IDENTIFIER).widget-refresh"' },
    b: { file: 'modules/veloq-widget/ios/VeloqWidgetRefresh.swift', has: '".widget-refresh"' },
  },
  {
    agree: 'the task identifier the import submits is one the Info.plist permits',
    a: { file: 'app.json', has: '"$(PRODUCT_BUNDLE_IDENTIFIER).import"' },
    b: { file: 'modules/veloq-widget/ios/VeloqImportTask.swift', has: '".import"' },
  },
  {
    agree: 'the import task reads the job through the C entry the engine exports',
    a: {
      file: 'modules/veloq-widget/ios/VeloqImportTask.swift',
      has: 'veloq_import_progress()',
    },
    b: { file: `${RUST}/net/import/c.rs`, has: 'pub extern "C" fn veloq_import_progress(' },
  },
  {
    agree: 'the widget pod registers the iOS import module JavaScript holds an import through',
    a: {
      file: 'modules/veloq-widget/expo-module.config.json',
      has: /"modules": \[[^\]]*"VeloqImportModule"/,
    },
    b: {
      file: 'modules/veloq-widget/ios/VeloqImportModule.swift',
      has: 'Name("VeloqImport")',
    },
  },
  {
    agree: 'the pod registers the subscriber that registers the task before launch finishes',
    a: {
      file: 'modules/veloq-widget/expo-module.config.json',
      has: /"appDelegateSubscribers": \[[^\]]*"VeloqWidgetRefreshSubscriber"/,
    },
    b: {
      file: 'modules/veloq-widget/ios/VeloqWidgetRefresh.swift',
      has: 'public final class VeloqWidgetRefreshSubscriber: ExpoAppDelegateSubscriber',
    },
  },
  {
    agree: 'the widget decodes the sync time Rust marks a refreshed snapshot with',
    a: { file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift', has: 'let dataAsOf: Double?' },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub data_as_of: Option<i64>' },
  },
  {
    agree: 'the widget decodes the words Rust marks a refreshed snapshot with',
    a: {
      file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
      has: 'let dataAsOfLabel: String?',
    },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub data_as_of_label: Option<String>' },
  },
  {
    agree: 'the widget decodes the label Rust marks a sample library snapshot with',
    a: {
      file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
      has: 'let demoLabel: String?',
    },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub demo_label: Option<String>' },
  },
  {
    agree: 'the Android widget reads the label Rust marks a sample library snapshot with',
    a: { file: 'widget/android/java/WidgetSnapshot.kt', has: 'optText(display, "demoLabel")' },
    b: { file: `${RUST}/widget_snapshot/types.rs`, has: 'pub demo_label: Option<String>' },
  },
  {
    agree: 'the Summary renderer attaches the record link to the button its layouts declare once',
    a: {
      file: 'widget/android/java/WidgetRenderer.kt',
      has: 'setOnClickPendingIntent(R.id.sum_record,',
      lacks:
        /setOnClickPendingIntent\(R\.id\.sum_record,[\s\S]*setOnClickPendingIntent\(R\.id\.sum_record,/,
    },
    b: {
      file: 'widget/android/res/layout/widget_large.xml',
      has: 'android:id="@+id/sum_record"',
    },
  },
  ...['medium', 'medium_flat', 'large', 'large_column'].map((size) => ({
    agree: `the Summary renderer shows the record button the ${size} layout declares`,
    a: {
      file: 'widget/android/java/WidgetRenderer.kt',
      has: 'setViewVisibility(R.id.sum_record, View.VISIBLE)',
    },
    b: {
      file: `widget/android/res/layout/widget_${size}.xml`,
      has: 'android:id="@+id/sum_record"',
    },
  })),
  ...[0, 1, 2, 3, 4, 5].map((i) => ({
    agree: `the Summary renderer binds list row ${i} that the wide layout declares`,
    a: {
      file: 'widget/android/java/WidgetRenderer.kt',
      has: `R.id.sum_row${i}_value`,
    },
    b: {
      file: 'widget/android/res/layout/widget_medium.xml',
      has: `android:id="@+id/sum_row${i}_value"`,
    },
  })),
  ...['small', 'small_low', 'medium', 'medium_flat', 'large', 'large_column', 'short'].map(
    (size) => ({
      agree: `the Summary renderer opens Fitness from the root the ${size} layout declares, which has no activity or impact view`,
      a: { file: 'widget/android/java/WidgetRenderer.kt', has: 'android.R.id.background' },
      b: {
        file: `widget/android/res/layout/widget_${size}.xml`,
        has: 'android:id="@android:id/background"',
        // The latest activity and its impact belong to the Last activity widget.
        lacks: /@\+id\/\w*(?:activity|impact)\w*/,
      },
    })
  ),
  {
    agree: 'a tap on the Summary widget goes to the Fitness tab route',
    a: { file: 'widget/android/java/WidgetRenderer.kt', has: 'FITNESS_URL = "veloq://fitness"' },
    b: { file: 'src/app/(tabs)/fitness/index.tsx' },
  },
  {
    agree: 'the iOS record surfaces fall back to the picker link the snapshot names',
    a: { file: 'widget/ios/shared/RecordDeepLink.swift', has: `"${RECORD_PICKER_URL}"` },
    b: { file: 'src/features/home/lib/widgetSnapshot.ts', has: `'${RECORD_PICKER_URL}'` },
  },
  {
    agree: 'the picker link opens a screen',
    a: { file: 'src/features/home/lib/widgetSnapshot.ts', has: `'${RECORD_PICKER_URL}'` },
    b: { file: 'src/features/recording/components/RecordScreen.tsx' },
  },
  // OpenURLIntent opens universal links only, and the record links are on the
  // app's own scheme: an intent that returned one brought Veloq forward and
  // dropped the link, so the Control and Siri landed on the Feed.
  ...[
    'widget/ios/shared/VeloqAppShortcuts.swift',
    'widget/ios/shared/StartRecordingIntent.swift',
    'widget/ios/VeloqWidget/RecordControl.swift',
  ].map((file) => ({
    agree: `${path.basename(file)} hands the record link to the app rather than to OpenURLIntent`,
    a: { file, lacks: 'OpenURLIntent(' },
    b: { file: 'widget/ios/shared/RecordDeepLink.swift' },
  })),
  {
    agree: 'the app opens the record link itself, so it lands where a widget tap does',
    a: {
      file: 'widget/ios/shared/VeloqAppShortcuts.swift',
      has: /enum RecordLinkOpener[\s\S]*await UIApplication\.shared\.open\(url\)/,
    },
    b: {
      file: 'widget/ios/shared/StartRecordingIntent.swift',
      has: 'RecordLinkOpener.open(',
    },
  },
  {
    agree:
      'the snapshot writer asks the app target to relearn the Siri sport values by the class name the app declares',
    a: {
      file: 'modules/veloq-widget/ios/VeloqWidgetModule.swift',
      has: '"VeloqAppShortcutRefresher"',
    },
    b: {
      file: 'widget/ios/shared/VeloqAppShortcuts.swift',
      has: '@objc(VeloqAppShortcutRefresher)',
    },
  },
  ...[
    'widget/ios/shared/RecordSportEntity.swift',
    'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
    'modules/veloq-widget/ios/WidgetSnapshotFile.swift',
  ].map((file) => ({
    agree: `${path.basename(file)} reads the App Group the plugin entitles`,
    a: { file, has: `"${APP_GROUP}"` },
    b: { file: 'src/plugins/with-app-groups.js', has: quoted(APP_GROUP) },
  })),
  {
    agree: 'the widget reads the snapshot file the app module writes',
    a: { file: 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift', has: '"widget-snapshot.json"' },
    b: { file: 'modules/veloq-widget/ios/WidgetSnapshotFile.swift', has: '"widget-snapshot.json"' },
  },

  // The engine observer. The binding lowers an optional through its byte
  // cursor, which never consults the handle map a JavaScript implementation
  // lives in, so an optional observer threw on every launch and every screen
  // ran deaf. `observerLoweredByHandle.test.ts` holds the runtime half.
  {
    agree: 'the committed bindings take the bare observer Rust takes, never an optional',
    a: {
      file: GENERATED,
      has: /setObserver\(observer: EngineObserver\): void/,
      lacks: 'FfiConverterOptionalTypeEngineObserver',
    },
    b: {
      file: `${RUST}/objects/engine.rs`,
      has: 'fn set_observer(&self, observer: Arc<dyn crate::observer::EngineObserver>)',
    },
  },
];

function holds(side: Side): void {
  const full = path.join(ROOT, side.file);
  expect(fs.existsSync(full)).toBe(true);
  const text = readAbs(full);
  if (side.has !== undefined) {
    if (typeof side.has === 'string') expect(text).toContain(side.has);
    else expect(text).toMatch(side.has);
  }
  if (side.lacks !== undefined) {
    if (typeof side.lacks === 'string') expect(text).not.toContain(side.lacks);
    else expect(text).not.toMatch(side.lacks);
  }
}

it('the linked browser holds no Android foreground service and no Wi-Fi lock, so it is served only while Veloq is on screen', () => {
  expect(read('app.json')).not.toContain('"CHANGE_WIFI_STATE"');
  expect(fs.existsSync(path.join(ROOT, 'modules/veloq-remote-link'))).toBe(false);
});

describe('names written on two sides agree', () => {
  it.each(CONTRACTS.map((c) => [c.agree, c] as const))('%s', (_agree, c) => {
    holds(c.a);
    holds(c.b);
  });
});

/** Property names a Swift struct declares directly, not those of a type nested in it. */
function swiftProperties(swift: string, structName: string): string[] {
  const header = new RegExp(`^([ ]*)(?:public )?struct ${structName}\\b`, 'm');
  const match = header.exec(swift);
  if (!match) throw new Error(`no struct ${structName}`);
  const indent = ' '.repeat(match[1].length + 2);
  const own = new RegExp(`^${indent}(?:public )?let (\\w+):`, 'gm');
  const after = swift.slice(match.index + match[0].length);
  const body = after.slice(0, after.search(new RegExp(`^${match[1]}\\}`, 'm')));
  return [...body.matchAll(own)].map((m) => m[1]);
}

/** The `case "<ext>":` labels that fall through to one `return "<mime>";`. */
function javaTypeTable(java: string): string[] {
  const typed: string[] = [];
  let pending: string[] = [];
  for (const line of java.split('\n')) {
    const label = line.match(/case\s+"([a-z0-9]+)":/);
    if (label) {
      pending.push(label[1]);
      continue;
    }
    if (pending.length && /return\s+"[a-z-]+\/[a-z0-9.+-]+";/.test(line)) {
      typed.push(...pending);
      pending = [];
    }
  }
  return typed;
}

/** The extension of every tile template the map sources carry. */
function tileExtensions(): string[] {
  const templates = [
    ...Object.values(SATELLITE_SOURCES),
    ...Object.values(LIBERTY_SOURCES),
  ].flatMap((source) => ((source as { tiles?: string[] }).tiles ?? []) as string[]);
  return templates.map(tileExtension).filter((e) => e !== 'bin');
}

const WIDGET_RS = `${RUST}/widget_snapshot.rs`;

/** The composer and the modules it is split into, leaving out its tests. */
function widgetComposerSource(): string {
  const dir = `${RUST}/widget_snapshot`;
  const parts = fs
    .readdirSync(path.join(ROOT, dir))
    .filter((name) => name.endsWith('.rs'))
    .sort()
    .map((name) => read(`${dir}/${name}`));
  return [read(WIDGET_RS), ...parts].join('\n');
}

/** Every key the engine's composer translates, the five form zones spelt out. */
function widgetKeysTranslated(): string[] {
  const rust = widgetComposerSource();
  const keys = [...rust.matchAll(/(?:translate|phrase|fill)\(\s*ctx,\s*"([\w.]+)"/g)].map(
    (m) => m[1]
  );
  const zones = [...rust.matchAll(/^\s*"(highRisk|optimal|greyZone|fresh|transition)"/gm)];
  // A counted phrase is looked up in every plural form any locale gives the count.
  const counted = [...rust.matchAll(/counted\(\s*ctx,\s*"([\w.]+)"/g)].flatMap((m) =>
    ['one', 'few', 'many', 'other'].map((form) => `${m[1]}_${form}`)
  );
  // The composer names a muscle under its slug camel-cased, `lower-back` as `lowerBack`.
  const muscles = muscleSlugsInRust().map(
    (slug) => `strength.muscles.${slug.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}`
  );
  return [...keys, ...zones.map((m) => `formZones.${m[1]}`), ...counted, ...muscles];
}

const liveState = buildContentState({
  status: 'recording',
  now: 1_700_000_600_000,
  movingMs: 600_000,
  distanceLabel: '12.4 km',
  speedLabel: '28.1 km/h',
  gps: Array.from({ length: 8 }, (_, i) => ({
    latitude: -33.86 + i * 0.001,
    longitude: 151.2 + i * 0.001,
    altitude: null,
    accuracy: null,
    speed: null,
    heading: null,
    timestamp: 0,
  })),
});

const LIVE_ACTIVITY = 'widget/ios/VeloqWidget/RecordingActivityAttributes.swift';

/** The generated `export enum Name { A = 1, B = 2 }`, as `A=1` entries. */
function generatedEnum(name: string): string[] {
  const block = read(GENERATED).match(new RegExp(`export enum ${name} \\{([\\s\\S]*?)\\n\\}`));
  if (!block) throw new Error(`the generated binding declares no enum ${name}`);
  return block[1].split('\n').flatMap((line) => {
    const member = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s*=\s*(\d+))?,?$/);
    return member ? [`${member[1]}=${member[2] ?? 'unset'}`] : [];
  });
}

/** The members of a generated string enum, such as an enum's tags, as `A=A`. */
function generatedStringEnum(name: string): string[] {
  const block = read(GENERATED).match(new RegExp(`export enum ${name} \\{([\\s\\S]*?)\\n\\}`));
  if (!block) throw new Error(`the generated binding declares no enum ${name}`);
  return [...block[1].matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"([^"]*)",?$/gm)].map(
    (m) => `${m[1]}=${m[2]}`
  );
}

/**
 * Every enum the generated binding declares, as `Name.A=1` or `Name.A=A`, with an undeclared
 * discriminant one past the member before it, as TypeScript numbers it.
 */
function generatedEnumValues(): Map<string, string[]> {
  const enums = new Map<string, string[]>();
  for (const block of read(GENERATED).matchAll(/^export enum (\w+) \{([\s\S]*?)\n\}/gm)) {
    let next = 0;
    const members = block[2].split('\n').flatMap((line) => {
      const member = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s*=\s*(\d+|"[^"]*"))?,?$/);
      if (!member) return [];
      if (member[2]?.startsWith('"')) return [`${block[1]}.${member[1]}=${member[2].slice(1, -1)}`];
      const value = member[2] === undefined ? next : Number(member[2]);
      next = value + 1;
      return [`${block[1]}.${member[1]}=${value}`];
    });
    enums.set(block[1], members);
  }
  return enums;
}

/** The enums among a stub's exports, as `Name.A=1` or `Name.A=A`, without the reverse mapping. */
function stubEnumValues(exports: Record<string, unknown>, generated: Set<string>): string[] {
  return Object.entries(exports)
    .filter(([name, value]) => generated.has(name) && typeof value === 'object' && value !== null)
    .flatMap(([name, value]) =>
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !/^\d+$/.test(key))
        .map(([key, member]) => `${name}.${key}=${String(member)}`)
    );
}

/** A stub's exports as `name`, and each member read off one as `name.member`. */
function stubReads(exports: Record<string, unknown>): string[] {
  return Object.entries(exports).flatMap(([name, value]) => [
    name,
    ...(typeof value === 'object' && value !== null
      ? Object.keys(value).map((member) => `${name}.${member}`)
      : []),
  ]);
}

/**
 * What the app reads off the binding, less the engine client's members: the stub engine is held
 * to `EngineClient` by its own contracts, and a suite that reaches a key maker hands in its own.
 */
const appReads = () => [...appBindingReads()].filter((read) => !read.startsWith('engine.'));

/** The members of a TypeScript numeric enum as `A=1`, without the reverse mapping. */
function enumMembers(value: Record<string, unknown>): string[] {
  return Object.entries(value)
    .filter(([, member]) => typeof member === 'number')
    .map(([key, member]) => `${key}=${member}`);
}

/** The phases the engine sets, read from the Rust that sets them. */
function announcedPhases(): string[] {
  const found = new Set<string>();
  for (const file of ['sections/preview.rs', 'sections/detection.rs']) {
    for (const m of read(`${RUST}/persistence/${file}`).matchAll(
      /(?:set_phase|announce_phase)\([^)]*?"(\w+)"/g
    )) {
      found.add(m[1]);
    }
  }
  const detection = read(`${RUST}/persistence/sections/detection.rs`);
  const cancelled = detection.match(/const PHASE_CANCELLED: &str = "(\w+)"/);
  if (cancelled && detection.includes('set_phase(PHASE_CANCELLED')) found.add(cancelled[1]);
  const cutover = read(`${RUST}/persistence/cutover.rs`);
  const cutoverConstants = new Map(
    [...cutover.matchAll(/pub const (PHASE_\w+): &str = "(\w+)"/g)].map((match) => [
      match[1],
      match[2],
    ])
  );
  for (const match of cutover.matchAll(/clock\.enter\((PHASE_\w+)\)/g)) {
    const phase = cutoverConstants.get(match[1]);
    if (phase) found.add(phase);
  }
  // Refusals, not positions in a run. The screen drops progress on them.
  for (const refusal of ['aborted', 'suspended', 'cutover_owed']) found.delete(refusal);
  return [...found];
}

it.each(SUPPORTED_LOCALES)('names every engine phase in %s', (locale) => {
  const bundle = resolvedLocale(locale);
  for (const phase of announcedPhases()) {
    const key = PHASE_DISPLAY_KEYS[phase as keyof typeof PHASE_DISPLAY_KEYS];
    expect(key).toBeDefined();
    if (key)
      expect(bundle.phaseNames[key.split('.')[1] as keyof typeof bundle.phaseNames]).toEqual(
        expect.any(String)
      );
  }
});

const INSIGHTS_RS = `${RUST}/persistence/insights`;

/** The string a `module::NAME` entry of the engine's insight key list names. */
function insightConstant(module: string, name: string): string {
  const found = new RegExp(`pub const ${name}: &str = "([^"]+)";`).exec(
    read(`${INSIGHTS_RS}/${module}.rs`)
  );
  if (!found?.[1]) throw new Error(`${module}::${name} is not a string constant`);
  return found[1];
}

/** Every key the engine says an insight candidate can carry, read from its own list. */
function insightMessageKeys(): string[] {
  const list = /pub const MESSAGE_KEYS: &\[&str\] = &\[([^\]]*)\];/.exec(
    read(`${INSIGHTS_RS}/mod.rs`)
  )?.[1];
  if (list == null) return [];
  return list
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const literal = /^"([^"]+)"$/.exec(entry);
      if (literal?.[1]) return literal[1];
      const at = /^(\w+)::(\w+)$/.exec(entry);
      if (!at?.[1] || !at[2]) throw new Error(`cannot read the entry ${entry}`);
      return insightConstant(at[1], at[2]);
    });
}

/**
 * Every slug a set can credit: the engine's `MUSCLES` list, plus the slugs `category_muscles`
 * writes, so a slug missing from the list still reaches the name check.
 */
function muscleSlugsInRust(): string[] {
  const source = read(`${RUST}/strength/muscles.rs`);
  const slugs = (from: string, end: string): string[] => {
    const start = source.indexOf(from);
    if (start === -1) return [];
    const body = source.slice(start, source.indexOf(end, start));
    return [...body.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
  };
  return [...slugs('pub const MUSCLES', '];'), ...slugs('fn category_muscles', '\n}')];
}

const bindingExports = valueExports(path.join(BINDING, 'index.ts'));
const engine = engineSurface();
const preview = previewSurface();

/** The stub's engine members EngineClient declares, whose defaults are then held to it. */
const declaredStubMembers = () =>
  Object.keys(stub.engine).filter((name) => engine.members.has(name));
const previewStub = () => stub.createPreviewClientStub() as Record<string, unknown>;

type SetContract = {
  agree: string;
  /** `equal`: the two lists match. `within`: every name in `a` is in `b`. */
  mode: 'equal' | 'within';
  /** The fewest names `a` can hold before the read is a broken extractor. */
  atLeast?: number;
  a: () => string[];
  b: () => string[];
};

// The pairs that read only source text are held by `scripts/check-name-lists.mjs`. These need a
// TypeScript value or a Jest stub, which that script does not load.
const SETS: SetContract[] = [
  {
    agree: 'the Android tile interceptor types every extension a map source asks for',
    mode: 'within',
    // The vector basemap comes through TileJSON rather than a template, as pbf.
    a: () => [...tileExtensions(), 'pbf'],
    b: () => javaTypeTable(read(`${TILE_ANDROID}/TileIntercept.java`)),
  },
  {
    agree:
      'the Live Activity states TypeScript writes, recording and strength, are the ContentState Swift decodes',
    mode: 'equal',
    a: () => {
      const ts = read('src/features/recording/lib/liveActivity/strengthContentState.ts');
      const body = /interface StrengthLiveActivityState \{([\s\S]*?)\n\}/.exec(ts)?.[1] ?? '';
      const strength = [...body.matchAll(/^  (\w+):/gm)].map((m) => m[1]);
      return [...new Set([...Object.keys(liveState), ...strength])];
    },
    b: () => swiftProperties(read(LIVE_ACTIVITY), 'ContentState'),
  },
  {
    agree: 'the Live Activity trace TypeScript writes is the Trace Swift decodes',
    mode: 'equal',
    a: () => Object.keys(liveState.trace ?? {}),
    b: () => swiftProperties(read(LIVE_ACTIVITY), 'Trace'),
  },
  {
    agree: 'every word the engine writes on the widget is one the app hands it',
    mode: 'within',
    atLeast: 18,
    a: widgetKeysTranslated,
    b: () => [...WIDGET_STRING_KEYS],
  },
  {
    agree: 'the engine error tags TypeScript reads are the variants the bindings carry',
    mode: 'equal',
    a: () => [...ENGINE_ERROR_TAGS],
    b: () => {
      const block = /export enum VeloqError_Tags \{([^}]*)\}/.exec(read(GENERATED));
      return [...(block?.[1] ?? '').matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)].map(
        (m) => m[1]
      );
    },
  },
  {
    agree: 'every detection phase Rust announces has a name TypeScript shows',
    mode: 'within',
    atLeast: 4,
    a: announcedPhases,
    b: () => Object.keys(PHASE_DISPLAY_KEYS),
  },
  {
    agree: 'every muscle slug Rust reports has the name TypeScript shows it under',
    mode: 'equal',
    atLeast: 11,
    a: muscleSlugsInRust,
    b: () => Object.keys(MUSCLE_NAME_KEYS),
  },
  {
    agree: 'every insight key the engine can send has words in the app, and the app words no other',
    mode: 'equal',
    a: insightMessageKeys,
    b: () => Object.keys(MESSAGE_WORDS),
  },
  // The Jest stub for the binding cannot import the generated module, so it
  // carries its own copy of each enum, held here member for member and value
  // for value.
  ...(
    [
      ['FfiReferenceSource', stub.FfiReferenceSource],
      ['FfiPlannedCategory', stub.FfiPlannedCategory],
      ['FfiWeekPlanKind', stub.FfiWeekPlanKind],
      ['FfiWeekPlanPriority', stub.FfiWeekPlanPriority],
      ['FfiWeekPlanField', stub.FfiWeekPlanField],
      ['FfiStandInField', stub.FfiStandInField],
      ['FfiPairOrigin', stub.FfiPairOrigin],
      ['FfiMayChange', stub.FfiMayChange],
      ['FfiPlanEntryKind', stub.FfiPlanEntryKind],
      ['FfiPlanTarget', stub.FfiPlanTarget],
      ['FfiPlanLineKind', stub.FfiPlanLineKind],
      ['FfiTargetMetric', stub.FfiTargetMetric],
      ['FfiAbsoluteUnits', stub.FfiAbsoluteUnits],
      ['FfiRetiredPairLink', stub.FfiRetiredPairLink],
      ['DisconnectReason', stub.DisconnectReason],
      ['FfiThresholdPaceSource', stub.FfiThresholdPaceSource],
      ['FfiDataKind', stub.FfiDataKind],
      ['FfiAvailability', stub.FfiAvailability],
      ['FfiGradeAdjustedWithheld', stub.FfiGradeAdjustedWithheld],
      ['FfiExportTrimAround', stub.FfiExportTrimAround],
    ] as const
  ).map(([name, value]): SetContract => ({
    agree: `the binding stub carries ${name}, declared without discriminants, in the generated order`,
    mode: 'equal',
    a: () => enumMembers(value as unknown as Record<string, unknown>),
    // An undeclared discriminant is the member's position.
    b: () => generatedEnum(name).map((member, i) => member.replace('=unset', `=${i}`)),
  })),
  ...(
    [
      ['FfiCallKind', stub.FfiCallKind],
      ['FfiUploadOutcome', stub.FfiUploadOutcome],
      ['SyncState', stub.SyncState],
      ['RangeCoverage', stub.RangeCoverage],
      ['FfiSyncErrorReason', stub.FfiSyncErrorReason],
      ['FfiSyncStep', stub.FfiSyncStep],
      ['FfiBackupScope', stub.FfiBackupScope],
      ['FfiTrackStep', stub.FfiTrackStep],
      ['RecordScope', stub.RecordScope],
      ['FfiStartOutcome', stub.FfiStartOutcome],
      ['FfiInitOutcome', stub.FfiInitOutcome],
      ['FfiPoolSwimState', stub.FfiPoolSwimState],
      ['FfiPoolUnit', stub.FfiPoolUnit],
    ] as const
  ).map(([name, value]): SetContract => ({
    agree: `the binding stub carries ${name} as the generated binding declares it`,
    mode: 'equal',
    a: () => enumMembers(value as unknown as Record<string, unknown>),
    b: () => generatedEnum(name),
  })),
  ...(
    [
      ['FfiCatalogueEmptyReason_Tags', stub.FfiCatalogueEmptyReason_Tags],
      ['FfiDetectionHold_Tags', stub.FfiDetectionHold_Tags],
      ['FfiWeekPlanCommand_Tags', stub.FfiWeekPlanCommand_Tags],
      ['FfiMapEmptyReason_Tags', stub.FfiMapEmptyReason_Tags],
    ] as const
  ).map(([name, value]): SetContract => ({
    agree: `the binding stub carries ${name} as the generated binding declares it`,
    mode: 'equal',
    atLeast: 4,
    a: () => Object.entries(value).map(([key, member]) => `${key}=${member}`),
    b: () => generatedStringEnum(name),
  })),
  // A suite that renders a reader loads the reader's binding values through the stub, so a value
  // or namespace member the stub lacks fails the suite before its first test.
  {
    agree: 'the binding stub carries every binding value and namespace member the app reads',
    mode: 'within',
    atLeast: 400,
    a: appReads,
    b: () => stubReads(stub.withOverrides()),
  },
  {
    agree:
      'the binding stub module, mocked as it stands, carries every binding value the app reads',
    mode: 'within',
    atLeast: 400,
    a: appReads,
    b: () => stubReads(stub as unknown as Record<string, unknown>),
  },
  {
    agree: 'every enum the binding stub carries is the generated enum, member for member',
    mode: 'equal',
    atLeast: 400,
    a: () => stubEnumValues(stub.withOverrides(), new Set(generatedEnumValues().keys())),
    b: () => {
      const generated = generatedEnumValues();
      const carried = Object.keys(stub.withOverrides()).filter((name) => generated.has(name));
      return carried.flatMap((name) => generated.get(name) ?? []);
    },
  },
  {
    agree: 'the binding stub exports only values the binding exports, plus its helpers',
    mode: 'within',
    a: () => Object.keys(stub.withOverrides()),
    b: () => [...bindingExports, ...HELPERS],
  },
  {
    agree: 'the binding stub engine has only members EngineClient declares',
    mode: 'within',
    a: () => Object.keys(stub.engine),
    b: () => [...engine.members.keys()],
  },
  {
    agree: 'every binding stub engine default is of the kind EngineClient declares',
    mode: 'equal',
    a: declaredStubMembers,
    b: () => {
      const wrong = wrongDefaults(stub.engine, engine).map((line) => line.split(':')[0]);
      return declaredStubMembers().filter((name) => !wrong.includes(name));
    },
  },
  {
    agree: 'the binding stub preview client has exactly the PreviewClient members',
    mode: 'equal',
    a: () => Object.keys(previewStub()),
    b: () => [...preview.members.keys()],
  },
  {
    agree: 'every binding stub preview default is of the kind PreviewClient declares',
    mode: 'equal',
    a: () => Object.keys(previewStub()).filter((name) => preview.members.has(name)),
    b: () => {
      const wrong = wrongDefaults(previewStub(), preview).map((line) => line.split(':')[0]);
      return Object.keys(previewStub()).filter(
        (name) => preview.members.has(name) && !wrong.includes(name)
      );
    },
  },
  {
    agree: 'every stub override a suite writes names a binding export or EngineClient member',
    mode: 'within',
    a: () =>
      overrides().flatMap(({ key, members }) => [
        key,
        ...(key === 'engine' ? members.map((m) => `engine.${m}`) : []),
      ]),
    b: () => [
      ...bindingExports,
      ...HELPERS,
      ...[...engine.members.keys()].map((m) => `engine.${m}`),
    ],
  },
];

describe('C prototypes in the iOS headers match the Rust extern "C" signatures', () => {
  const mismatches = (header: string, rust: string) =>
    headerPrototypes(header).flatMap((p) => prototypeMismatches(p, rustPrototype(rust, p.name)));

  it('reports a header whose argument and return types differ from Rust', () => {
    expect(
      mismatches('void veloq_f(int);', 'pub extern "C" fn veloq_f() -> bool {}').sort()
    ).toEqual(['veloq_f: returns void, Rust bool', 'veloq_f: takes 1 arguments, Rust 0']);
  });

  it('reports a pointer, width or constness difference in one argument', () => {
    const rust =
      'pub unsafe extern "C" fn veloq_g(a: *const c_char, b: u32, c: *mut *mut c_char) {}';
    expect(mismatches('void veloq_g(const char *a, uint32_t b, char **c);', rust)).toEqual([]);
    expect(mismatches('void veloq_g(char *a, uint32_t b, char **c);', rust)).toHaveLength(1);
    expect(mismatches('void veloq_g(const char *a, uint64_t b, char **c);', rust)).toHaveLength(1);
    expect(mismatches('void veloq_g(const char *a, uint32_t b, char *c);', rust)).toHaveLength(1);
  });

  it('ignores nullability and reads an indented, nested export', () => {
    const rust = 'mod c {\n    pub extern "C" fn veloq_h(deadline_ms: u32) -> bool {\n    }\n}';
    expect(mismatches('bool veloq_h(uint32_t deadline_ms);', rust)).toEqual([]);
    expect(
      mismatches('char *_Nullable veloq_k(void);', 'pub extern "C" fn veloq_k() -> *mut c_char {}')
    ).toEqual([]);
  });

  it('reports a header entry Rust does not export', () => {
    expect(mismatches('void veloq_gone(void);', '')).toEqual([
      'veloq_gone: no extern "C" fn in Rust',
    ]);
  });

  const HEADERS = [
    'modules/veloq-widget/ios/VeloqWidgetRefreshEngine.h',
    'modules/veloq-app-group/ios/VeloqEngineSuspension.h',
    `${PUSH}/VeloqPushExtension-Bridging-Header.h`,
  ];
  const rustSources = (dir: string): string[] =>
    fs
      .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory()
          ? rustSources(`${dir}/${e.name}`)
          : e.name.endsWith('.rs')
            ? [read(`${dir}/${e.name}`)]
            : []
      );
  const RUST_TEXT = rustSources(RUST).join('\n');

  it.each(HEADERS)('%s declares each entry as Rust defines it', (header) => {
    const protos = headerPrototypes(read(header));
    expect(protos.length).toBeGreaterThan(0);
    expect(protos.flatMap((p) => prototypeMismatches(p, rustPrototype(RUST_TEXT, p.name)))).toEqual(
      []
    );
  });
});

describe('name lists written on two sides agree', () => {
  it.each(SETS.map((s) => [s.agree, s] as const))('%s', (_agree, s) => {
    const a = [...new Set(s.a())].sort();
    const b = [...new Set(s.b())].sort();
    // An empty read is a broken extractor, not an agreement.
    expect(a.length).toBeGreaterThanOrEqual(s.atLeast ?? 1);
    expect(b.length).toBeGreaterThan(0);
    if (s.mode === 'equal') expect(a).toEqual(b);
    else expect(a.filter((name) => !b.includes(name))).toEqual([]);
  });
});

/**
 * The block ids each screen's registry in `screen_layout.rs` lists, keyed by the screen's engine
 * name. Lanes are left out: the chart that draws a lane names it.
 */
function engineLayoutBlocks(): Record<string, string[]> {
  const source = read(`${RUST}/persistence/screen_layout.rs`);
  const names = new Map(
    [...source.matchAll(/Screen::(\w+) => "(\w+)"/g)].map((m) => [m[1], m[2]] as const)
  );
  return Object.fromEntries(
    [...source.matchAll(/Screen::(\w+) => (\w+_BLOCKS)\b/g)].map(([, variant, constName]) => {
      const body =
        new RegExp(`const ${constName}: &\\[BlockSpec\\] =\\s*&\\[([\\s\\S]*?)\\];`).exec(
          source
        )?.[1] ?? '';
      const ids = [...body.matchAll(/\b(?:block|anchor)\("(\w+)"\)/g)].map((m) => m[1]);
      return [names.get(variant) ?? variant, ids];
    })
  );
}

// The layout editor names a block from the label table, by its id. A block the table leaves out
// is listed under its raw id, so every block an engine registry lists needs a label.
it('the layout editor names every block each engine screen registry lists', () => {
  const labelled = LAYOUT_BLOCK_LABEL_KEYS as Readonly<Record<string, Record<string, string>>>;
  const screens = engineLayoutBlocks();

  expect(Object.keys(screens).length).toBeGreaterThan(0);
  const unnamed = Object.entries(screens).flatMap(([screen, ids]) => {
    if (ids.length === 0) return [`${screen}: no blocks read`];
    return ids.filter((id) => !(id in (labelled[screen] ?? {}))).map((id) => `${screen}.${id}`);
  });
  expect(unnamed).toEqual([]);
});

// The summary card's picker owns its choices. The engine writes them into the widget snapshot,
// which the Android picker reads, and Edit Widget declares them as enums, so a widget never
// offers a hero or a metric the card does not, and lists them in the card's order.
describe("the Summary widget offers the summary card's own choices, in its order", () => {
  const rustList = (name: string) => {
    const body =
      new RegExp(`const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`).exec(
        read(`${RUST}/widget_snapshot/summary.rs`)
      )?.[1] ?? '';
    return [...body.matchAll(/"(\w+)"/g)].map((m) => m[1]);
  };
  const swiftCases = (name: string) => {
    const body =
      new RegExp(`enum ${name}: String, AppEnum \\{([^}]*)\\}`).exec(
        read('widget/ios/VeloqWidget/WidgetMetricIntent.swift')
      )?.[1] ?? '';
    return [...body.matchAll(/^\s*case (\w+)/gm)].map((m) => m[1]);
  };

  it("the engine writes the card's hero list", () => {
    expect(rustList('SUMMARY_HERO_IDS')).toEqual([...HERO_METRICS]);
  });

  it('the engine writes an entry for every metric the card offers', () => {
    expect(rustList('SUMMARY_METRIC_IDS')).toEqual(AVAILABLE_METRICS.map((m) => m.id));
  });

  it("the settings page's cap on supporting metrics is the engine's", () => {
    const cap = /pub const SUPPORTING_MAX: usize = (\d+);/.exec(
      read(`${RUST}/persistence/summary_card_choice.rs`)
    )?.[1];
    expect(cap).toBeDefined();
    expect(stub.settings.getSummaryCardSupportingMax()).toBe(Number(cap));
  });

  it("Edit Widget offers the card itself, then the card's heroes", () => {
    expect(swiftCases('WidgetMetric')).toEqual(['summary', ...HERO_METRICS]);
  });
});

// The layers menu keys the heatmap with the steps the engine serves each base's tiles in.
describe('the engine heatmap palettes are the map palette heat steps', () => {
  const ramp = read(`${RUST}/heatmap/ramp.rs`);
  const table = (base: string) => {
    const body = ramp.match(
      new RegExp(`const HEATMAP_${base.toUpperCase()}[^=]*= \\[([\\s\\S]*?)\\];`)
    );
    expect(body).not.toBeNull();
    return [...(body?.[1] ?? '').matchAll(/\[([^\]]*)\]/g)].map((m) => m[1].split(',').map(Number));
  };
  const hex = ([r, g, b]: number[]) =>
    `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();

  it.each(['light', 'dark', 'satellite'] as const)('%s', (base) => {
    const rows = table(base);
    expect(rows).toHaveLength(7);
    expect(rows[0][3]).toBe(0);
    expect(rows.slice(1, 6).map(hex)).toEqual(mapPalette(base).heat.map((c) => c.toUpperCase()));
    expect(rows.slice(1, 6).every((row) => row[3] === 255)).toBe(true);
  });
});

describe('the engine writes section colour slots over the section palette', () => {
  it('SECTION_PALETTE_LEN is the length of sectionPalette', () => {
    const len = read(`${RUST}/basemap/geo.rs`).match(/const SECTION_PALETTE_LEN: u32 = (\d+);/);
    expect(Number(len?.[1])).toBe(sectionPalette.length);
  });
});

describe('the widget palette agrees with the committed Android resources', () => {
  const resource = (dir: string) => read(`widget/android/res/${dir}/widget_theme.xml`);

  // The zone fills are the form chart's bands and the key dot beside a form value, whose text is
  // primary, so the renderer reads them by resource name.
  const ZONE_RESOURCES = [
    ['widget_form_high_risk', 'formHighRisk'],
    ['widget_form_optimal', 'formOptimal'],
    ['widget_form_grey_zone', 'formGreyZone'],
    ['widget_form_fresh', 'formFresh'],
    ['widget_form_transition', 'formTransition'],
  ] as const;

  it.each(ZONE_RESOURCES)('values/%s matches the light palette', (name, key) => {
    expect(resource('values')).toContain(
      `<color name="${name}">${widgetPalette.light[key]}</color>`
    );
  });

  it.each(ZONE_RESOURCES)('values-night/%s matches the dark palette', (name, key) => {
    expect(resource('values-night')).toContain(
      `<color name="${name}">${widgetPalette.dark[key]}</color>`
    );
  });
});

// A basemap clear walks and deletes every file under the tile root, so on the
// JS thread it freezes whatever awaits it, a sign-out's wipe spinner among them.
describe('every basemap clear runs off the JS thread', () => {
  const declared = () => {
    const source = read(GENERATED);
    const start = source.indexOf('export interface BasemapManagerLike {');
    const body = source.slice(start, source.indexOf('\n}', start));
    return new Map(
      [...body.matchAll(/^ {2}(clear\w*Tiles)\(([\s\S]*?)\n?\s*\)[^:\n]*:\s*([^;]+);/gm)].map(
        (m) => [m[1], m[3].trim()]
      )
    );
  };

  it.each(['clearTiles', 'clearUnpinnedTiles'])('%s returns a Promise', (name) => {
    expect(declared().get(name)).toMatch(/^Promise</);
  });
});

// A record backup is sealed. Were the seal optional, a call that left it out
// would compile and write a plain zip into the documents directory.
describe('the record backup writer takes a required seal', () => {
  it('declares three required parameters on the engine', () => {
    const source = read(GENERATED);
    const start = source.indexOf('  runRecordBackup(\n');
    expect(start).toBeGreaterThan(-1);
    const params = source.slice(start, source.indexOf(')/*throws*/', start));
    expect(params).toMatch(/destPath: string,/);
    expect(params).toMatch(/scope: RecordScope,/);
    expect(params).toMatch(/\bseal: FfiSeal,/);
    expect(params).not.toMatch(/FfiSeal \| undefined/);
  });
});

// A run handle is an object TypeScript starts work through and watches to its
// end. When each spelled the steps its own way, a screen following two of them
// learnt both, and a status word renamed on one side reached the other as a
// state nobody handled.
describe('every engine run handle answers in one shape', () => {
  const RUN_HANDLES = ['SectionPreview', 'CacheSizeRun'];

  const members = (name: string) => {
    const source = read(GENERATED);
    const start = source.indexOf(`export interface ${name}Like {`);
    expect(start).toBeGreaterThan(-1);
    const body = source
      .slice(start, source.indexOf('\n}', start))
      .replace(/\/\*\*[\s\S]*?\*\//g, '');
    return new Map(
      [...body.matchAll(/^ {2}(\w+)\(([\s\S]*?)\)\s*(\/\*throws\*\/)?\s*:\s*([^;]+);/gm)].map(
        (m) => [m[1], `${m[3] ? 'throws ' : ''}${m[4].replace(/\s+/g, ' ').trim()}`]
      )
    );
  };

  it.each(RUN_HANDLES)('%s starts with the typed start verdict', (name) => {
    expect(members(name).get('start')).toMatch(/^(throws )?FfiStartResult$/);
  });

  it.each(RUN_HANDLES)('%s reads where its run stands in one record', (name) => {
    expect(members(name).get('progress')).toBe('FfiRunProgress');
  });

  it.each(RUN_HANDLES)('%s hands its result over once', (name) => {
    expect(members(name).get('take')).toMatch(/ \| undefined$/);
    expect(members(name).get('take')).not.toMatch(/^throws /);
  });

  it.each(RUN_HANDLES)('%s says whether there was a run to stop', (name) => {
    expect(members(name).get('cancel')).toBe('boolean');
  });

  it.each(RUN_HANDLES)('%s keeps no second spelling of a step', (name) => {
    const spare = [...members(name).keys()].filter((member) =>
      /^(poll|getProgress|takeResult|startCacheSize|pollCacheSize)/.test(member)
    );
    expect(spare).toEqual([]);
  });

  it('the cache-size walk is no longer spelled on the heatmap manager', () => {
    const heatmap = members('HeatmapManager');
    expect(heatmap.has('startCacheSize')).toBe(false);
    expect(heatmap.has('pollCacheSize')).toBe(false);
  });
});

describe('the renderer every map page asks for is the one both platforms ship', () => {
  // Android packages `modules/veloqrs/assets` as its assets, and the podspec
  // copies `assets/basemap` into the iOS resource bundle, so one file feeds both.
  const BASEMAP = 'modules/veloqrs/assets/basemap';
  const directory = MAPLIBRE_GL_JS_FILE.split('/')[0];

  it.each([
    [MAPLIBRE_GL_JS_FILE, MAPLIBRE_GL_JS_SHA256],
    [MAPLIBRE_GL_CSS_FILE, MAPLIBRE_GL_CSS_SHA256],
  ])('%s carries the bytes the generator pinned', (file, sha) => {
    const bytes = fs.readFileSync(path.join(ROOT, BASEMAP, file));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha);
  });

  it('ships one version only, with its licence, so a bump leaves no stale renderer behind', () => {
    expect(fs.readdirSync(path.join(ROOT, BASEMAP, directory)).sort()).toEqual(
      [MAPLIBRE_GL_CSS_FILE, MAPLIBRE_GL_JS_FILE, 'renderer/LICENSE.txt']
        .map((file) => path.basename(file))
        .sort()
    );
  });

  it('the iOS bundle is a copy of the directory Android packages', () => {
    expect(read('modules/veloqrs/scripts/sync-basemap-assets.js')).toContain(
      "path.join(__dirname, '..', 'assets', 'basemap')"
    );
    expect(read(`${TILE_IOS}/Veloqrs.podspec`)).toContain('"VeloqBasemap" => ["BasemapAssets"]');
  });

  it('both interceptors admit the renderer directory', () => {
    expect(read(`${TILE_ANDROID}/BasemapAssetPath.java`)).toContain(
      `static final String RENDERER = "${directory}";`
    );
    expect(read(`${TILE_IOS}/VeloqTileSchemeHandler.m`)).toContain(
      `RendererDirectory = @"${directory}";`
    );
  });

  it('both interceptors answer the renderer as a script and a stylesheet', () => {
    const android = read(`${TILE_ANDROID}/BasemapAssetPath.java`);
    expect(android).toContain('endsWith(".js")) return "text/javascript";');
    expect(android).toContain('endsWith(".css")) return "text/css";');
    const ios = read(`${TILE_IOS}/VeloqTileSchemeHandler.m`);
    expect(ios).toContain('isEqualToString:@"js"]) return @"text/javascript; charset=utf-8";');
    expect(ios).toContain('isEqualToString:@"css"]) return @"text/css; charset=utf-8";');
  });

  it('both interceptors let the WebView keep the versioned renderer', () => {
    const immutable = 'public, max-age=31536000, immutable';
    expect(read(`${TILE_ANDROID}/BasemapAssetPath.java`)).toContain(`"${immutable}"`);
    expect(read(`${TILE_ANDROID}/VeloqTileWebViewClient.java`)).toContain(
      'BasemapAssetPath.cacheControlFor(path)'
    );
    expect(read(`${TILE_IOS}/VeloqTileSchemeHandler.m`)).toContain(`@"${immutable}"`);
  });

  describe('the page scripts read only members the renderer has', () => {
    const renderer = () => fs.readFileSync(path.join(ROOT, BASEMAP, MAPLIBRE_GL_JS_FILE), 'utf8');
    const scripts = () =>
      [
        'src/features/maps/lib/htmlBuilders/shared.ts',
        'src/features/maps/lib/htmlBuilders/snapshotWorker.ts',
        'src/features/maps/lib/htmlBuilders/terrainSnapshotScripts.ts',
        'src/features/maps/lib/htmlBuilders/mapSurfaceScripts.ts',
      ]
        .map(read)
        .join('\n');

    it.each(['getCameraAltitude', 'getCameraLngLat', 'tileManagers', 'queryTerrainElevation'])(
      'the renderer defines %s, which the page scripts use',
      (member) => {
        expect(scripts()).toContain(member);
        expect(renderer()).toContain(member);
      }
    );

    it.each(['getFreeCameraOptions', 'sourceCaches'])(
      'the page scripts do not use %s, which the renderer lacks',
      (member) => {
        expect(renderer()).not.toContain(member);
        expect(scripts()).not.toContain(member);
      }
    );
  });
});

describe('the app links the open-export page at the path the site publishes it', () => {
  it('names the page the site serves under veloq.fit', () => {
    const pageDir = 'site/static/open-export';
    expect(fs.existsSync(path.join(__dirname, '../../..', pageDir, 'index.html'))).toBe(true);
    expect(VELOQ_OPEN_EXPORT_URL).toBe(`https://veloq.fit/${pageDir.slice('site/static/'.length)}`);
  });
});

describe('the connect page and the engine ask the same STUN server', () => {
  it('names one host and port on both sides', () => {
    const rust = read('modules/veloqrs/rust/veloq-link/src/stun.rs');
    const engine = /pub const SERVER: &str = "([^"]+)";/.exec(rust)?.[1];
    expect(engine).toBeDefined();
    expect(STUN_SERVER).toBe(`stun:${engine}`);
  });
});

describe('the connect page frames replies the way the engine does', () => {
  const rust = read(`${LINK}/frames.rs`) + read(`${LINK}/request.rs`);

  /** A constant the engine declares, its value a number or a product of numbers. */
  function engine(name: string): number {
    const value = new RegExp(`pub const ${name}: \\w+ = ([^;]+);`).exec(rust)?.[1];
    expect(value).toBeDefined();
    return value!
      .split('*')
      .map((factor) => Number(factor.trim()))
      .reduce((product, factor) => product * factor, 1);
  }

  it('cuts frames at the size, with the header and flags, the engine writes', () => {
    expect(FRAME_BYTES).toBe(engine('FRAME_BYTES'));
    expect(FRAME_HEADER_BYTES).toBe(engine('FRAME_HEADER_BYTES'));
    expect(FRAME_VERSION).toBe(engine('FRAME_VERSION'));
    expect(FLAG_GZIP).toBe(engine('FRAME_GZIP'));
    expect(FLAG_LAST).toBe(engine('FRAME_LAST'));
  });

  it('frames replies from the version the engine frames them from', () => {
    expect(FRAMED_FROM).toBe(engine('FRAMED_FROM'));
  });
});

describe('the connect page schema follows the engine', () => {
  const methods: {
    protocol: number;
    minProtocol: number;
    methods: { name: string; params: string; result: string }[];
  } = JSON.parse(read('web/connect/methods.json'));
  const schema = read('web/connect/schema.d.ts');

  /** The sources that declare uniffi records and enums, with the attributes above each. */
  function rustTypes() {
    const found = new Map<string, { attributes: string; body: string }>();
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const child = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(child);
        else if (entry.name.endsWith('.rs')) {
          const text = read(child);
          const declaration =
            /((?:\s*(?:#\[[^\]]*\]|\/\/\/[^\n]*))+)\s*pub (?:struct|enum) (\w+)[^{;]*\{/g;
          for (let match = declaration.exec(text); match; match = declaration.exec(text)) {
            if (!/uniffi::(Record|Enum|remote\((Record|Enum)\))/.test(match[1])) continue;
            let depth = 1;
            let at = declaration.lastIndex;
            while (depth > 0 && at < text.length) {
              depth += text[at] === '{' ? 1 : text[at] === '}' ? -1 : 0;
              at++;
            }
            const name = /uniffi\(name = "(\w+)"\)/.exec(match[1])?.[1] ?? match[2];
            found.set(name, {
              attributes: match[1],
              body: text.slice(declaration.lastIndex, at),
            });
          }
        }
      }
    };
    walk(RUST);
    return found;
  }

  const named = new Set(methods.methods.flatMap((method) => [method.params, method.result]));
  const schemaTypes = [...schema.matchAll(/^export type (\w+) = (\{|'|Record<string, never>;)/gm)]
    .map((m) => m[1])
    .filter((name) => name !== 'Methods');

  it('speaks the protocol the engine speaks', () => {
    const engine = /pub const PROTOCOL_VERSION: u32 = (\d+);/.exec(read(`${LINK}/request.rs`))?.[1];
    expect(methods.protocol).toBe(Number(engine));
    expect(PAGE_PROTOCOL).toBe(methods.protocol);
  });

  it('speaks the oldest protocol the engine still answers', () => {
    const engine = /pub const MIN_PROTOCOL_VERSION: u32 = (\d+);/.exec(
      read(`${LINK}/request.rs`)
    )?.[1];
    expect(methods.minProtocol).toBe(Number(engine));
    expect(PAGE_MIN_PROTOCOL).toBe(methods.minProtocol);
  });

  it('asks every map geo kind with the keys its method takes', () => {
    // Typed by the schema, so a field the method gains or loses fails the compile here.
    const TRACKS_ASK: FfiLinkGeoTracksAsk = {
      startDate: 0,
      endDate: 1,
      sportTypes: [],
      distanceBand: 'all',
      isMetric: true,
      nameNeedle: '',
      sportFamilies: [],
      minDistance: null,
      maxDistance: null,
      minMovingTime: null,
      maxMovingTime: null,
      limit: 1,
    };
    const requiredKeys = (type: string) => {
      const body = new RegExp(`^export type ${type} = \\{\\n([\\s\\S]*?)^\\};`, 'm').exec(
        schema
      )?.[1];
      expect(body).toBeDefined();
      return [...(body ?? '').matchAll(/^ {2}(\w+)(\??): ([^;]*);/gm)]
        .filter(([, , optional, type]) => !optional && !/\bnull\b/.test(type ?? ''))
        .map(([, key]) => key)
        .sort();
    };
    for (const [kind, entry] of Object.entries(GEO_KINDS)) {
      const method = methods.methods.find((m) => m.name === entry.method);
      expect(method).toBeDefined();
      // The section version key is `<version>:<section id>`, the tracks key is the ask as
      // JSON, the rest are one id.
      const key =
        kind === 'section-version'
          ? '3:probe'
          : kind === 'tracks'
            ? JSON.stringify(TRACKS_ASK, (_name, value: unknown) => value ?? undefined)
            : 'probe';
      const asked = Object.keys(entry.params(key));
      expect({ kind, asked: asked.sort() }).toEqual({
        kind,
        asked: requiredKeys(method?.params ?? ''),
      });
    }
  });

  it('names only records the generated bindings declare', () => {
    expect(named.size).toBeGreaterThan(0);
    for (const name of named) {
      // A record with no fields is uniffi's one-line `{};`.
      expect(read(GENERATED)).toMatch(new RegExp(`^export type ${name} = (\\{$|\\{\\};$)`, 'm'));
    }
  });

  it('writes a type for every record the methods reach, and each derives Serialize in camelCase', () => {
    const rust = rustTypes();
    expect(schemaTypes.length).toBeGreaterThanOrEqual(named.size);
    for (const name of schemaTypes) {
      // An item answer's type is its record with the library figures left out, so the record declares it.
      const declared =
        rust.get(name) ??
        (name.endsWith('Item') ? rust.get(name.slice(0, -'Item'.length)) : undefined);
      expect([name, declared !== undefined]).toEqual([name, true]);
      if (name === 'FfiBounds') continue;
      expect(declared?.attributes).toMatch(/serde::Serialize|[(, ]Serialize/);
      expect(declared?.attributes).toMatch(/rename_all = "camelCase"/);
    }
  });

  it('writes the matcher bounding box as a camelCase record through the link module', () => {
    // The box is the matcher's own type, declared remotely, so it carries no
    // serde attributes of its own: every field that holds one names this module.
    const module = read(`${RUST}/remote/bounds.rs`);
    expect(module).toMatch(/rename_all = "camelCase"/);
    const ffiTypesDir = path.join(ROOT, RUST, 'ffi_types');
    const source = fs
      .readdirSync(ffiTypesDir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.rs'))
      .sort()
      .map((file) => readAbs(path.join(ffiTypesDir, file)))
      .join('\n');
    const holders = source.match(/pub bounds: Option<Bounds>/g) ?? [];
    const renamed =
      source.match(
        /#\[serde\(default, with = "crate::remote::bounds::option"\)\]\s+pub bounds: Option<Bounds>/g
      ) ?? [];
    expect(holders.length).toBeGreaterThan(0);
    expect(renamed.length).toBe(holders.length);
  });

  it('says 64-bit integers as numbers, and lists the records that carry one', () => {
    expect(schema).not.toContain('bigint');
    const rust = rustTypes();
    const wide = schemaTypes
      .filter((name) => /\b(i64|u64|WholeNumber)\b/.test(rust.get(name)?.body ?? ''))
      .sort();
    // A value past 2^53 would lose digits as a JSON number. These records hold
    // an instant in epoch milliseconds or seconds, which stays exact until the year 287396,
    // a length in seconds, a stored geometry or section version number, or a history row id, which counts
    // up from one.
    // A record added to a method that carries a count or an id of this width
    // is a decision to make here, not a surprise on a page.
    expect(wide).toEqual([
      'FfiActivityLedgerChange',
      'FfiActivitySyncFailure',
      'FfiDirectionStats',
      'FfiGarminPull',
      'FfiJobRow',
      'FfiJobRun',
      'FfiJobRunEntry',
      'FfiLibraryCheck',
      'FfiLibraryRebuild',
      'FfiLinkActivityPreview',
      'FfiLinkSectionAttempt',
      'FfiLinkSectionBest',
      'FfiLostRide',
      'FfiNearbyPlace',
      'FfiRetiredSection',
      'FfiRoutePerformance',
      'FfiSectionPerformanceRecord',
      'FfiSectionRetirement',
      'FfiWatchExtra',
    ]);
  });

  it('gives the insights generators the numbers the bindings give each enum the reply carries', () => {
    // The generators compare these numbers rather than import the enums, and
    // the page turns the reply's words into them. A variant added or moved in
    // the bindings changes the engine's numbers under both.
    const bindings = read(GENERATED);
    const variants = (name: string) => {
      const body = new RegExp(`^export enum ${name} \\{\\n([\\s\\S]*?)^\\}`, 'm').exec(
        bindings
      )?.[1];
      expect(body).toBeDefined();
      return [...(body ?? '').matchAll(/^ {2}(\w+),$/gm)].map(
        (match) => match[1]!.charAt(0).toLowerCase() + match[1]!.slice(1)
      );
    };
    const numbered = (table: Record<string, number>) =>
      Object.entries(table)
        .sort((a, b) => a[1] - b[1])
        .map(([word]) => word);
    expect(numbered(EFFICIENCY_DIRECTION)).toEqual(variants('EfficiencyDirection'));
    expect(numbered(LOAD_METRIC)).toEqual(variants('FfiLoadMetric'));
    expect(numbered(IMPROVEMENT_BASIS)).toEqual(variants('FfiImprovementBasis'));
    // And the words are the ones the page schema writes for them.
    const words = (name: string) =>
      [
        ...(new RegExp(`export type ${name} = ([^;]+);`).exec(schema)?.[1] ?? '').matchAll(
          /'(\w+)'/g
        ),
      ].map((match) => match[1]);
    expect(words('EfficiencyDirection')).toEqual(numbered(EFFICIENCY_DIRECTION));
    expect(words('FfiLoadMetric')).toEqual(numbered(LOAD_METRIC));
    expect(words('FfiImprovementBasis')).toEqual(numbered(IMPROVEMENT_BASIS));
  });

  it('gives the source kind rule the numbers and words the bindings and the page schema give a source', () => {
    const body = new RegExp('^export enum FfiSourceKind \\{\\n([\\s\\S]*?)^\\}', 'm').exec(
      read(GENERATED)
    )?.[1];
    expect(body).toBeDefined();
    const bound = Object.fromEntries(
      [...(body ?? '').matchAll(/^ {2}(\w+) = (\d+),$/gm)].map((match) => [
        match[1]!.charAt(0).toLowerCase() + match[1]!.slice(1),
        Number(match[2]),
      ])
    );
    expect(SOURCE_KIND).toEqual(bound);
    const words = [
      ...(/export type FfiSourceKind =\s*([^;]+);/.exec(schema)?.[1] ?? '').matchAll(/'(\w+)'/g),
    ].map((match) => match[1]);
    expect(words.sort()).toEqual(Object.keys(SOURCE_KIND).sort());
  });
});

describe('every exercise in the engine catalogue has a label in every locale', () => {
  const catalogueKeys = (): string[] => {
    const table = read('modules/veloqrs/rust/veloqrs/src/strength/catalogue_table.rs');
    // A row is `(category, name, "key", ...)`, on one line or broken over several.
    const rows = table.matchAll(/^ {4}\(\s*\d+,\s*\d+,\s*"([a-z0-9_]+)"/gm);
    return [...new Set([...rows].map((m) => m[1]))];
  };
  // Locales that carry only the words that differ from the language they fall back to.
  const REGIONAL = new Set(['en-AU', 'en-US', 'es-ES', 'es-419', 'de-CH', 'pt-BR']);

  const labelsOf = (locale: SupportedLocale): Record<string, string> =>
    (loadLocale(locale).exerciseLabels ?? {}) as Record<string, string>;

  it('finds the catalogue', () => {
    expect(catalogueKeys().length).toBeGreaterThan(1000);
  });

  it('reads the one-line rows as well as the broken ones', () => {
    expect(catalogueKeys()).toContain('squat');
    expect(catalogueKeys()).toContain('barbell_bench_press');
  });

  it.each(loadableLocales())(
    '%s reads a label for every key through its fallback chain',
    (locale) => {
      const chain = localesToLoad(locale).map(labelsOf);
      const unlabelled = catalogueKeys().filter(
        (key) => !chain.some((labels) => (labels[key] ?? '').trim() !== '')
      );
      expect(unlabelled).toEqual([]);
    }
  );

  it.each(loadableLocales().filter((locale) => !REGIONAL.has(locale)))(
    '%s holds a label of its own for every key',
    (locale) => {
      const own = labelsOf(locale);
      const missing = catalogueKeys().filter((key) => (own[key] ?? '').trim() === '');
      expect(missing).toEqual([]);
    }
  );

  it('holds no label for a key the catalogue lacks', () => {
    const keys = new Set(catalogueKeys());
    const stray = loadableLocales().flatMap((locale) =>
      Object.keys(labelsOf(locale))
        .filter((key) => !keys.has(key))
        .map((key) => `${locale}: ${key}`)
    );
    expect(stray).toEqual([]);
  });
});

describe("the relay command and the phone's relay setting name each other", () => {
  const shared = require('@/../modules/veloqrs/rust/veloqrs/examples/link/relay-guidance.json') as {
    command: string;
    labels: Record<string, string>;
  };
  const textAt = (locale: SupportedLocale, key: string): unknown =>
    key
      .split('.')
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        loadLocale(locale)
      );

  it('quotes each label the command names in the words of the app', () => {
    const quoted = Object.entries(shared.labels);
    expect(quoted.map(([key]) => [key, textAt('en-GB', key)])).toEqual(quoted);
  });
});

it('gives every Record table a line in the Delete library confirm, or a stated reason', () => {
  const declared = [...read(`${RUST}/persistence/tables.rs`).matchAll(/"(\w+)",\s*Record,/g)].map(
    (match) => match[1]
  );
  expect(declared.length).toBeGreaterThan(0);

  const unowned = declared.filter((table) => !(table in WIPE_TABLE_OWNERS));
  expect(unowned).toEqual([]);

  const stale = Object.keys(WIPE_TABLE_OWNERS).filter((table) => !declared.includes(table));
  expect(stale).toEqual([]);

  const dangling = Object.entries(WIPE_TABLE_OWNERS).flatMap(([table, owner]) =>
    typeof owner === 'string' && !(owner in WIPE_INVENTORY) ? [`${table} -> ${owner}`] : []
  );
  expect(dangling).toEqual([]);
});

it('reads each native source file from disk once', () => {
  const repeated = [...diskReads].filter(([, n]) => n > 1).map(([file, n]) => `${file} x${n}`);
  expect(repeated).toEqual([]);
});

describe('the phone links to the watch field its manifest declares', () => {
  it('passes Garmin the id the data field is built with', () => {
    const manifest = read('watch/garmin/manifest.xml');
    const id = /<iq:application\b[^>]*\bid="([0-9a-f]{32})"/.exec(manifest)?.[1];
    expect(id).toBeDefined();
    expect(LIFT_FIELD_APP_ID.replace(/-/g, '')).toBe(id);
  });
});

// The walk owns what the import reads. The app, Connect and the native config read a generated
// copy of its table, so a format the walk learns is offered at every entry point the same day.
describe('every name the walk reads is taken at every entry point', () => {
  const rows = readRustReadable(read('modules/veloqrs/rust/veloq-import/src/walk.rs'));
  const picks = (mime: string) =>
    IMPORT_PICK_TYPES.some(
      (pick) =>
        pick === '*/*' ||
        pick === mime ||
        (pick.endsWith('/*') && mime.startsWith(pick.slice(0, -1)))
    );

  it('reads the generated table the walk declares', () => {
    expect(READABLE).toEqual(rows);
  });

  it.each(rows.map((row) => [row.suffix, row] as const))(
    'takes a %s file in the picker and in Connect',
    (suffix, row) => {
      expect(isReadableName(`Week${suffix.toUpperCase()}`)).toBe(true);
      expect(READABLE_ACCEPT.split(',')).toContain(suffix);
      for (const mime of row.mimeTypes) expect(picks(mime)).toBe(true);
    }
  );
});

describe('the Sections list narrows to the window the engine counts recent records over', () => {
  const constant = (name: string) =>
    Number(
      read(`${RUST}/persistence/insights/section_pr.rs`).match(
        new RegExp(`pub const ${name}: u32 = (\\d+);`)
      )?.[1]
    );

  it('holds the engine window and outing floor', () => {
    expect(recentRecordWindow()).toEqual({
      days: constant('RECENT_WINDOW_DAYS'),
      minOutings: constant('MIN_OUTINGS'),
    });
  });
});
