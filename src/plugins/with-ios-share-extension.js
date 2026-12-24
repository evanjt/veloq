const plist = require('@expo/plist').default;
const { withXcodeProject } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Puts the app's own view controller into the iOS share extension that
 * expo-sharing adds, in place of the one expo-sharing writes.
 *
 * expo-sharing copies each shared file to the App Group root under the name it
 * arrived with, deleting any file already there of that name. That root holds
 * the library and the widget snapshot, so a shared file named like one of them
 * would replace it. The tracked controller in `share/ios/` copies each file
 * into a folder of its own instead, from the system's file representation so a
 * large zip is never read into the extension's memory, and writes the payload
 * expo-sharing's app side reads.
 *
 * expo-sharing writes its files in a dangerous mod. Every dangerous mod runs
 * before any Xcode project mod, so the copy is made here and lands after it,
 * whatever order the plugins are listed in. The Xcode target is another matter:
 * expo-sharing adds it in a project mod, so this plugin is listed before it.
 * The file keeps expo-sharing's name,
 * which is the one its Xcode target compiles.
 *
 * The share sheet labels the extension with its display name, which expo-sharing
 * leaves as the target's name, so it is given the app's name here.
 */

/** The extension target expo-sharing adds. */
const TARGET = 'expo-sharing-extension';
const CONTROLLER = 'ShareIntoViewController.swift';
const SOURCE = path.join('share', 'ios', CONTROLLER);
const MANIFEST = 'PrivacyInfo.xcprivacy';

/**
 * Replace the controller expo-sharing wrote and name the extension `appName`. A
 * target with no controller means expo-sharing changed how it lays the
 * extension out, and the build would otherwise ship its copy, so that is
 * refused.
 */
function installShareController(projectRoot, platformProjectRoot, appName) {
  const target = path.join(platformProjectRoot, TARGET, CONTROLLER);
  if (!fs.existsSync(target)) {
    throw new Error(
      `with-ios-share-extension: ${path.relative(projectRoot, target)} was not written by expo-sharing`
    );
  }
  fs.copyFileSync(path.join(projectRoot, SOURCE), target);
  // The extension is its own bundle, so it carries the manifest for the required reason API its
  // controller calls.
  fs.copyFileSync(
    path.join(projectRoot, 'share', 'ios', MANIFEST),
    path.join(platformProjectRoot, TARGET, MANIFEST)
  );

  const infoPlistPath = path.join(platformProjectRoot, TARGET, 'Info.plist');
  const infoPlist = plist.parse(fs.readFileSync(infoPlistPath, 'utf8'));
  infoPlist.CFBundleDisplayName = appName;
  fs.writeFileSync(infoPlistPath, plist.build(infoPlist));
}

function withIosShareExtension(config) {
  return withXcodeProject(config, (mod) => {
    installShareController(
      mod.modRequest.projectRoot,
      mod.modRequest.platformProjectRoot,
      mod.name
    );
    installManifestResource(mod.modResults);
    return mod;
  });
}

/**
 * Have the extension's own target copy the privacy manifest as a resource, since the manifest is
 * only read from the bundle. expo-sharing adds the target in an Xcode project mod, and a mod runs
 * after the ones of the plugins listed after it, so this plugin is listed before expo-sharing. A
 * project with no such target means the order changed, and the build would otherwise ship the
 * extension with no manifest, so that is refused.
 */
function installManifestResource(proj) {
  const { addMissingResources, targetUuidByName } = require('./with-ios-widget');
  const targetUuid = targetUuidByName(proj, TARGET);
  if (!targetUuid) {
    throw new Error(
      `with-ios-share-extension: the ${TARGET} target is missing, so it cannot copy ${MANIFEST}. List this plugin before expo-sharing.`
    );
  }
  addMissingResources(proj, targetUuid, [MANIFEST], TARGET, 'text.xml');
}

module.exports = withIosShareExtension;
module.exports.installShareController = installShareController;
module.exports.installManifestResource = installManifestResource;
