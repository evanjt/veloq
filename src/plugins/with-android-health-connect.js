const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Expo config plugin that declares the Health Connect read permissions in the
 * Android manifest, so Play sees each one and asks for its declared use.
 *
 * The list is the read-only slice the source requests (the record types in
 * `healthConnectPlatform.ts`), the cadence records that slice asks for, and the
 * wellness types the athlete can turn on for the source. Each is a
 * `uses-permission` entry, and each entry needs its console text in
 * `config/fastlane/health-connect-declaration.txt`, which the test beside this
 * plugin keeps in step with this list. Background reads are not
 * declared: the first slice reads in the foreground only.
 *
 * Health Connect reads a permission only when the manifest declares it, so a
 * permission missing here is refused at request time rather than shown.
 */

const HEALTH_CONNECT_PERMISSIONS = [
  'android.permission.health.READ_EXERCISE',
  'android.permission.health.READ_EXERCISE_ROUTES',
  'android.permission.health.READ_HEART_RATE',
  'android.permission.health.READ_POWER',
  'android.permission.health.READ_SPEED',
  'android.permission.health.READ_DISTANCE',
  'android.permission.health.READ_ELEVATION_GAINED',
  'android.permission.health.READ_HEALTH_DATA_HISTORY',
  'android.permission.health.READ_RESTING_HEART_RATE',
  'android.permission.health.READ_HEART_RATE_VARIABILITY',
  'android.permission.health.READ_SLEEP',
  'android.permission.health.READ_WEIGHT',
  'android.permission.health.READ_CYCLING_PEDALING_CADENCE',
  'android.permission.health.READ_STEPS_CADENCE',
];

/** Add each declared permission to a parsed AndroidManifest, once, in place. */
function configureManifest(androidManifest) {
  const manifest = androidManifest.manifest;
  const permissions = manifest['uses-permission'] ?? [];
  const present = new Set(permissions.map((entry) => entry.$['android:name']));

  for (const name of HEALTH_CONNECT_PERMISSIONS) {
    if (!present.has(name)) {
      permissions.push({ $: { 'android:name': name } });
      present.add(name);
    }
  }
  manifest['uses-permission'] = permissions;

  return androidManifest;
}

function withAndroidHealthConnect(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults = configureManifest(mod.modResults);
    return mod;
  });
}

module.exports = withAndroidHealthConnect;
module.exports.HEALTH_CONNECT_PERMISSIONS = HEALTH_CONNECT_PERMISSIONS;
module.exports.configureManifest = configureManifest;
