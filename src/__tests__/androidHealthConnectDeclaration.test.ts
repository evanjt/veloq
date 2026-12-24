/**
 * Scenario: every health permission or capability a release build declares has
 * console text in its store declaration file, and the file names no other.
 * Expected behaviour: the two sets are equal, and each entry has a body.
 */

import fs from 'fs';
import path from 'path';

import {
  HEALTH_CONNECT_PERMISSIONS as READ_REQUEST,
  SESSION_SERIES,
} from '@/features/health/lib/healthConnectPlatform';
import { WELLNESS_TYPES } from '@/features/health/lib/healthConnectSync';

type Config = { entitlements?: Record<string, unknown> };
type Mod = { modResults: Record<string, unknown> };

jest.mock('expo/config-plugins', () => ({
  ...jest.requireActual('expo/config-plugins'),
  withEntitlementsPlist: (config: Config, action: (mod: Mod) => Mod) => {
    config.entitlements = action({ modResults: config.entitlements ?? {} }).modResults;
    return config;
  },
}));

const healthPlugin = require('@/../src/plugins/with-android-health-connect.js');

const DECLARATION_FILE = path.resolve(
  __dirname,
  '../../config/fastlane/health-connect-declaration.txt'
);

const PERMISSION_PREFIX = 'android.permission.health.';

function declaredInFile(text: string): Map<string, string> {
  const sections = new Map<string, string>();
  let current: string | null = null;
  for (const line of text.split('\n')) {
    const heading = /^##\s+(\S+)\s*$/.exec(line);
    if (heading) {
      current = heading[1];
      sections.set(current, '');
      continue;
    }
    if (current !== null) {
      sections.set(current, `${sections.get(current)}${line}\n`);
    }
  }
  return new Map([...sections].filter(([name]) => name.startsWith(PERMISSION_PREFIX)));
}

function manifestWith(permissions: string[]) {
  return {
    manifest: {
      'uses-permission': permissions.map((name) => ({ $: { 'android:name': name } })),
    },
  };
}

function permissionNames(manifest: { manifest: Record<string, unknown> }): string[] {
  const entries = (manifest.manifest['uses-permission'] ?? []) as {
    $: { 'android:name': string };
  }[];
  return entries.map((entry) => entry.$['android:name']);
}

describe('the device linking sheet on Android', () => {
  it('names steps only when the Health Connect request asks for them', () => {
    const bundle = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../i18n/locales/en-GB.json'), 'utf8')
    ) as { remoteLink: { scopeHealthAndroid: string } };
    const namesSteps = /\bsteps\b/i.test(bundle.remoteLink.scopeHealthAndroid);
    const asked = READ_REQUEST.some((permission) => permission.recordType === 'Steps');
    expect(namesSteps).toBe(asked);
  });
});

