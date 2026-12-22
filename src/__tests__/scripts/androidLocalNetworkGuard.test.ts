/**
 * Scenario: Android enforces the local network permission for apps that target
 * API 37 or later, and the target moves with React Native's version file.
 *
 * Expected behaviour: the guard fails at 37 or more with the permission
 * undeclared, and at an earlier target with it declared; it passes otherwise.
 */

import { join } from 'node:path';

import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-android-local-network.mjs');

function run(target: string, permissions: string[], buildTarget?: number) {
  const plugins =
    buildTarget === undefined
      ? []
      : [['expo-build-properties', { android: { targetSdkVersion: buildTarget } }]];
  const root = writeTree(
    {
      'app.json': JSON.stringify({ expo: { android: { permissions }, plugins } }),
      'node_modules/react-native/gradle/libs.versions.toml': `[versions]\ntargetSdk = "${target}"\n`,
    },
    { repo: false }
  );
  return runScript(SCRIPT, ['--root', root]);
}

afterAll(removeTrees);

describe('the Android local network permission guard', () => {
  it('fails at target 37 with the permission undeclared', () => {
    const result = run('37', ['INTERNET']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('ACCESS_LOCAL_NETWORK');
  });

  it('passes at target 37 with it declared', () => {
    expect(run('37', ['ACCESS_LOCAL_NETWORK']).status).toBe(0);
  });

  it('passes below 37 with it undeclared', () => {
    expect(run('36', ['INTERNET']).status).toBe(0);
  });

  it('fails below 37 with it declared', () => {
    expect(run('36', ['ACCESS_LOCAL_NETWORK']).status).toBe(1);
  });

  it('reads a target the build properties set over the react-native one', () => {
    expect(run('36', ['INTERNET'], 37).status).toBe(1);
  });
});
