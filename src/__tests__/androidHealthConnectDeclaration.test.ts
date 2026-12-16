/**
 * Scenario: every Health Connect permission the release manifest declares has
 * console text in the declaration file, and the file names no other permission.
 * Expected behaviour: the two sets are equal, and each entry has a body.
 */

import fs from 'fs';
import path from 'path';

import { HEALTH_CONNECT_PERMISSIONS as READ_REQUEST } from '@/features/health/lib/healthConnectPlatform';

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
    const permissionOf: Record<string, string[]> = {
      ExerciseSession: ['READ_EXERCISE', 'READ_EXERCISE_ROUTES'],
      HeartRate: ['READ_HEART_RATE'],
      Power: ['READ_POWER'],
      Speed: ['READ_SPEED'],
      CyclingPedalingCadence: ['READ_CYCLING_PEDALING_CADENCE'],
      StepsCadence: ['READ_STEPS_CADENCE'],
      Distance: ['READ_DISTANCE'],
      ElevationGained: ['READ_ELEVATION_GAINED'],
      RestingHeartRate: ['READ_RESTING_HEART_RATE'],
      HeartRateVariabilityRmssd: ['READ_HEART_RATE_VARIABILITY'],
      SleepSession: ['READ_SLEEP'],
      Weight: ['READ_WEIGHT'],
      ReadHealthDataHistory: ['READ_HEALTH_DATA_HISTORY'],
    };
    const needed = READ_REQUEST.flatMap((request) => permissionOf[request.recordType]).map(
      (name) => `${PERMISSION_PREFIX}${name}`
    );
    expect(needed.filter((name) => !declared.includes(name))).toEqual([]);
  });
});
