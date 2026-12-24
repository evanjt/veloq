const { withAndroidManifest, withInfoPlist, AndroidConfig } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Expo config plugin that lets a release build carry plain http to a WebDAV
 * server the athlete hosts, wherever it is.
 *
 * The app's address check (`webdavUrlProblem`) accepts http to any host and
 * the form warns about it, so each platform's transport has to carry http to
 * any host, or the form saves an address every backup then fails against. The
 * app's own services stay on https.
 *
 * Android blocks cleartext from API 28 unless the manifest allows it, so the
 * base config permits cleartext and the app's own services are pinned back to
 * https.
 *
 * Android also trusts only the system's certificate authorities from API 24, so
 * a server at home signed by an authority the athlete installed on the phone
 * fails over https and works over http, which sends the server password in the
 * clear. The base config trusts the athlete's authorities as well. The fixed
 * hosts the platform stack calls keep the system's alone, so an authority a
 * managed phone installs cannot read the app's own traffic.
 *
 * iOS App Transport Security allows arbitrary loads, and the same fixed hosts
 * get an exception domain that keeps insecure http off.
 */

const NETWORK_SECURITY_CONFIG = 'veloq_network_security_config';

/**
 * Every fixed host the platform's network stack calls: the app's own services,
 * Google Drive and the push token service. Each stays on https and trusts the
 * system's authorities only, on both platforms.
 */
const FIXED_DOMAINS = ['intervals.icu', 'veloq.fit', 'googleapis.com', 'exp.host'];

const NETWORK_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Veloq network security config: plain http and the athlete's own authorities everywhere but the fixed hosts -->
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
  <domain-config cleartextTrafficPermitted="false">
${FIXED_DOMAINS.map((domain) => `    <domain includeSubdomains="true">${domain}</domain>`).join('\n')}
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </domain-config>
</network-security-config>
`;

/** Point the application at the network security config. */
function configureManifest(mainApplication) {
  mainApplication.$['android:networkSecurityConfig'] = `@xml/${NETWORK_SECURITY_CONFIG}`;
}

/** Write the network security config into an `res/xml` directory, creating it if needed. */
function writeNetworkSecurityConfig(resDir) {
  fs.mkdirSync(resDir, { recursive: true });
  fs.writeFileSync(path.join(resDir, `${NETWORK_SECURITY_CONFIG}.xml`), NETWORK_SECURITY_XML);
}

/**
 * Allow plain http in an ATS dictionary, with the app's own services kept on
 * https and every other setting kept.
 */
function withPlainHttpAllowed(ats = {}) {
  const exceptions = { ...(ats.NSExceptionDomains ?? {}) };
  for (const domain of FIXED_DOMAINS) {
    exceptions[domain] = {
      ...(exceptions[domain] ?? {}),
      NSIncludesSubdomains: true,
      NSExceptionAllowsInsecureHTTPLoads: false,
    };
  }
  return {
    ...ats,
    NSAllowsArbitraryLoads: true,
    NSExceptionDomains: exceptions,
  };
}

function withPlainHttpTransport(config) {
  config = withAndroidManifest(config, async (mod) => {
    writeNetworkSecurityConfig(
      path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml')
    );
    configureManifest(AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults));
    return mod;
  });

  config = withInfoPlist(config, (mod) => {
    mod.modResults.NSAppTransportSecurity = withPlainHttpAllowed(
      mod.modResults.NSAppTransportSecurity
    );
    return mod;
  });

  return config;
}

module.exports = withPlainHttpTransport;
module.exports.NETWORK_SECURITY_XML = NETWORK_SECURITY_XML;
module.exports.configureManifest = configureManifest;
module.exports.writeNetworkSecurityConfig = writeNetworkSecurityConfig;
module.exports.withPlainHttpAllowed = withPlainHttpAllowed;
