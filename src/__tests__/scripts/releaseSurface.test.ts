import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

import { ManifestNode, axmlManifest, protoManifestTree } from '../__shared__/manifestFixture';

const surface = require('../../../scripts/lib/release-surface.js');

const APP = 'com.example.shipped';

const asks = (name: string): ManifestNode => ({ name: 'uses-permission', attrs: { name } });
const component = (
  kind: string,
  name: string,
  attrs: Record<string, string | boolean> = {}
): ManifestNode => ({ name: kind, attrs: { name, ...attrs } });

function manifest(extra: ManifestNode[] = [], application: Record<string, boolean> = {}) {
  return {
    name: 'manifest',
    attrs: { package: APP },
    children: [
      asks('android.permission.INTERNET'),
      asks(`${APP}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`),
      {
        name: 'application',
        attrs: { allowBackup: false, ...application },
        children: [
          component('activity', `${APP}.MainActivity`, { exported: true }),
          component('service', 'lib.SyncService', { exported: false }),
          ...extra,
        ],
      },
    ],
  } as ManifestNode;
}

const reviewed = {
  application: { debuggable: false, allowBackup: false },
  permissions: {
    'android.permission.INTERNET': 'sync',
    '${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION': 'library receiver guard',
  },
  components: {
    'activity ${applicationId}.MainActivity exported permission=-': 'the app',
    'service lib.SyncService private permission=-': 'sync',
  },
};

