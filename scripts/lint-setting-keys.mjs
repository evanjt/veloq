#!/usr/bin/env node
// A key written through setSetting, writeSettingNow or writeSettingsNow that PREFERENCE_KEYS does not list is never
// copied out of AsyncStorage by the settings migration, so an athlete upgrading
// from an older build loses that preference without any error. This collects
// every literal key passed to them under src/ and fails unless it is in
// PREFERENCE_KEYS or on ENGINE_ONLY_KEYS with a reason. A key the checker cannot
// resolve to a literal fails unless its call site is on DYNAMIC_WRITERS.
//
// `--root` points the lint at another tree, so the rule itself can be tested.

import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);
const MIGRATION = 'src/shared/storage/migrateSettingsToSqlite.ts';

// Keys the engine owns and never held in AsyncStorage, so there is nothing to migrate.
const ENGINE_ONLY_KEYS = new Map([
  [
    '__import_folder',
    'Device-local folder grant for the next import: a grant on one phone means nothing on another, so it is kept out of the record zip',
  ],
  [
    'veloq-section-row-style',
    'Developer-only list style choice, never carried by a backup or an upgrade',
  ],
  ['veloq-garmin-feed', 'Device-only Garmin connector choice, never carried by a backup'],
  ['veloq-garmin-auto-swap', 'Device-only Garmin connector choice, never carried by a backup'],
  ['veloq-garmin-upload', 'Device-only Garmin connector choice, never carried by a backup'],
  [
    'link_direct',
    'Device-only direct link switch, new with the engine settings, so no stored value predates it',
  ],
  [
    'veloq-garmin-offer-declined-at',
    'Device-only Garmin connector choice, never carried by a backup',
  ],
  [
    'veloq-form-display',
    'Engine-read form display choice, new with the engine-owned form setting, so no stored value predates it',
  ],
  [
    'veloq-strength-set-rest',
    'Engine-read default rest between sets, new with the engine-owned setting, so no stored value predates it',
  ],
  [
    'veloq-strength-summary',
    'Engine-read upload preference: a strength upload keeps its summary unless this is "0"',
  ],
  [
    'apple_health.anchor',
    'Engine sync state for the Apple Health read: a wipe clears it and the next read starts over, so no stored value predates it',
  ],
  [
    'apple_health.oldest_workout',
    'Engine sync state for the Apple Health read: the oldest workout read, cleared with the anchor, so no stored value predates it',
  ],
  [
    'apple_health.wellness_nights_from',
    'Engine sync state for the Apple Health wellness read: the first night not yet read, a wipe clears it and the next read starts over, so no stored value predates it',
  ],
  [
    'apple_health.wellness_oldest',
    'Engine sync state for the Apple Health wellness read: the oldest reading per field, forgotten on a restart, so no stored value predates it',
  ],
  [
    '__install_id',
    "This install's id, written by the backup label: a record never carries it, so a restore never hands one phone another's id",
  ],
  [
    'apple_health.wellness_read_from',
    'Engine sync state for the Apple Health wellness read: a wipe clears it and the next read starts over, so no stored value predates it',
  ],
  [
    'apple_health.wellness_zones',
    'Engine sync state for the Apple Health wellness read: the zone each day read was cut by, kept out of a backup, so no stored value predates it',
  ],
  [
    'apple_health.wellness_enabled',
    'Engine-only Apple Health preference: the wellness read switch, added after settings moved to the engine, so no stored value predates it',
  ],
  [
    'health_connect_sync_state',
    'Engine sync state for the Health Connect read: a wipe clears it and the next read starts over, so no stored value predates it',
  ],
  [
    'health_connect.wellness_read_from',
    'Engine sync state for the Health Connect wellness read: a wipe clears it and the next read starts over, so no stored value predates it',
  ],
  ['__demo_library', 'Engine library marker: the demo fixtures are loaded, taken by a clear'],
  ['__detection_enabled', 'Engine-only detection preference'],
  ['__export_home_lat', 'Engine-only export privacy preference'],
  ['__export_home_lng', 'Engine-only export privacy preference'],
  ['__export_home_chosen', 'Engine-only export privacy preference'],
  ['__export_privacy_radius_m', 'Engine-only export privacy preference'],
  ['__export_privacy_last_radius_m', 'Engine-only export privacy preference'],
  ['oldest_activity_date', 'Demo library boundary'],
  ['sync.last_success_at', 'Engine sync history'],
  ['__last_auto_backup', 'Engine backup history'],
  ['__last_auto_backup_sealed', 'Engine backup history: whether the stamped record was sealed'],
  ['__backup_backend', 'Engine-only backup preference'],
  ['__auto_backup_enabled', 'Engine-only backup preference'],
  ['__plan_reminder', 'Plan reminder choice and time, carried by a record backup'],
  ['__plan_step_vibrate', 'Vibrate at each followed step, carried by a record backup'],
  ['__plan_on_watch', 'Plan on the watch switch, carried by a record backup'],
  [
    '__garmin_connector_enabled',
    'Engine library state: a Garmin key was connected, carried by a record backup',
  ],
  ['__last_backup_failure', 'Engine backup diagnostic'],
  [
    '__last_backup_failure_target',
    'Engine backup diagnostic: the target each failure was recorded against',
  ],
  [
    '__last_auto_backup_attempt',
    'Engine backup state: when a run last failed for good on every destination, so the schedule waits',
  ],
  [
    '__backup_superseded_objects',
    'Engine backup state: the object names each destination must still lose',
  ],
  ['__backup_owed_carriers', 'Engine backup state: the carriers still owed the last zip'],
  ['__backup_owed_asked', 'Engine backup state: which owed carriers a Back up now asked for'],
  ['__backup_waiting_on_key', 'Engine backup state: runs are held until the recovery key is saved'],
  [
    '__backup_key_id',
    'Engine backup state: the key id the keychain holds, so a keystore that lost the entry is told from one that never held it',
  ],
  [
    '__backup_uploaded_plain',
    'Engine backup state: the plain zip names this install uploaded, the only ones it may delete',
  ],
  ['__backup_object_carriers', 'Engine backup state: the carriers a run sends ride packs to'],
  ['__backup_owed_objects', 'Engine backup state: the ride packs each carrier is still owed'],
  [
    '__backup_retired_keys',
    'Engine backup state: key ids a recovery key change retired, with their destinations',
  ],
  ['__pack_restore_owed', 'Engine restore state: the ride packs a carrier still owes this restore'],
  ['__last_backup_by_destination', 'Engine backup history, per destination'],
  ['__backup_folder', 'Engine-only backup folder grant, bound to this device'],
  [
    '__backup_folder_identity',
    'Engine-only backup folder grant: the bookmark the folder was first held under, bound to this device',
  ],
  ['__backup_folder_name', 'Engine-only backup folder grant, bound to this device'],
  ['__backup_folder_on_phone', 'Engine-only backup folder grant, bound to this device'],
  ['__backup_folder_off', 'Engine-only device copy switch, bound to this device'],
  ['__backup_folder_on', 'Engine-only device copy choice: absent until the athlete turns it on'],
  [
    '__backup_folder_on_phone',
    'Engine-only judgement of where the held backup folder lives, bound to this device',
  ],
  ['__backup_icloud_enabled', 'Engine-only backup preference: the iCloud destination switch'],
  ['__platform_record_answered', 'Engine library restore marker'],
  ['__foreign_record_answered', 'Answer for another library’s sealed record on this phone'],
  [
    '__backup_icloud_notice_answered',
    'Engine-only backup state: the athlete answered the notice that backups left iCloud Drive',
  ],
  ['__section_health_check_done', 'Engine library health check stamp'],
  [
    '__pack_rides_released',
    "Engine library state: the athlete let a key's carrier rides go, taken by a clear and never carried by a backup",
  ],
  [
    'health_connect.wellness_read_types',
    "Engine sync state for the Health Connect wellness read: this install's grants, kept out of a backup, so no stored value predates it",
  ],
  [
    '__backup_icloud_app_data_checked',
    'Engine-only backup state: this install looked for the earlier iCloud app data once',
  ],
  ['__backup_copy_in_hand', 'Engine backup state: the copies this install holds in hand'],
  ['__backup_delete_anyway', 'Engine backup state: the deletions the athlete confirmed'],
  ['__backup_retirement_holds', 'Engine backup state: the retired key sets still held'],
  [
    'veloq-primary-sport-default',
    'Derived from the library and taken again from the next fitness read, never in AsyncStorage',
  ],
  [
    'veloq-tour-offer',
    'The tour offer record, first written after the migration, never in AsyncStorage',
  ],
  [
    'veloq-sections-changed-dismissed',
    'The sections-changed card answer, first written after the migration, never in AsyncStorage',
  ],
  [
    'watch_cable_offered',
    'Device-only mark that the watch import offer was posted, first written after the migration, so no stored value predates it',
  ],
  ['__settings_migrated', 'Migration completion marker'],
  ['veloq-terrain-override-cleanup-done', 'Migration completion marker'],
]);

