const { withEntitlementsPlist } = require('expo/config-plugins');

/**
 * Expo config plugin that grants the app the HealthKit capability, so the
 * `VeloqHealth` module can read workouts, their routes and their series from
 * Apple Health.
 *
 * Only the main app carries it. The read is read-only and asks for no
 * clinical records, so the access list stays empty. A simulator build keeps
 * these entitlements in the binary's `__TEXT,__entitlements` section, which
 * Xcode writes from this file; without them the health store refuses every
 * query. The purpose strings the sheet shows come from the locale bundles,
 * through `nativeStrings.js`.
 */

const HEALTHKIT = 'com.apple.developer.healthkit';
const HEALTHKIT_ACCESS = 'com.apple.developer.healthkit.access';

module.exports = function withIosHealth(config) {
  return withEntitlementsPlist(config, (mod) => {
    mod.modResults[HEALTHKIT] = true;
    if (!Array.isArray(mod.modResults[HEALTHKIT_ACCESS])) {
      mod.modResults[HEALTHKIT_ACCESS] = [];
    }
    return mod;
  });
};