describe('release surface', () => {
  it('reads the same surface from a binary manifest and a bundle manifest', () => {
    const tree = manifest([component('receiver', 'lib.Boot', { exported: true })]);
    const fromApk = surface.surfaceOf(surface.parseBinaryManifest(axmlManifest(tree)));
    const fromAab = surface.surfaceOf(surface.parseProtoManifest(protoManifestTree(tree)));
    expect(fromAab).toEqual(fromApk);
    expect(fromApk.components).toContain('receiver lib.Boot exported permission=-');
    expect(fromApk.application).toEqual({ debuggable: false, allowBackup: false });
  });

  it('accepts a manifest that holds exactly the reviewed surface', () => {
    const found = surface.surfaceOf(surface.parseBinaryManifest(axmlManifest(manifest())));
    expect(surface.surfaceProblems(found, reviewed)).toEqual([]);
  });

  it('names an added exported receiver and an added permission', () => {
    const tree = manifest([component('receiver', 'lib.Telemetry', { exported: true })]);
    tree.children!.unshift(asks('android.permission.ACCESS_FINE_LOCATION'));
    const found = surface.surfaceOf(surface.parseBinaryManifest(axmlManifest(tree)));
    const problems: string[] = surface.surfaceProblems(found, reviewed);
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toContain('android.permission.ACCESS_FINE_LOCATION');
    expect(problems.join('\n')).toContain('receiver lib.Telemetry exported');
  });

  it('names a reviewed permission and component that are gone', () => {
    const tree = manifest();
    tree.children = tree.children!.filter((c) => c.attrs?.name !== 'android.permission.INTERNET');
    tree.children[tree.children.length - 1].children!.pop();
    const found = surface.surfaceOf(surface.parseBinaryManifest(axmlManifest(tree)));
    const problems: string[] = surface.surfaceProblems(found, reviewed);
    expect(problems.join('\n')).toContain('android.permission.INTERNET');
    expect(problems.join('\n')).toContain('service lib.SyncService');
  });

  it('refuses a debuggable or backed-up application', () => {
    const tree = manifest([], { debuggable: true, allowBackup: true });
    const found = surface.surfaceOf(surface.parseBinaryManifest(axmlManifest(tree)));
    const problems: string[] = surface.surfaceProblems(found, reviewed);
    expect(problems.join('\n')).toContain('debuggable');
    expect(problems.join('\n')).toContain('allowBackup');
  });

  it('names an added and a gone meta-data key once the record holds the section', () => {
    const tree = manifest([{ name: 'meta-data', attrs: { name: 'lib.telemetry', value: 'on' } }]);
    const withComponentKey = tree.children![2].children!;
    withComponentKey[1].children = [{ name: 'meta-data', attrs: { name: 'lib.hidden' } }];
    const found = surface.surfaceOf(surface.parseBinaryManifest(axmlManifest(tree)));
    expect(found.metaData).toEqual([
      'application lib.telemetry',
      'service lib.SyncService lib.hidden',
    ]);
    const record = { ...reviewed, metaData: { 'application lib.old': 'gone' } };
    const problems: string[] = surface.surfaceProblems(found, record);
    expect(problems).toEqual([
      'added meta-data: application lib.telemetry',
      'added meta-data: service lib.SyncService lib.hidden',
      'gone meta-data: application lib.old',
    ]);
    expect(surface.surfaceProblems(found, reviewed)).toEqual([]);
  });

  it('records the permission guarding a component', () => {
    const tree = manifest([
      component('service', 'lib.Job', {
        exported: true,
        permission: 'android.permission.BIND_JOB_SERVICE',
      }),
    ]);
    const found = surface.surfaceOf(surface.parseBinaryManifest(axmlManifest(tree)));
    expect(found.components).toContain(
      'service lib.Job exported permission=android.permission.BIND_JOB_SERVICE'
    );
  });

  describe('command', () => {
    const run = (args: string[]) =>
      spawnSync('node', [path.join(__dirname, '../../../scripts/build-record.js'), ...args], {
        encoding: 'utf8',
      });

    it('exits non-zero naming each line an App Bundle adds', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-'));
      const staging = path.join(dir, 'base/manifest');
      fs.mkdirSync(staging, { recursive: true });
      fs.writeFileSync(
        path.join(staging, 'AndroidManifest.xml'),
        protoManifestTree(manifest([component('receiver', 'lib.Telemetry', { exported: true })]))
      );
      const list = path.join(dir, 'surface.json');
      fs.writeFileSync(list, JSON.stringify(reviewed));
      const aab = path.join(dir, 'app.aab');
      expect(spawnSync('zip', ['-q', '-r', aab, 'base'], { cwd: dir }).status).toBe(0);
      const result = run(['surface', aab, '--list', list]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('lib.Telemetry');
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });
});

describe('the reviewed list in the tree', () => {
  const list = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../../../config/release-surface.json'), 'utf8')
  );

  it('blocks the permissions no code asks for', () => {
    const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../app.json'), 'utf8'));
    const blocked: string[] = app.expo.android.blockedPermissions;
    expect(blocked).toContain(
      'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE'
    );
    for (const name of Object.keys(list.permissions)) expect(blocked).not.toContain(name);
    expect(Object.keys(list.permissions).filter((n) => /badge|launcher/i.test(n))).toEqual([]);
  });

  it('gives every line a reason', () => {
    for (const group of [list.permissions, list.components]) {
      for (const [line, reason] of Object.entries(group)) {
        expect(`${line}: ${reason}`).toMatch(/: \S/);
      }
    }
  });

  it('holds a line for every permission and component a module manifest declares', () => {
    const modules = path.join(__dirname, '../../../modules');
    const missing: string[] = [];
    for (const name of fs.readdirSync(modules).sort()) {
      const manifest = path.join(modules, name, 'android/src/main/AndroidManifest.xml');
      if (!fs.existsSync(manifest)) continue;
      const xml = fs.readFileSync(manifest, 'utf8');
      const gradle = fs.readFileSync(path.join(modules, name, 'android/build.gradle'), 'utf8');
      const namespace = /namespace\s+"([^"]+)"/.exec(gradle)?.[1] ?? '';
      for (const [, permission] of xml.matchAll(/<uses-permission\s+android:name="([^"]+)"/g)) {
        if (!(permission in list.permissions)) missing.push(`${name}: permission ${permission}`);
      }
      for (const [, kind, attrs] of xml.matchAll(
        /<(activity-alias|activity|service|receiver|provider)\s([^>]*)>/g
      )) {
        const raw = /android:name="([^"]+)"/.exec(attrs)?.[1] ?? '';
        const component = raw.startsWith('.') ? namespace + raw : raw;
        const held = Object.keys(list.components).some((line) =>
          line.startsWith(`${kind} ${component} `)
        );
        if (!held) missing.push(`${name}: ${kind} ${component}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('iOS release surface', () => {
  const ios = require('../../../scripts/lib/ios-surface.js');
  const APP_ID = 'com.example.shipped';
  const entitlementXml = (entries: string) =>
    `<?xml version="1.0"?><plist version="1.0"><dict>${entries}</dict></plist>`;
  const group = `<key>com.apple.security.application-groups</key><array><string>group.${APP_ID}</string></array>`;
  const info = {
    CFBundleIdentifier: APP_ID,
    UIBackgroundModes: ['location'],
    CFBundleURLTypes: [{ CFBundleURLSchemes: ['shipped'] }],
    NSCameraUsageDescription: 'Scan codes',
  };
  const reviewed = {
    entitlements: {
      'app com.apple.security.application-groups=["group.${bundleId}"]': 'shared data',
      'Widget com.apple.security.application-groups=["group.${bundleId}"]': 'shared data',
    },
    backgroundModes: { location: 'recording' },
    urlSchemes: { shipped: 'deep links' },
    purposeStrings: { NSCameraUsageDescription: 'scanning' },
  };
  const surfaceFor = (appEntries: string, widgetEntries = group) =>
    ios.iosSurfaceOf({
      info,
      bundleId: APP_ID,
      entitlements: {
        app: ios.parsePlist(entitlementXml(appEntries)),
        Widget: ios.parsePlist(entitlementXml(widgetEntries)),
      },
    });

  it('accepts a bundle that holds exactly the reviewed surface', () => {
    expect(ios.iosSurfaceProblems(surfaceFor(group), reviewed)).toEqual([]);
  });

  it('names an entitlement added to an extension', () => {
    const extra = '<key>com.apple.developer.healthkit</key><true/>';
    const problems: string[] = ios.iosSurfaceProblems(surfaceFor(group, group + extra), reviewed);
    expect(problems).toEqual(['added entitlement: Widget com.apple.developer.healthkit=true']);
  });

  it('names a reviewed entitlement that is gone and a signed-with get-task-allow', () => {
    const problems: string[] = ios.iosSurfaceProblems(
      surfaceFor('<key>get-task-allow</key><true/>'),
      reviewed
    );
    expect(problems).toContain('get-task-allow is set on app, a development build');
    expect(problems.join('\n')).toContain(
      'gone entitlement: app com.apple.security.application-groups'
    );
  });

  it('masks the bundle id when it is a URL scheme', () => {
    const found = ios.iosSurfaceOf({
      info: { ...info, CFBundleURLTypes: [{ CFBundleURLSchemes: ['shipped', APP_ID] }] },
      bundleId: APP_ID,
      entitlements: {},
    });
    expect(found.urlSchemes).toEqual(['${bundleId}', 'shipped']);
  });

  describe('the tracked record', () => {
    const root = path.join(__dirname, '..', '..', '..');
    const record = JSON.parse(
      fs.readFileSync(path.join(root, 'config', 'release-surface-ios.json'), 'utf8')
    );
    const BUNDLE = 'com.veloq.app';
    const tracked = (file: string) =>
      ios.parsePlist(fs.readFileSync(path.join(root, file), 'utf8'));
    // What the react-native-cloud-storage plugin writes into the app's entitlements.
    const cloud = {
      'com.apple.developer.icloud-container-identifiers': [`iCloud.${BUNDLE}`],
      'com.apple.developer.icloud-services': ['CloudDocuments'],
      'com.apple.developer.icloud-container-environment': 'Production',
      'com.apple.developer.ubiquity-container-identifiers': [`iCloud.${BUNDLE}`],
    };
    const appGroups = {
      'com.apple.security.application-groups': [`group.${BUNDLE}`],
    };
    // What the app groups plugin writes beside the group.
    const protection = {
      'com.apple.developer.default-data-protection':
        'NSFileProtectionCompleteUntilFirstUserAuthentication',
    };
    const surface = () =>
      ios.iosSurfaceOf({
        bundleId: BUNDLE,
        info: {
          CFBundleIdentifier: BUNDLE,
          CFBundleURLTypes: [{ CFBundleURLSchemes: ['veloq', BUNDLE] }],
        },
        entitlements: {
          app: { ...cloud, ...appGroups, ...protection },
          VeloqWidget: tracked('widget/ios/VeloqWidget/VeloqWidget.entitlements'),
          VeloqPushExtension: tracked(
            'push/ios/VeloqPushExtension/VeloqPushExtension.entitlements'
          ),
          'expo-sharing-extension': appGroups,
        },
      });

    it('holds the iCloud, extension and bundle id scheme lines', () => {
      const found = surface();
      const problems: string[] = ios.iosSurfaceProblems(found, record);
      expect(problems.filter((p) => /^added (entitlement|URL scheme)/.test(p))).toEqual([]);
      const unlocked =
        'com.apple.developer.default-data-protection="NSFileProtectionCompleteUntilFirstUserAuthentication"';
      const group = 'com.apple.security.application-groups=["group.${bundleId}"]';
      expect(found.entitlements.filter((l: string) => /^(Veloq|expo)/.test(l))).toEqual([
        `VeloqPushExtension ${unlocked}`,
        `VeloqPushExtension ${group}`,
        `VeloqWidget ${unlocked}`,
        `VeloqWidget ${group}`,
        `expo-sharing-extension ${group}`,
      ]);
    });
  });

  it('names an added background mode, URL scheme and purpose string', () => {
    const found = ios.iosSurfaceOf({
      info: {
        ...info,
        UIBackgroundModes: ['location', 'audio'],
        CFBundleURLTypes: [{ CFBundleURLSchemes: ['shipped', 'other'] }],
        NSMicrophoneUsageDescription: 'x',
      },
      bundleId: APP_ID,
      entitlements: {
        app: ios.parsePlist(entitlementXml(group)),
        Widget: ios.parsePlist(entitlementXml(group)),
      },
    });
    expect(ios.iosSurfaceProblems(found, reviewed)).toEqual([
      'added background mode: audio',
      'added URL scheme: other',
      'added purpose string: NSMicrophoneUsageDescription',
    ]);
  });
});

describe('APK signing certificate', () => {
  const ios = require('../../../scripts/lib/ios-surface.js');
  const release = 'ab'.repeat(32);
  const other = 'cd'.repeat(32);
  const output = (digest: string) =>
    `Verified using v2 scheme: true\nSigner #1 certificate DN: CN=x\nSigner #1 certificate SHA-256 digest: ${digest}\n`;

  it('accepts an APK signed by the release certificate', () => {
    expect(ios.signerProblems(output(release), release.toUpperCase())).toEqual([]);
  });

  it('names an APK signed by another certificate', () => {
    expect(ios.signerProblems(output(other), release)).toEqual([
      `signed by certificate ${other}, the release certificate is ${release}`,
    ]);
  });

  describe('finding apksigner', () => {
    const saved = {
      home: process.env.ANDROID_HOME,
      root: process.env.ANDROID_SDK_ROOT,
      path: process.env.PATH,
    };
    const dirs: string[] = [];
    const stub = (dir: string, text: string) => {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'apksigner');
      fs.writeFileSync(file, `#!/bin/sh\necho "${text}"\n`, { mode: 0o755 });
    };
    const temp = () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-'));
      dirs.push(dir);
      return dir;
    };
    afterEach(() => {
      process.env.PATH = saved.path;
      for (const [key, value] of [
        ['ANDROID_HOME', saved.home],
        ['ANDROID_SDK_ROOT', saved.root],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
    });

    it('uses the newest build-tools folder when it is not on PATH', () => {
      const sdk = temp();
      stub(path.join(sdk, 'build-tools', '9.0.0'), 'old');
      stub(path.join(sdk, 'build-tools', '36.0.0'), 'new');
      process.env.ANDROID_HOME = sdk;
      delete process.env.ANDROID_SDK_ROOT;
      process.env.PATH = '/nonexistent';
      expect(ios.apkSignerOutput('/tmp/app.apk').trim()).toBe('new');
    });

    it('falls back to PATH and names an absent tool plainly', () => {
      const bin = temp();
      stub(bin, 'from-path');
      process.env.ANDROID_HOME = temp();
      delete process.env.ANDROID_SDK_ROOT;
      process.env.PATH = bin;
      expect(ios.apkSignerOutput('/tmp/app.apk').trim()).toBe('from-path');
      process.env.PATH = '/nonexistent';
      expect(() => ios.apkSignerOutput('/tmp/app.apk')).toThrow(/apksigner was not found/);
    });
  });

  it('refuses a missing expected digest and an output with no signer', () => {
    expect(ios.signerProblems(output(release), '')).toHaveLength(1);
    expect(ios.signerProblems('Verifies\n', release)).toEqual([
      'apksigner reported no signing certificate',
    ]);
  });
});
