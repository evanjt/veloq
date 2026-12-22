const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

/**
 * Expo config plugin that sets two SDK privacy defaults in the application's meta-data.
 *
 * Firebase Messaging starts when the app launches, before push is switched on, and asks Google
 * for an installation id and a token. `firebase_messaging_auto_init_enabled` set to false stops
 * that start. An explicit token request still works, so push on, or a linked browser, fetches the
 * token itself.
 *
 * `android.webkit.WebView.MetricsOptOut` set to true opts the app's WebViews out of Google's
 * metrics collection. Safe Browsing is not set here, since Google advises keeping it on.
 */

const BASE_SDK_METADATA = [
  ['firebase_messaging_auto_init_enabled', 'false'],
  ['android.webkit.WebView.MetricsOptOut', 'true'],
];

/** Set each entry on the application, replacing a value a previous prebuild wrote. */
function configureManifest(mainApplication) {
  for (const [name, value] of BASE_SDK_METADATA) {
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(mainApplication, name, value);
  }
  return mainApplication;
}

function withAndroidSdkPrivacy(config) {
  return withAndroidManifest(config, async (mod) => {
    configureManifest(AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults));
    return mod;
  });
}

module.exports = withAndroidSdkPrivacy;
module.exports.BASE_SDK_METADATA = BASE_SDK_METADATA;
module.exports.configureManifest = configureManifest;