describe('Health Connect permission declaration', () => {
  const text = fs.readFileSync(DECLARATION_FILE, 'utf8');
  const sections = declaredInFile(text);
  const declared: string[] = healthPlugin.HEALTH_CONNECT_PERMISSIONS;

  it('gives console text for every permission the plugin declares', () => {
    expect([...sections.keys()].sort()).toEqual([...declared].sort());
  });

  it('gives each permission a non-empty body', () => {
    for (const [name, body] of sections) {
      expect({ name, empty: body.trim() === '' }).toEqual({ name, empty: false });
    }
  });

  it('requests only record types a reader asks for', () => {
    // ReadHealthDataHistory is not a record type. It is the grant the history reads need.
    const read = new Set([
      'ExerciseSession',
      'ReadHealthDataHistory',
      ...SESSION_SERIES,
      ...WELLNESS_TYPES,
    ]);
    const requested = READ_REQUEST.map((request) => request.recordType);
    expect(requested.filter((recordType) => !read.has(recordType))).toEqual([]);
  });

  it('adds every declared permission to a manifest that has none', () => {
    const manifest = manifestWith([]);
    const configured = healthPlugin.configureManifest(manifest);
    expect([...permissionNames(configured)].sort()).toEqual([...declared].sort());
  });

  it('keeps existing permissions and does not duplicate on a second run', () => {
    const existing = 'android.permission.INTERNET';
    const once = healthPlugin.configureManifest(manifestWith([existing]));
    const twice = healthPlugin.configureManifest(once);
    const names = permissionNames(twice);
    expect(names).toContain(existing);
    expect(names.length).toBe(declared.length + 1);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('Health Connect in the app config', () => {
  const app = require('../../app.json').expo;
  const reactNativeConfig = require('../../react-native.config.js');
  const HEALTH_CONNECT_PLUGINS = [
    'react-native-health-connect',
    './src/plugins/with-android-health-connect',
  ];
  const declared: string[] = healthPlugin.HEALTH_CONNECT_PERMISSIONS;

  it('builds for the Android 9 minimum, API 28', () => {
    const [, buildProperties] = (app.plugins as unknown[]).find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
    ) as [string, { android: { minSdkVersion: number } }];
    expect(buildProperties.android.minSdkVersion).toBe(28);
  });

  it('links the library into the Android build through React Native autolinking', () => {
    expect(reactNativeConfig.dependencies['react-native-health-connect']).toBeUndefined();
  });

  it('keeps the library out of Expo autolinking exclusions', () => {
    const excluded: string[] = require('../../package.json').expo?.autolinking?.exclude ?? [];
    expect(excluded).not.toContain('react-native-health-connect');
  });

  it('lists both Health Connect plugins, so the build adds the permissions and the library', () => {
    const named = (app.plugins as unknown[]).map((plugin) =>
      Array.isArray(plugin) ? plugin[0] : plugin
    );
    expect(named.filter((name) => HEALTH_CONNECT_PLUGINS.includes(name as string)).sort()).toEqual(
      [...HEALTH_CONNECT_PLUGINS].sort()
    );
  });

  it('requests in app.json exactly the Health Connect permissions the plugin declares', () => {
    const requested = (app.android.permissions as string[]).filter((name) =>
      name.startsWith(PERMISSION_PREFIX)
    );
    expect([...requested].sort()).toEqual([...declared].sort());
  });

  it('declares a permission for every record type the read asks for', () => {
    const needed = neededPermissions();
    expect(needed.filter((name) => !declared.includes(name))).toEqual([]);
  });

  it('declares no permission that no record type the read asks for is enforced by', () => {
    const needed = neededPermissions();
    expect(declared.filter((name) => !needed.includes(name))).toEqual([]);
  });
});

/**
 * The permission the platform checks before it returns each record type.
 * Pedalling cadence is guarded by the exercise permission, not by a cadence one.
 */
const PERMISSION_ENFORCED_FOR: Record<string, string[]> = {
  ExerciseSession: ['READ_EXERCISE', 'READ_EXERCISE_ROUTES'],
  HeartRate: ['READ_HEART_RATE'],
  Power: ['READ_POWER'],
  Speed: ['READ_SPEED'],
  CyclingPedalingCadence: ['READ_EXERCISE'],
  StepsCadence: ['READ_STEPS'],
  Distance: ['READ_DISTANCE'],
  RestingHeartRate: ['READ_RESTING_HEART_RATE'],
  HeartRateVariabilityRmssd: ['READ_HEART_RATE_VARIABILITY'],
  SleepSession: ['READ_SLEEP'],
  Weight: ['READ_WEIGHT'],
  ReadHealthDataHistory: ['READ_HEALTH_DATA_HISTORY'],
};

function neededPermissions(): string[] {
  return READ_REQUEST.flatMap((request) => {
    const enforced = PERMISSION_ENFORCED_FOR[request.recordType];
    if (!enforced) throw new Error(`no enforced permission for ${request.recordType}`);
    return enforced;
  }).map((name) => `${PERMISSION_PREFIX}${name}`);
}

const ROOT = path.join(__dirname, '../..');
const CAPABILITY_PLUGIN = './src/plugins/with-ios-health';
const APPLE_DECLARATION_FILE = path.join(ROOT, 'config/fastlane/apple-health-declaration.txt');
const KEY_HEADING = /^(com\.apple\.|NS)/;

/** Each `## heading` of the declaration file, with the text under it. */
function appleDeclarationSections(): Map<string, string> {
  const sections = new Map<string, string>();
  let current: string | null = null;
  for (const line of fs.readFileSync(APPLE_DECLARATION_FILE, 'utf8').split('\n')) {
    const heading = /^##\s+(\S.*?)\s*$/.exec(line);
    if (heading) {
      current = heading[1] ?? null;
      sections.set(current ?? '', '');
    } else if (current !== null) {
      sections.set(current, `${sections.get(current)}${line}\n`);
    }
  }
  return sections;
}

describe('Apple Health declaration for the store consoles', () => {
  it('names every capability and Info.plist key the build declares, and no other', () => {
    const plugin = require(path.join(ROOT, CAPABILITY_PLUGIN));
    const strings = require(path.join(ROOT, 'src/plugins/nativeStrings.js'));
    const infoKeys: string[] = strings.INFO_PLIST_STRINGS.map(
      (entry: { key: string }) => entry.key
    );
    const declared = [
      ...Object.keys(plugin({ entitlements: {} }).entitlements),
      ...infoKeys.filter((key) => key.startsWith('NSHealth')),
    ].sort();
    const named = [...appleDeclarationSections().keys()]
      .filter((heading) => KEY_HEADING.test(heading))
      .sort();
    expect(named).toEqual(declared);
  });

  it('gives the read purpose the same words the athlete reads in the app', () => {
    const copy = require(path.join(ROOT, 'src/i18n/locales/en-GB.json')).permissions.healthShare;
    expect(appleDeclarationSections().get('NSHealthShareUsageDescription')?.trim()).toBe(copy);
  });
});
