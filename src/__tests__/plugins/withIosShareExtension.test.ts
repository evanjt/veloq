/**
 * Scenario: prebuild writes the iOS share extension. The stock controller copies a shared file
 * to the App Group root, where the library lives, deleting any file there of the same name.
 *
 * Expected behaviour: the app's own controller replaces the stock one in the extension's target,
 * the share sheet names the extension as the app, and a prebuild where the stock one is missing
 * stops rather than shipping an unknown controller.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import plist from '@expo/plist';

const projectRoot = path.join(__dirname, '../../..');
const { installShareController } = require('../../plugins/with-ios-share-extension');

let platformRoot: string;
beforeEach(() => {
  platformRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'share-extension-'));
});
afterEach(() => fs.rmSync(platformRoot, { recursive: true, force: true }));

function writeStockExtension(): { controller: string; infoPlist: string } {
  const dir = path.join(platformRoot, 'expo-sharing-extension');
  fs.mkdirSync(dir, { recursive: true });
  const controller = path.join(dir, 'ShareIntoViewController.swift');
  const infoPlist = path.join(dir, 'Info.plist');
  fs.writeFileSync(controller, '// the stock controller\n');
  fs.writeFileSync(
    infoPlist,
    plist.build({ CFBundleDisplayName: '$(PRODUCT_NAME)', AppGroupId: 'group.example.app' })
  );
  return { controller, infoPlist };
}

it('puts the tracked controller in place of the one expo-sharing wrote', () => {
  const { controller } = writeStockExtension();

  installShareController(projectRoot, platformRoot, 'Example Dev');

  expect(fs.readFileSync(controller, 'utf8')).toBe(
    fs.readFileSync(path.join(projectRoot, 'share/ios/ShareIntoViewController.swift'), 'utf8')
  );
});

it('names the extension in the share sheet as the app, keeping the rest of its Info.plist', () => {
  const { infoPlist } = writeStockExtension();

  installShareController(projectRoot, platformRoot, 'Example Dev');

  const written = plist.parse(fs.readFileSync(infoPlist, 'utf8'));
  expect(written.CFBundleDisplayName).toBe('Example Dev');
  expect(written.AppGroupId).toBe('group.example.app');
});

it('refuses a prebuild in which expo-sharing wrote no controller', () => {
  expect(() => installShareController(projectRoot, platformRoot, 'Example Dev')).toThrow(
    /expo-sharing/
  );
});

describe('the privacy manifest resource', () => {
  const { installManifestResource } = require('../../plugins/with-ios-share-extension');
  const xcode = require('xcode');

  const EXTENSION = 'expo-sharing-extension';

  type Phase = { files: { comment: string }[] };

  function openProject() {
    const file = path.join(platformRoot, 'project.pbxproj');
    fs.copyFileSync(path.join(__dirname, '__fixtures__', 'project.pbxproj'), file);
    return xcode.project(file).parseSync();
  }

  // expo-sharing names the extension's resources phase after its embed group, not `Resources`.
  function addStockExtension(proj: ReturnType<typeof openProject>) {
    const target = proj.addTarget(EXTENSION, 'app_extension', EXTENSION, 'com.example.app.share');
    proj.addBuildPhase(
      [],
      'PBXResourcesBuildPhase',
      'Embed Foundation Extensions',
      target.uuid,
      'app_extension',
      '""'
    );
    return target.uuid as string;
  }

  function phaseFiles(proj: ReturnType<typeof openProject>, targetUuid: string): string[] {
    const target = proj.pbxNativeTargetSection()[targetUuid] as {
      buildPhases: { value: string }[];
    };
    const phases = proj.hash.project.objects.PBXResourcesBuildPhase as Record<string, Phase>;
    return target.buildPhases
      .filter(({ value }) => phases[value])
      .flatMap(({ value }) => phases[value].files.map((f) => f.comment));
  }

  it("copies the manifest in the extension target's own resources phase, not the app's", () => {
    const proj = openProject();
    const appTarget = proj.getFirstTarget().uuid as string;
    const appBefore = phaseFiles(proj, appTarget);
    const extension = addStockExtension(proj);

    installManifestResource(proj);

    expect(phaseFiles(proj, extension)).toEqual(['PrivacyInfo.xcprivacy in Resources']);
    expect(phaseFiles(proj, appTarget)).toEqual(appBefore);
  });

  it('adds it once however often the project is written', () => {
    const proj = openProject();
    const extension = addStockExtension(proj);

    installManifestResource(proj);
    installManifestResource(proj);

    expect(phaseFiles(proj, extension)).toHaveLength(1);
  });

  it('refuses a project in which expo-sharing has not added the extension yet', () => {
    expect(() => installManifestResource(openProject())).toThrow(/expo-sharing/);
  });

  it('is listed before expo-sharing, so its project mod runs after the one that adds the target', () => {
    const app = JSON.parse(fs.readFileSync(path.join(projectRoot, 'app.json'), 'utf8'));
    const names: string[] = app.expo.plugins.map((p: string | string[]) =>
      Array.isArray(p) ? p[0] : p
    );
    expect(names.indexOf('./src/plugins/with-ios-share-extension')).toBeGreaterThan(-1);
    expect(names.indexOf('./src/plugins/with-ios-share-extension')).toBeLessThan(
      names.indexOf('expo-sharing')
    );
  });
});
