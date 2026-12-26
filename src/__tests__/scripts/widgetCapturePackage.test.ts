import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'scripts', 'write-widget-capture-package.mjs');

// Every directory that holds an iOS test file, which the package must run.
const TEST_DIRS = ['widget/ios/tests', 'push/ios/tests', 'modules/veloq-health/tests'];

describe('the Swift package the iOS tests run from', () => {
  let out: string;

  beforeAll(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-test-package-'));
    execFileSync('node', [SCRIPT, '--out', path.join(out, 'pkg')], {
      cwd: ROOT,
      env: gitFreeEnv(),
    });
  });

  afterAll(() => {
    fs.rmSync(out, { recursive: true, force: true });
  });

  it('carries every tracked Swift test file in its test target', () => {
    const tracked = execFileSync('git', ['ls-files', '--', '*Tests.swift'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: gitFreeEnv(),
    })
      .split('\n')
      .filter(Boolean);
    expect(tracked.length).toBeGreaterThan(0);
    const written = path.join(out, 'pkg', 'Tests', 'WidgetCaptureTests');
    for (const file of tracked) {
      expect(TEST_DIRS).toContain(path.dirname(file));
      expect(fs.existsSync(path.join(written, path.basename(file)))).toBe(true);
    }
  });

  it('builds the push extension sources the tests import', () => {
    const dir = path.join(out, 'pkg', 'Sources', 'VeloqPushExtension');
    expect(fs.readdirSync(dir).sort()).toEqual([
      'TrayReplacement.swift',
      'VeloqCredentials.swift',
      'VeloqPushPayload.swift',
    ]);
  });
});