// Call sites whose key is a parameter, each forwarding keys that are checked at their own callers.
const DYNAMIC_WRITERS = new Map([
  ['src/shared/storage/settingsStorage.ts:key', 'Dual-write helper forwards its callers'],
  [
    'src/shared/storage/migrateSettingsToSqlite.ts:key',
    'Migration iterates the preference inventory',
  ],
  [
    'src/shared/storage/migrateSettingsToSqlite.ts:sentinelKey',
    'Migration writes its completion marker',
  ],
  [
    'src/features/maps/stores/HeatmapPreferenceStore.ts:DETAIL_HEATMAP_KEYS[kind]',
    'One key per detail map kind, each listed in the preference inventory',
  ],
  [
    'src/features/maps/stores/HeatmapPreferenceStore.ts:DETAIL_CONTEXT_KEYS[layer][kind]',
    'One key per library layer and detail map kind, each listed in the preference inventory',
  ],
]);

const tree = treeView(ROOT, ['src']);

const sources = (dir) =>
  tree.files(dir, (rel) => !rel.split('/').includes('__tests__') && /\.tsx?$/.test(rel));

function stripCasts(node) {
  while (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

function preferenceKeys(file) {
  const source = ts.createSourceFile(file, tree.text(file), ts.ScriptTarget.Latest, true);
  const arrays = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.initializer) {
        arrays.set(decl.name.text, stripCasts(decl.initializer));
      }
    }
  }
  const keys = new Set();
  const collect = (node, seen) => {
    if (!ts.isArrayLiteralExpression(node)) return;
    for (const element of node.elements) {
      if (ts.isSpreadElement(element) && ts.isIdentifier(element.expression)) {
        const name = element.expression.text;
        if (!seen.has(name) && arrays.has(name))
          collect(arrays.get(name), new Set([...seen, name]));
      } else if (ts.isStringLiteralLike(element)) {
        keys.add(element.text);
      }
    }
  };
  if (arrays.has('PREFERENCE_KEYS'))
    collect(arrays.get('PREFERENCE_KEYS'), new Set(['PREFERENCE_KEYS']));
  return keys;
}

