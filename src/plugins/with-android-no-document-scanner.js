const { withGradleProperties, AndroidConfig } = require('expo/config-plugins');

/**
 * expo-camera links Google's ML Kit document scanner unless this Gradle property is false. ML Kit
 * sends diagnostics and a per-installation id to Google, and Veloq never scans documents. The
 * barcode half is switched off by the `barcodeScannerEnabled` option on the `expo-camera` plugin.
 */
const DOCUMENT_SCANNER_KEY = 'expo.camera.document-scanner-enabled';

function withAndroidNoDocumentScanner(config) {
  return withGradleProperties(config, (mod) => {
    mod.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(
      mod.modResults,
      DOCUMENT_SCANNER_KEY,
      'false'
    );
    return mod;
  });
}

module.exports = withAndroidNoDocumentScanner;
module.exports.DOCUMENT_SCANNER_KEY = DOCUMENT_SCANNER_KEY;
