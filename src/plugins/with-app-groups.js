const { withEntitlementsPlist } = require('expo/config-plugins');

/**
 * Expo config plugin that enables the App Group shared container.
 *
 * The home-screen widget runs in a separate process and reads a snapshot file the
 * main app writes. An App Group is the shared sandbox both sides use. This is the
 * only new iOS capability the widget needs - no user-facing permission, no runtime
 * prompt. Automatic signing (Xcode / EAS) registers the group at build time.
 *
 * The id is FIXED (`group.com.veloq.app`) for every variant. App Groups are shared containers keyed
 * by group id, not by bundle id, so dev (`com.veloq.app.dev`) and production
 * (`com.veloq.app`) share one container, `routes.db` included. The two identities are
 * not installed side by side on one iPhone, and the move into the group sets aside
 * rather than overwrites a library it finds there. One group id means one
 * capability to register on the Apple Developer portal and one path the widget reads.
 *
 * The widget and push extension targets declare the SAME group in their own
 * entitlements, tracked beside their sources in `widget/ios/VeloqWidget/` and
 * `push/ios/VeloqPushExtension/` and copied into the generated project by their plugins.
 */

const APP_GROUP = 'group.com.veloq.app';

module.exports = function withAppGroups(config) {
  return withEntitlementsPlist(config, (mod) => {
    const key = 'com.apple.security.application-groups';
    const existing = Array.isArray(mod.modResults[key]) ? mod.modResults[key] : [];
    if (!existing.includes(APP_GROUP)) {
      mod.modResults[key] = [...existing, APP_GROUP];
    }
    // A file nobody marked still opens in a push or a recording on a locked phone.
    mod.modResults['com.apple.developer.default-data-protection'] =
      'NSFileProtectionCompleteUntilFirstUserAuthentication';
    return mod;
  });
};
