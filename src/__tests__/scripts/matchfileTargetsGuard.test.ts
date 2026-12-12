/**
 * Scenario: an iOS target plugin is listed in app.json, and its bundle
 * identifier is missing from the app_identifier list in config/fastlane/Matchfile,
 * which App Store signing reads.
 * Expected behaviour: the guard fails and names the identifier it cannot find,
 * so the miss is caught before a release reaches the signing step.
 */
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

const guard = join(__dirname, '../../..', 'scripts', 'check-matchfile-targets.mjs');

const ADDS_TARGET = `
const TARGET = 'ExampleTarget';
function targetBundleId(appBundleId) {
  return \`\${appBundleId}.\${TARGET}\`;
}
function addExampleTarget(proj) {
  proj.addTarget(TARGET, 'app_extension', TARGET, targetBundleId('com.example.app'));
}
module.exports = { addExampleTarget, targetBundleId };
`;

const ADDS_NO_TARGET = `
module.exports = function withLogo(config) {
  return config;
};
`;

function run(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'matchfile-targets-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    return spawnSync('node', [guard, '--root', dir], { encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const appJson = (plugins: unknown[]) =>
  JSON.stringify({ expo: { ios: { bundleIdentifier: 'com.example.app' }, plugins } });

const matchfile = (ids: string[]) =>
  `git_url(ENV["MATCH_GIT_URL"])\napp_identifier([${ids.map((id) => `"${id}"`).join(', ')}])\n`;

const TARGET_PLUGIN = './plugin/add-example';

describe('the Matchfile targets guard', () => {
  it('passes when the list names the app and every target its plugins add', () => {
    const result = run({
      'app.json': appJson([TARGET_PLUGIN]),
      'plugin/add-example.js': ADDS_TARGET,
      'config/fastlane/Matchfile': matchfile(['com.example.app', 'com.example.app.ExampleTarget']),
    });
    expect(result.status).toBe(0);
  });

  it('fails and names the identifier of a target the list omits', () => {
    const result = run({
      'app.json': appJson([TARGET_PLUGIN]),
      'plugin/add-example.js': ADDS_TARGET,
      'config/fastlane/Matchfile': matchfile(['com.example.app']),
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('com.example.app.ExampleTarget');
  });

  it('fails when the list omits the app itself', () => {
    const result = run({
      'app.json': appJson([TARGET_PLUGIN]),
      'plugin/add-example.js': ADDS_TARGET,
      'config/fastlane/Matchfile': matchfile(['com.example.app.ExampleTarget']),
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('com.example.app');
  });

  it('fails and names an identifier the list holds that no plugin in app.json adds', () => {
    const result = run({
      'app.json': appJson([TARGET_PLUGIN]),
      'plugin/add-example.js': ADDS_TARGET,
      'config/fastlane/Matchfile': matchfile([
        'com.example.app',
        'com.example.app.ExampleTarget',
        'com.example.app.Retired',
      ]),
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('com.example.app.Retired');
  });

  it('judges no plugin that adds no target', () => {
    const result = run({
      'app.json': appJson(['./plugin/logo']),
      'plugin/logo.js': ADDS_NO_TARGET,
      'config/fastlane/Matchfile': matchfile(['com.example.app']),
    });
    expect(result.status).toBe(0);
  });

  it('refuses a target plugin that exports no targetBundleId, so its identifier is never checked', () => {
    const result = run({
      'app.json': appJson([TARGET_PLUGIN]),
      'plugin/add-example.js': ADDS_TARGET.replace(
        'module.exports = { addExampleTarget, targetBundleId };',
        'module.exports = { addExampleTarget };'
      ),
      'config/fastlane/Matchfile': matchfile(['com.example.app']),
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('plugin/add-example');
  });

  it('refuses a Matchfile with no app_identifier list', () => {
    const result = run({
      'app.json': appJson([TARGET_PLUGIN]),
      'plugin/add-example.js': ADDS_TARGET,
      'config/fastlane/Matchfile': 'git_url(ENV["MATCH_GIT_URL"])\n',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('app_identifier');
  });
});