const files = sources(join(ROOT, 'src'));
// The one-key writers take the key first, the batch writer takes an object keyed by setting.
const KEY_WRITERS = ['setSetting', 'writeSettingNow'];
const BATCH_WRITER = 'writeSettingsNow';
const writers = files.filter((file) =>
  /\b(?:setSetting|writeSettingNow|writeSettingsNow)\b/.test(tree.text(file))
);
// The compiler reads the tree's own bytes, so it never opens the working copy.
const host = ts.createCompilerHost({}, true);
host.getSourceFile = (name, languageVersion) => {
  const text = tree.text(name);
  return text === undefined ? undefined : ts.createSourceFile(name, text, languageVersion, true);
};
host.fileExists = (name) => tree.has(name);
host.readFile = (name) => tree.text(name);
const program = ts.createProgram(writers, { noResolve: true, noLib: true }, host);
const checker = program.getTypeChecker();
const covered = new Set([...preferenceKeys(join(ROOT, MIGRATION)), ...ENGINE_ONLY_KEYS.keys()]);
const failures = [];

for (const file of writers) {
  const source = program.getSourceFile(file);
  const rel = relative(ROOT, file).split(sep).join('/');
  const check = (key) => {
    const site = `${rel}:${key.getText(source)}`;
    const type = checker.getTypeAtLocation(key);
    if (type.isStringLiteral()) {
      if (!covered.has(type.value)) failures.push(`${rel}: ${type.value}`);
    } else if (!DYNAMIC_WRITERS.has(site)) {
      failures.push(`${site} (unresolved key)`);
    }
  };
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const symbol = checker.getSymbolAtLocation(callee);
      const declared = symbol?.declarations?.find(ts.isImportSpecifier);
      const name = declared
        ? (declared.propertyName ?? declared.name).text
        : ts.isIdentifier(callee)
          ? callee.text
          : ts.isPropertyAccessExpression(callee)
            ? callee.name.text
            : null;
      const first = node.arguments[0];
      if (first && KEY_WRITERS.includes(name)) check(first);
      if (first && name === BATCH_WRITER) {
        if (!ts.isObjectLiteralExpression(first)) {
          failures.push(`${rel}:${first.getText(source)} (unresolved key)`);
        } else {
          for (const property of first.properties) {
            if (ts.isSpreadAssignment(property)) {
              // A spread's keys are the property names of its type, across every union member.
              const type = checker.getTypeAtLocation(property.expression);
              for (const member of type.isUnion() ? type.types : [type]) {
                for (const prop of member.getProperties()) {
                  if (!covered.has(prop.name)) failures.push(`${rel}: ${prop.name}`);
                }
              }
              continue;
            }
            const key = property.name;
            if (key && ts.isComputedPropertyName(key)) check(key.expression);
            else if (key && covered.has(key.text)) continue;
            else failures.push(`${rel}: ${property.getText(source)}`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

if (failures.length > 0) {
  console.error('setSetting keys the settings migration does not cover:');
  for (const failure of failures) console.error(`  ${failure}`);
  console.error(
    `Add the key to PREFERENCE_KEYS in ${MIGRATION}, or to ENGINE_ONLY_KEYS in scripts/lint-setting-keys.mjs with a reason.`
  );
  process.exit(1);
}
console.log(`lint-setting-keys: ${writers.length} writer files, every key covered`);
