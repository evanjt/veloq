import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

import { loadWorkflow, type WorkflowStep } from '../__shared__/workflow';

const ROOT = resolve(__dirname, '../../..');
const yaml = require('js-yaml') as { load: (source: string) => unknown };

type Step = WorkflowStep;
type Workflow = { jobs: Record<string, { steps: Step[]; with?: Record<string, string> }> };

const workflow = (name: string) => loadWorkflow(name) as unknown as Workflow;

function step(steps: Step[], name: string): Step {
  const found = steps.find((entry) => entry.name === name);
  if (!found) throw new Error(`Missing step: ${name}`);
  return found;
}

function runScript(script: string, dir: string, env: Record<string, string> = {}) {
  return spawnSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

describe('Android release configuration', () => {
  const steps = workflow('build-android').jobs.build.steps;
  const configStep = step(steps, 'Write google-services.json');
  const cacheStep = step(steps, 'Restore built APK/AAB');
  const action = yaml.load(
    readFileSync(join(ROOT, '.github/actions/write-google-services-stub/action.yml'), 'utf8')
  ) as { runs: { steps: Step[] } };
  const script = action.runs.steps[0].run ?? '';

  vaultIt('checks configuration before accepting a cached APK or AAB', () => {
    expect(steps.indexOf(configStep)).toBeLessThan(steps.indexOf(cacheStep));
    expect(configStep.if).toBeUndefined();
    expect(configStep.with?.['allow-stub']).toBe('${{ inputs.allow-stub }}');
    expect(cacheStep.with?.key).toContain('steps.native.outputs.toolchain');
  });

  vaultIt('allows the placeholder only for a pull request build', () => {
    const call = workflow('build').jobs['build-android'].with;
    expect(call?.variant).toBe('production');
    expect(call?.['allow-stub']).toBe("${{ github.event_name == 'pull_request' }}");
  });

  vaultIt('bundles the identity the pull request build would have built', () => {
    const build = workflow('build') as unknown as {
      jobs: Record<string, { with?: Record<string, string>; env?: Record<string, string> }>;
    };
    expect(build.jobs['bundle-check'].env?.APP_VARIANT).toBe(
      build.jobs['build-android'].with?.variant
    );
  });

  it('fails without the secret on main and dispatch builds', () => {
    const dir = mkdtempSync(join(tmpdir(), 'veloq-google-services-'));
    try {
      const result = runScript(script, dir, {
        GOOGLE_SERVICES_JSON: '',
        ALLOW_STUB: 'false',
        PACKAGE_NAME: 'com.veloq.app',
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('GOOGLE_SERVICES_JSON');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('allows the placeholder for pull request builds', () => {
    const dir = mkdtempSync(join(tmpdir(), 'veloq-google-services-'));
    try {
      const result = runScript(script, dir, {
        GOOGLE_SERVICES_JSON: '',
        ALLOW_STUB: 'true',
        PACKAGE_NAME: 'com.veloq.app',
      });
      expect(result.status).toBe(0);
      expect(readFileSync(join(dir, 'google-services.json'), 'utf8')).toContain('com.veloq.app');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes the supplied configuration on a release build', () => {
    const dir = mkdtempSync(join(tmpdir(), 'veloq-google-services-'));
    const contents = '{"project_info":{"project_id":"veloq"}}';
    try {
      const result = runScript(script, dir, {
        GOOGLE_SERVICES_JSON: Buffer.from(contents).toString('base64'),
        ALLOW_STUB: 'false',
        PACKAGE_NAME: 'com.veloq.app',
      });
      expect(result.status).toBe(0);
      expect(readFileSync(join(dir, 'google-services.json'), 'utf8')).toBe(contents);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Android release signing', () => {
  const steps = workflow('build-android').jobs.build.steps;
  const signingStep = step(steps, 'Setup signing');
  const script = signingStep.run ?? '';
  const secrets = {
    ANDROID_KEYSTORE_BASE64: 'c2VjcmV0',
    ANDROID_KEYSTORE_PASSWORD: 'store-password',
    ANDROID_KEY_ALIAS: 'release',
    ANDROID_KEY_PASSWORD: 'key-password',
  };

  function runSigning(env: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), 'veloq-signing-'));
    const output = join(dir, 'output');
    try {
      const result = runScript(script, dir, {
        ...Object.fromEntries(Object.keys(secrets).map((name) => [name, ''])),
        GITHUB_OUTPUT: output,
        ...env,
      });
      const outputs = existsSync(output) ? readFileSync(output, 'utf8') : '';
      return { ...result, outputs };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('refuses a production release build without the signing secrets', () => {
    const result = runSigning({ RELEASE_BUILD: 'true', VARIANT: 'production' });
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).toContain('signing secrets');
  });

  it.each(Object.keys(secrets))(
    'refuses a production release build when %s is missing',
    (missing) => {
      const present = Object.fromEntries(
        Object.entries(secrets).filter(([name]) => name !== missing)
      );
      const result = runSigning({ RELEASE_BUILD: 'true', VARIANT: 'production', ...present });
      expect(result.status).not.toBe(0);
    }
  );

  it('keeps the debug fallback for a pull request or main build', () => {
    const result = runSigning({ RELEASE_BUILD: 'false', VARIANT: 'production' });
    expect(result.status).toBe(0);
    expect(result.outputs).toContain('is_signed=false');
  });

  it('keeps the debug fallback for a dev release build', () => {
    const result = runSigning({ RELEASE_BUILD: 'true', VARIANT: 'dev' });
    expect(result.status).toBe(0);
    expect(result.outputs).toContain('is_signed=false');
  });

  it('signs a production release build when every secret is set', () => {
    const result = runSigning({ RELEASE_BUILD: 'true', VARIANT: 'production', ...secrets });
    expect(result.status).toBe(0);
    expect(result.outputs).toContain('is_signed=true');
  });

  vaultIt('runs the signing gate on a cache hit too', () => {
    expect(signingStep.if).toBeUndefined();
  });
});

describe('release changelog', () => {
  const steps = workflow('release').jobs.release.steps;
  const changelog = step(steps, 'Read changelog');
  const script = (changelog.run ?? '').replace('${{ steps.version.outputs.version_code }}', '40');

  function runChangelog(app: object, fileCode?: number) {
    const dir = mkdtempSync(join(tmpdir(), 'veloq-release-notes-'));
    const output = join(dir, 'output');
    writeFileSync(join(dir, 'app.json'), JSON.stringify(app));
    if (fileCode !== undefined) {
      const folder = join(dir, 'config/fastlane/metadata/android/en-US/changelogs');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `${fileCode}.txt`), 'Release notes for this build');
    }
    const result = runScript(script, dir, { GITHUB_OUTPUT: output });
    rmSync(dir, { recursive: true, force: true });
    return result;
  }

  it('uses the shipped Android version code when the tag number differs', () => {
    const result = runChangelog({ expo: { android: { versionCode: 29 } } }, 29);
    expect(result.status).toBe(0);
  });

  it('fails when app.json has no Android version code', () => {
    const result = runChangelog({ expo: { android: {} } }, 40);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('versionCode');
  });

  it('fails when the shipped version has no release notes', () => {
    const result = runChangelog({ expo: { android: { versionCode: 29 } } });
    expect(result.status).not.toBe(0);
  });
});

describe('Build on a ci branch', () => {
  const build = loadWorkflow('build') as unknown as {
    on?: { push: { branches: string[] } };
    true?: { push: { branches: string[] } };
    jobs: Record<string, { if?: string }>;
  };

  vaultIt('starts on a push to a ci branch as well as main', () => {
    const triggers = build.on ?? build.true;
    expect(triggers?.push.branches).toEqual(expect.arrayContaining(['main', 'ci/**']));
  });

  vaultIt('runs the E2E gate on main and on a ci branch, and nowhere else', () => {
    const condition = build.jobs['e2e-gate'].if ?? '';
    expect(condition).toContain("github.ref == 'refs/heads/main'");
    expect(condition).toContain("startsWith(github.ref, 'refs/heads/ci/')");
  });
});

describe('command-line binaries in the release', () => {
  const jobs = workflow('release').jobs;

  it('downloads every binary artifact the cli job uploads', () => {
    const uploads = jobs.cli.steps
      .filter((entry) => entry.uses?.startsWith('actions/upload-artifact'))
      .map((entry) => entry.with?.name ?? '');
    const patterns = jobs.release.steps
      .filter((entry) => entry.uses?.startsWith('actions/download-artifact') && entry.with?.pattern)
      .map((entry) => entry.with?.pattern ?? '');
    expect(uploads.some((name) => name.startsWith('veloq-unseal-'))).toBe(true);
    for (const name of uploads) {
      expect(
        patterns.some((pattern) => new RegExp(`^${pattern.replace(/\*/g, '.*')}$`).test(name))
      ).toBe(true);
    }
  });
});
