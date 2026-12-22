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
});
