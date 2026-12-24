/**
 * Scenario: the Apple Health capability, the VeloqHealth module and the read
 * purpose string are in the iOS build exactly when the Apple Health source is
 * available. While it is held, the build would declare HealthKit and link a
 * module no screen reaches, a capability the app does not use.
 * Expected behaviour: the app config, the autolinking exclusion and Info.plist
 * all follow APPLE_HEALTH_AVAILABLE, and the plugin still keeps an access list
 * it is given.
 */

import fs from 'fs';
import path from 'path';

import { APPLE_HEALTH_AVAILABLE } from '@/features/health/lib/appleHealthAvailable';

const ROOT = path.join(__dirname, '../../..');
const CAPABILITY_PLUGIN = './src/plugins/with-ios-health';
const HEALTHKIT = 'com.apple.developer.healthkit';
const HEALTHKIT_ACCESS = 'com.apple.developer.healthkit.access';

type Config = { entitlements?: Record<string, unknown> };
type Mod = { modResults: Record<string, unknown> };

jest.mock('expo/config-plugins', () => ({
  ...jest.requireActual('expo/config-plugins'),
  withEntitlementsPlist: (config: Config, action: (mod: Mod) => Mod) => {
    config.entitlements = action({ modResults: config.entitlements ?? {} }).modResults;
    return config;
  },
}));

const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).expo;

function pluginNames(): string[] {
  return (app.plugins as unknown[]).map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin));
}

function appEntitlements(): Record<string, unknown> {
  let config: Config = { entitlements: {} };
  for (const name of pluginNames()) {
    if (name !== CAPABILITY_PLUGIN) continue;
    config = require(path.join(ROOT, name))(config);
  }
  return config.entitlements ?? {};
}

describe('Apple Health in the app config', () => {
  it('declares the HealthKit capability exactly when Apple Health is available', () => {
    expect(HEALTHKIT in appEntitlements()).toBe(APPLE_HEALTH_AVAILABLE);
  });

  it('grants no clinical record access once the capability is declared', () => {
    expect(appEntitlements()[HEALTHKIT_ACCESS]).toEqual(APPLE_HEALTH_AVAILABLE ? [] : undefined);
  });

  it('lists the capability plugin exactly when Apple Health is available', () => {
    expect(pluginNames().includes(CAPABILITY_PLUGIN)).toBe(APPLE_HEALTH_AVAILABLE);
  });

  it('leaves the VeloqHealth module out of Expo autolinking while Apple Health is off', () => {
    const excluded: string[] = require('../../../package.json').expo?.autolinking?.exclude ?? [];
    expect(excluded.includes('veloq-health')).toBe(!APPLE_HEALTH_AVAILABLE);
  });

  it('states a read purpose in Info.plist exactly when Apple Health is available', () => {
    const strings = require(path.join(ROOT, 'src/plugins/nativeStrings.js'));
    const plist = strings.infoPlistFallback('en-AU');
    expect('NSHealthShareUsageDescription' in plist).toBe(APPLE_HEALTH_AVAILABLE);
  });

  it('states no update purpose, since the app writes nothing to Apple Health', () => {
    const strings = require(path.join(ROOT, 'src/plugins/nativeStrings.js'));
    expect('NSHealthUpdateUsageDescription' in strings.infoPlistFallback('en-AU')).toBe(false);
  });

  describe('what the read list says in words', () => {
    /**
     * Scenario: the Swift reader asks Apple Health for a reading the App Review notes or the
     * published privacy page never mention.
     * Expected behaviour: each reading the reader asks for is named in the App Review notes and
     * in the Apple Health sentence of the privacy page, in every language the page holds.
     */
    const swift = fs.readFileSync(
      path.join(ROOT, 'modules/veloq-health/ios/HealthWellnessReader.swift'),
      'utf8'
    );
    const readList = /static var readTypes[^{]*\{\s*\[([^\]]*)\]/
      .exec(swift)![1]!
      .split(',')
      .map((name) => name.trim());
    const WORDS: Record<string, RegExp> = {
      restingHeartRate: /resting heart rate/,
      heartRateVariability: /heart rate variability/,
      bodyMass: /body weight/,
      sleep: /sleep/,
      stepCount: /steps/,
    };
    const page = fs.readFileSync(path.join(ROOT, 'site/static/privacy/index.html'), 'utf8');
    const permissions = [...page.matchAll(/"permissions\.health": "([^"]*)"/g)].map((m) => m[1]!);
    const content = [...page.matchAll(/"health\.content": "([^"]*)"/g)].map((m) => m[1]!);

    it('names every reading in the swift list in the words below', () => {
      expect(readList.sort()).toEqual(Object.keys(WORDS).sort());
    });

    it('names every reading in the App Review notes', () => {
      const notes = fs.readFileSync(
        path.join(ROOT, 'config/fastlane/apple-health-declaration.txt'),
        'utf8'
      );
      const flat = notes.replace(/\s+/g, ' ');
      const reviewNotes = flat.slice(flat.indexOf('## App Review notes'));
      const dataTypes = flat.slice(flat.indexOf('- Data type:'), flat.indexOf('- Purpose:'));
      for (const name of readList) {
        expect(reviewNotes).toMatch(WORDS[name]!);
        expect(dataTypes).toMatch(WORDS[name]!);
      }
    });

    it('names every reading in the English permission sentence of the privacy page', () => {
      expect(permissions).toHaveLength(3);
      for (const name of readList) expect(permissions[0]).toMatch(WORDS[name]!);
    });

    it('names steps for Apple Health in each language of the privacy page', () => {
      expect(content).toHaveLength(3);
      const steps = [/steps/, /pasos/, /\bpas\b/];
      permissions.forEach((text, i) => expect(text).toMatch(steps[i]!));
      content.forEach((text, i) => expect(text).toMatch(steps[i]!));
    });

    it('keeps steps out of the Health Connect sentence', () => {
      for (const text of content) {
        const health = text.split(/\.\s/).filter((sentence) => /Health Connect/.test(sentence));
        for (const sentence of health) expect(sentence).not.toMatch(/steps|pasos|\bpas\b/);
      }
    });
  });
});
