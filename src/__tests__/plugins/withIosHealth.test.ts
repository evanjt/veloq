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

  vaultIt('keeps an access list the config already holds', () => {
    const plugin = require(path.join(ROOT, CAPABILITY_PLUGIN));
    const config = plugin({
      entitlements: { [HEALTHKIT_ACCESS]: ['health-records'] },
    });
    expect(config.entitlements[HEALTHKIT_ACCESS]).toEqual(['health-records']);
  });
});
