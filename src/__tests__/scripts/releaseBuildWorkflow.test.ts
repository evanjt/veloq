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
  const action = yaml.load(
    readFileSync(join(ROOT, '.github/actions/write-google-services-stub/action.yml'), 'utf8')
  ) as { runs: { steps: Step[] } };
  const script = action.runs.steps[0].run ?? '';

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

describe('Android merged manifest', () => {
  const steps = workflow('build-android').jobs.build.steps;

  it('judges the merged manifest only against the reviewed release surface', () => {
    // The reviewed release surface is the one owner of what the merged manifest may hold. A
    // second list of accepted names drifts from it and stops the release build.
    const runs = steps.map((entry) => entry.run ?? '');
    expect(runs.filter((run) => run.includes('check-release-manifest'))).toEqual([]);
    expect(runs.some((run) => run.includes('build-record.js surface'))).toBe(true);
  });
});

describe('USB watch module checks in the Android build', () => {
  const steps = workflow('build-android').jobs.build.steps;
  const indexOf = (name: string) => steps.findIndex((entry) => entry.name === name);

  it('runs the module JVM tests on a release build and on a cached APK', () => {
    const tests = steps.find((entry) =>
      (entry.run ?? '').includes(':veloq-usb-watch:testDebugUnitTest')
    );
    expect(tests).toBeDefined();
    expect(tests?.if ?? '').not.toMatch(/RELEASE_BUILD|cache-hit/);
    // The tests need the installed dependencies, the toolchain and the generated project.
    for (const name of [
      'Install dependencies',
      'Setup Java',
      'Setup Android SDK',
      'Setup Gradle',
      'Generate Android native project',
      'Install Gradle init script',
    ]) {
      expect(`${name}: ${step(steps, name).if ?? ''}`).not.toMatch(/cache-hit/);
    }
    expect(steps.indexOf(tests as Step)).toBeGreaterThan(
      indexOf('Generate Android native project')
    );
  });

  it('refuses a USB transfer call outside the transport before anything is uploaded', () => {
    const scan = step(steps, 'Check USB host calls');
    expect(scan.if).toBeUndefined();
    expect(scan.run).toContain('build-record.js usb-calls');
    expect(scan.run).toContain('app-release.apk');
    expect(scan.run).toContain('app-release.aab');
    for (const upload of ['Upload APK artifact', 'Upload AAB artifact']) {
      expect(indexOf('Check USB host calls')).toBeLessThan(indexOf(upload));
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

describe('command-line binaries in the release', () => {
  const jobs = workflow('release').jobs;

  it('downloads every binary artifact the cli job uploads', () => {
    const uploads = jobs.cli.steps
      .filter((entry) => entry.uses?.startsWith('actions/upload-artifact'))
      .map((entry) => entry.with?.name ?? '');
    const patterns = jobs.attest.steps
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

describe('a registry publish for a release tag', () => {
  type Job = { needs?: string | string[]; steps?: Step[] };
  const needsOf = (job: Job) =>
    Array.isArray(job.needs) ? job.needs : job.needs ? [job.needs] : [];
  const reach = (jobs: Record<string, Job>, from: string): Set<string> => {
    const seen = new Set<string>();
    const walk = (name: string) => {
      for (const dep of needsOf(jobs[name])) {
        if (!seen.has(dep)) {
          seen.add(dep);
          walk(dep);
        }
      }
    };
    walk(from);
    return seen;
  };
  const runsOf = (job: Job) => (job.steps ?? []).map((entry) => entry.run ?? '').join('\n');

  describe.each(['crate-release', 'python-release'])('%s.yml', (name) => {
    const jobs = workflow(name).jobs as unknown as Record<string, Job>;
    const upstream = reach(jobs, 'publish');

    it('checks the tag against app.json before anything is staged', () => {
      const checking = [...upstream].filter((job) =>
        runsOf(jobs[job]).includes('check-release-tag')
      );
      expect(checking.length).toBeGreaterThan(0);
      // Every job that builds or stages is downstream of the one that checks.
      for (const job of upstream) {
        if (checking.includes(job)) continue;
        expect([...reach(jobs, job)].some((dep) => checking.includes(dep))).toBe(true);
      }
    });

    it("waits for the tag's Release run before it publishes", () => {
      expect([...upstream].some((job) => runsOf(jobs[job]).includes('wait-release-run'))).toBe(
        true
      );
    });
  });

  it('refuses a tag that names another version than app.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'veloq-release-tag-'));
    try {
      writeFileSync(join(dir, 'app.json'), JSON.stringify({ expo: { version: '0.5.1' } }));
      const result = spawnSync(
        'node',
        [join(ROOT, 'scripts/check-release-tag.mjs'), '0.5.0', dir],
        { encoding: 'utf8' }
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Tag 0.5.0 differs from app.json version 0.5.1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
