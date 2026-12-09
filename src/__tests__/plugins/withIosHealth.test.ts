/**
 * Scenario: the Apple Health reader runs only in an app that holds the
 * HealthKit capability and states why it reads; without the entitlement every
 * query is refused, and without the read purpose string iOS aborts the app the
 * moment it asks.
 *
 * Expected behaviour: the plugins app.json lists grant the HealthKit
 * entitlement with no clinical access, and Info.plist carries both health
 * purpose strings.
 */

import fs from 'fs';
import path from 'path';

const ROOT = path.join(__dirname, '../../..');

type Config = { entitlements?: Record<string, unknown> };
type Mod = { modResults: Record<string, unknown> };

jest.mock('expo/config-plugins', () => ({
  ...jest.requireActual('expo/config-plugins'),
  withEntitlementsPlist: (config: Config, action: (mod: Mod) => Mod) => {
    config.entitlements = action({ modResults: config.entitlements ?? {} }).modResults;
    return config;
  },
}));

function appEntitlements(): Record<string, unknown> {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  let config: Config = { entitlements: {} };
  for (const entry of app.expo.plugins) {
    const name = Array.isArray(entry) ? entry[0] : entry;
    if (name !== './src/plugins/with-ios-health') continue;
    config = require(path.join(ROOT, name))(config);
  }
  return config.entitlements ?? {};
}

describe('Apple Health capability', () => {
  it('grants the HealthKit entitlement with no clinical record access', () => {
    const entitlements = appEntitlements();
    expect(entitlements['com.apple.developer.healthkit']).toBe(true);
    expect(entitlements['com.apple.developer.healthkit.access']).toEqual([]);
  });

  vaultIt('keeps an access list the config already holds', () => {
    const plugin = require(path.join(ROOT, 'src/plugins/with-ios-health'));
    const config = plugin({
      entitlements: { 'com.apple.developer.healthkit.access': ['health-records'] },
    });
    expect(config.entitlements['com.apple.developer.healthkit.access']).toEqual(['health-records']);
  });

  it('states a purpose for reading and for writing in Info.plist', () => {
    const strings = require(path.join(ROOT, 'src/plugins/nativeStrings.js'));
    const plist = strings.infoPlistFallback('en-AU');
    for (const key of ['NSHealthShareUsageDescription', 'NSHealthUpdateUsageDescription']) {
      expect(String(plist[key] ?? '').trim()).not.toBe('');
    }
  });
});
