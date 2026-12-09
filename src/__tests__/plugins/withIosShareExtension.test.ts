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
