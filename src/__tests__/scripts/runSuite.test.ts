import fsSuiteDeviceDeath, * as fs from 'fs';
import pathSuiteDeviceDeath, * as path from 'path';
import { execFileSync, spawn } from 'child_process';
import os from 'os';

const REPO_ROOT = path.resolve(__dirname, '../../..');

const GATE_PATH = path.join(REPO_ROOT, '.github/workflows/e2e-gate.yml');

const IAP_FLOW_PATH = path.join(REPO_ROOT, '.maestro/settings-support-iap.yaml');

const yaml = require('js-yaml') as { load: (source: string) => unknown };

const picomatch = require('picomatch') as (
  glob: string[],
  options: { dot: boolean }
) => (file: string) => boolean;

type Step = {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: {
    script?: string;
    name?: string;
    artifact?: string;
    platform?: string;
    'retention-days'?: number;
  };
};

type Job = {
  needs?: string | string[];
  if?: string;
  'runs-on'?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  steps?: Step[];
};

type FilterStep = Step & { id?: string; with?: { filters?: string } };

const gateSource = fs.readFileSync(GATE_PATH, 'utf8');

const gate = yaml.load(gateSource) as { jobs: Record<string, Job> };

const jobNames = Object.keys(gate.jobs);

const REQUIRED_JOB = 'gate-required';

function needsOf(job: Job): string[] {
  if (!job.needs) return [];
  return Array.isArray(job.needs) ? job.needs : [job.needs];
}

function scriptsOf(job: Job): string[] {
  return (job.steps ?? []).flatMap(
    (step) => [step.run, step.with?.script].filter(Boolean) as string[]
  );
}

function resultRefsOf(job: Job): string {
  return (job.steps ?? [])
    .flatMap((step) => [step.run ?? '', ...Object.values(step.env ?? {})])
    .join('\n');
}

const SCRIPT = pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro/run-suite.sh');

type Case = { name: string; time: string; failure?: string };

function junit(cases: Case[]): string {
  const body = cases
    .map((c) =>
      c.failure
        ? `<testcase name="${c.name}" time="${c.time}"><failure>${c.failure}</failure></testcase>`
        : `<testcase name="${c.name}" time="${c.time}"/>`
    )
    .join('\n');
  const failures = cases.filter((c) => c.failure).length;
  return `<?xml version="1.0"?>\n<testsuites>\n<testsuite name="Test Suite" tests="${cases.length}" failures="${failures}">\n${body}\n</testsuite>\n</testsuites>\n`;
}

function fakeMaestro(
  dir: string,
  report: string,
  failAgain: Record<string, string>,
  killsDevice: string[],
  hangs: string[] = []
): string {
  const bin = pathSuiteDeviceDeath.join(dir, 'maestro');
  fsSuiteDeviceDeath.writeFileSync(
    bin,
    `#!/usr/bin/env bash
out=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--output" ]; then out="$arg"; fi
  prev="$arg"
done
echo "$*" >> "${dir}/calls.log"
# A --device flag shifts the positional arguments, so the target is found
# by scanning rather than by position.
target=""
for arg in "$@"; do
  case "$arg" in
    .maestro/|*.yaml) target="$arg" ;;
  esac
done
if [ "$target" = ".maestro/" ]; then
  cat "${dir}/suite-report.xml" > "$out"
  exit 1
fi
flow=$(basename "$target" .yaml)
# A flow that hangs leaves its pid where the test can find it and outlasts the test.
if grep -qxF "\${flow}" "${dir}/hangs"; then
  echo $$ > "${dir}/hanging"
  exec sleep 30
fi
if [ ! -f "${dir}/alive" ]; then
  printf '<testsuite><testcase name="%s" time="0.03"><failure>Unknown error</failure></testcase></testsuite>' "$flow" > "$out"
  exit 1
fi
# The flow runs and passes, and the device goes down behind it.
if grep -qxF "\${flow}" "${dir}/kills-device"; then rm -f "${dir}/alive"; fi
again=$(grep -F "\${flow}=" "${dir}/fail-again" | head -1 | cut -d= -f2-)
if [ -n "$again" ]; then
  printf '<testsuite><testcase name="%s" time="0.04"><failure>%s</failure></testcase></testsuite>' "$flow" "$again" > "$out"
  exit 1
fi
printf '<testsuite><testcase name="%s" time="70"/></testsuite>' "$flow" > "$out"
exit 0
`,
    { mode: 0o755 }
  );
  fsSuiteDeviceDeath.writeFileSync(pathSuiteDeviceDeath.join(dir, 'suite-report.xml'), report);
  fsSuiteDeviceDeath.writeFileSync(
    pathSuiteDeviceDeath.join(dir, 'fail-again'),
    Object.entries(failAgain)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') + '\n'
  );
  fsSuiteDeviceDeath.writeFileSync(
    pathSuiteDeviceDeath.join(dir, 'kills-device'),
    killsDevice.join('\n') + '\n'
  );
  fsSuiteDeviceDeath.writeFileSync(
    pathSuiteDeviceDeath.join(dir, 'hangs'),
    hangs.join('\n') + '\n'
  );
  fsSuiteDeviceDeath.writeFileSync(pathSuiteDeviceDeath.join(dir, 'alive'), '');
  return bin;
}

function run(
  cases: Case[],
  failAgain: Record<string, string> = {},
  killsDevice: string[] = [],
  device?: string
) {
  const dir = fsSuiteDeviceDeath.mkdtempSync(pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-'));
  const bin = fakeMaestro(dir, junit(cases), failAgain, killsDevice);
  // The script writes `retry-reports/` beside the working directory, so it runs
  // in the temp directory with the real flow files linked in rather than
  // littering the checkout.
  const cwd = dir;
  fsSuiteDeviceDeath.symlinkSync(
    pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
    pathSuiteDeviceDeath.join(dir, '.maestro')
  );
  let status = 0;
  let stdout = '';
  try {
    stdout = execFileSync(
      'bash',
      [
        SCRIPT,
        pathSuiteDeviceDeath.join(dir, 'out.xml'),
        pathSuiteDeviceDeath.join(dir, 'debug'),
        '--include-tags=pack-map',
      ],
      {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          CI: 'true',
          MAESTRO_BIN: bin,
          // A restart revives the device, which is what makes a second one useful.
          MAESTRO_RESTART_CMD: `echo restarted >> ${dir}/restarts.log; touch ${dir}/alive`,
          MAESTRO_HEALTH_CMD: `test -f ${dir}/alive`,
          ...(device ? { MAESTRO_DEVICE: device } : {}),
        },
      }
    );
  } catch (e) {
    const err = e as { status: number; stdout: string };
    status = err.status;
    stdout = err.stdout;
  }
  const read = (f: string) =>
    fsSuiteDeviceDeath.existsSync(pathSuiteDeviceDeath.join(dir, f))
      ? fsSuiteDeviceDeath.readFileSync(pathSuiteDeviceDeath.join(dir, f), 'utf8')
      : '';
  return {
    status,
    stdout,
    report: read('out.xml'),
    calls: read('calls.log').trim().split('\n').filter(Boolean),
    restarts: read('restarts.log').trim().split('\n').filter(Boolean).length,
  };
}

function verdicts(report: string) {
  const suite = report.match(/<testsuite\b[^>]*>/)?.[0] ?? '';
  const cases = [...report.matchAll(/<testcase\b[^>]*?(?:\/>|>[\s\S]*?<\/testcase>)/g)].map(
    ([element]) => ({
      name: element.match(/\sname="([^"]*)"/)?.[1],
      failed: element.includes('<failure'),
    })
  );
  return {
    tests: Number(suite.match(/\stests="(\d+)"/)?.[1]),
    failures: Number(suite.match(/\sfailures="(\d+)"/)?.[1]),
    cases,
  };
}

const DIED =
  'maestro.android.DeviceServerDiedException: Device server died during viewHierarchy on emulator-5554';

vaultDescribe('e2eGateWorkflow', () => {
  /**
   * Static guards for the E2E gate that runs after every push to main.
   *
   * Scenario: a workflow whose jobs can be skipped (a path filter drops the map
   * suite), where a skipped job reports neutral, which reads as green.
   * Expected behaviour: one always-run job decides the gate, the suite is never
   * rerun wholesale from the previous run's device state, and the App Store
   * rejection regression flow is inside the blocking set.
   */

  // The matcher dorny/paths-filter uses, with the option it passes.

  // Where a step reads a job result: the `run` body, or the `env` block feeding it.

  describe('e2e gate required job', () => {
    it('declares an always-run job for branch protection to point at', () => {
      expect(jobNames).toContain(REQUIRED_JOB);
      expect(gate.jobs[REQUIRED_JOB].if).toBe('always()');
    });

    it('depends on every other job, so none can be skipped into a green report', () => {
      const needs = needsOf(gate.jobs[REQUIRED_JOB]);
      const others = jobNames.filter((name) => name !== REQUIRED_JOB).sort();
      expect([...needs].sort()).toEqual(others);
    });

    it('treats a non-success result as a failure', () => {
      const refs = resultRefsOf(gate.jobs[REQUIRED_JOB]);
      for (const name of jobNames.filter((n) => n !== REQUIRED_JOB)) {
        expect(refs).toContain(`needs.${name}.result`);
      }
      expect(scriptsOf(gate.jobs[REQUIRED_JOB]).join('\n')).toMatch(/exit 1/);
    });
  });

  describe('e2e gate suite runs', () => {
    const suiteJobs = jobNames.filter((name) => name !== REQUIRED_JOB && name !== 'changes');

    it.each(suiteJobs)('%s never reruns a whole suite on failure', (name) => {
      for (const script of scriptsOf(gate.jobs[name])) {
        for (const line of script.split('\n')) {
          const runs = line.match(/maestro" test |maestro test /g) ?? [];
          expect(runs.length).toBeLessThan(2);
        }
      }
    });

    it('retries the failed flows instead, from a clean launch', () => {
      const script = scriptsOf(gate.jobs.gate).join('\n');
      expect(script).toContain('.maestro/run-suite.sh');
      const runner = path.join(REPO_ROOT, '.maestro/run-suite.sh');
      expect(fs.existsSync(runner)).toBe(true);
      expect(fs.statSync(runner).mode & 0o111).toBeGreaterThan(0);
    });
  });

  describe('store rejection regression flow', () => {
    const header = fs.readFileSync(IAP_FLOW_PATH, 'utf8').split('\n---')[0];
    const tags = [...header.matchAll(/^\s*-\s*([\w-]+)\s*(?:#.*)?$/gm)].map((m) => m[1]);

    it('is not quarantined out of the blocking gate', () => {
      expect(tags).not.toContain('flaky');
    });

    it('carries a tag the gate selects', () => {
      const gateTags = gateSource.match(/--include-tags=([\w,-]+)/)?.[1].split(',') ?? [];
      expect(gateTags.length).toBeGreaterThan(0);
      expect(tags.some((tag) => gateTags.includes(tag))).toBe(true);
    });
  });

  describe('flake evidence', () => {
    // Promotion out of the flaky lane needs 95 per cent over at least 20 runs,
    // and the gate runs about once a day, so the reports have to outlive the
    // window with room for a quiet fortnight. The debug bundle beside them is
    // two hundred megabytes and is not evidence, so it keeps a short life.
    const PROMOTION_WINDOW_RUNS = 20;
    const MIN_REPORT_RETENTION_DAYS = PROMOTION_WINDOW_RUNS * 2;
    const MAX_DEBUG_RETENTION_DAYS = 7;

    // The gate and map reports upload from the composite action under the name the
    // caller gives its artifact input, and keep the composite's retention unless the
    // caller sets one.
    const reportAction = yaml.load(
      fs.readFileSync(path.join(REPO_ROOT, '.github/actions/maestro-report/action.yml'), 'utf8')
    ) as { inputs: Record<string, { default?: unknown }>; runs: { steps: Step[] } };
    const compositeRetention = reportAction.inputs['retention-days'].default;
    const uploads = Object.values(gate.jobs)
      .flatMap((job) => job.steps ?? [])
      .flatMap((step) => {
        if (step.uses?.startsWith('actions/upload-artifact')) {
          return [{ name: step.with?.name ?? '', retention: step.with?.['retention-days'] }];
        }
        if (step.uses === './.github/actions/maestro-report') {
          return [
            {
              name: String(step.with?.artifact),
              retention: Number(step.with?.['retention-days'] ?? compositeRetention),
            },
          ];
        }
        return [];
      });
    const reports = uploads.filter((u) => u.name.endsWith('-report'));
    const debugBundles = uploads.filter((u) => u.name.endsWith('-debug'));

    it('uploads a report for the gate and for each map suite', () => {
      expect(reports.map((r) => r.name).sort()).toEqual([
        'e2e-gate-${{ matrix.shard }}-report',
        'e2e-ios-map-report',
        'e2e-map-${{ matrix.shard }}-report',
      ]);
    });

    it.each(reports)('$name outlives the promotion window', ({ retention }) => {
      expect(retention).toBeGreaterThanOrEqual(MIN_REPORT_RETENTION_DAYS);
    });

    it.each(debugBundles)('$name stays short-lived, it is not evidence', ({ retention }) => {
      expect(retention).toBeDefined();
      expect(retention).toBeLessThanOrEqual(MAX_DEBUG_RETENTION_DAYS);
    });
  });

  /**
   * Scenario: the AVD takes its RAM from the `pixel_6` device profile, 2 GB, and
   * shares it between system_server, Play services, the launcher, the app and
   * Maestro's own driver app, all under software GL. Run 34360266980 lost the
   * device server six times in seven minutes and every failure it reported was
   * that loss, not an assertion.
   *
   * Expected behaviour: each emulator job asks for enough RAM that the driver is
   * not the thing squeezed out. The runner has 16 GB and boots one emulator.
   */

  describe('the gate emulators', () => {
    const emulatorSteps = Object.values(gate.jobs)
      .flatMap((job) => job.steps ?? [])
      .filter((step) => String(step.uses).startsWith('reactivecircus/android-emulator-runner'));

    it('runs at least one', () => {
      expect(emulatorSteps.length).toBeGreaterThan(0);
    });

    it.each(emulatorSteps.map((step, index) => [step.name ?? `step ${index}`, step] as const))(
      'gives %s more RAM than the device profile default',
      (_name, step) => {
        const ram = Number((step.with as { 'ram-size'?: string | number })?.['ram-size']);
        expect(ram).toBeGreaterThanOrEqual(4096);
      }
    );
  });

  /**
   * Scenario: a push that edits only the map tab screen, or the tile store in
   * the engine. The `maps` filter reads false, `map-gate` is skipped,
   * `gate-required` passes, and none of the pack-map flows runs against the
   * change.
   *
   * Expected behaviour: every file a pack-map flow exercises turns the filter
   * on, from the screen down to the engine's tile store and the Android tile
   * interceptor, and a file no map draws from leaves it off.
   */

  describe('the map suite path filter', () => {
    const filterStep = (gate.jobs.changes.steps ?? []).find(
      (step) => (step as FilterStep).id === 'filter'
    ) as FilterStep;
    const filters = yaml.load(filterStep.with?.filters ?? '') as { maps: string[] };
    const isMapChange = picomatch(filters.maps, { dot: true });

    const MAP_SURFACES = [
      'src/app/(tabs)/map.tsx',
      'src/app/map-settings.tsx',
      'src/features/maps/components/RegionalMapView.tsx',
      'src/features/activity/components/ActivityMapPreview.tsx',
      'src/features/settings/components/MapStylePreviewPicker.tsx',
      'src/features/recording/components/RecordingMap.tsx',
      'src/features/routes/components/RouteMapView.tsx',
      'src/features/routes/lib/tilePass.ts',
      'modules/veloqrs/rust/veloqrs/src/basemap/store.rs',
      'modules/veloqrs/rust/veloqrs/src/objects/basemap.rs',
      'modules/veloqrs/rust/veloqrs/src/objects/tiles.rs',
      'modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs',
      'modules/veloqrs/rust/veloqrs/src/persistence/tiles/mod.rs',
      'modules/veloqrs/rust/veloqrs/src/persistence/tiles/on_request.rs',
      'modules/veloqrs/android/src/main/java/com/veloq/VeloqTileWebViewClient.java',
      'modules/veloqrs/android/src/main/java/com/veloq/TileBridge.java',
      'modules/veloqrs/android/src/main/java/com/veloq/TileIntercept.java',
      'modules/veloqrs/rust/veloqrs/src/basemap/listener.rs',
    ];

    it.each(MAP_SURFACES)('runs the map suite for a change to %s', (file) => {
      expect(fs.existsSync(path.join(REPO_ROOT, file))).toBe(true);
      expect(isMapChange(file)).toBe(true);
    });

    it.each([
      'src/features/settings/components/NotificationSection.tsx',
      'modules/veloqrs/rust/veloqrs/src/persistence/screens.rs',
    ])('leaves it off for a change to %s', (file) => {
      expect(isMapChange(file)).toBe(false);
    });
  });

  /**
   * Scenario: a dependency bump changes `package-lock.json` and crashes the map
   * on iOS. The map flows ran after a push only on the Android emulator, and the
   * iOS sweep never finished, so nothing ran a map flow on iOS at all.
   *
   * Expected behaviour: a push that changes a map surface, the lockfile or a
   * native module runs the pack-map flows on an iOS simulator too, from the
   * production simulator app the push's one iOS build makes, through
   * `run-suite.sh`.
   */

  describe('the iOS map suite', () => {
    const filterStep = (gate.jobs.changes.steps ?? []).find(
      (step) => (step as FilterStep).id === 'filter'
    ) as FilterStep;
    // paths-filter flattens a list pulled in through a YAML alias.
    const filters = Object.fromEntries(
      Object.entries(yaml.load(filterStep.with?.filters ?? '') as Record<string, unknown[]>).map(
        ([name, globs]) => [name, globs.flat() as string[]]
      )
    );
    const iosJobName = jobNames.find(
      (name) =>
        /^macos/.test(String(gate.jobs[name]['runs-on'])) &&
        scriptsOf(gate.jobs[name]).some((script) => script.includes('--include-tags=pack-map'))
    );

    it('runs the pack-map flows on a macOS runner', () => {
      expect(iosJobName).toBeDefined();
    });

    it('retries the failed flows through run-suite.sh against the simulator', () => {
      const job = gate.jobs[iosJobName!];
      expect(scriptsOf(job).join('\n')).toMatch(
        /\.maestro\/run-suite\.sh\s+\S+\s+\S+\s+--include-tags=pack-map/
      );
      // The boot action exports the simulator's health check and restart, since
      // run-suite.sh falls back to adb and a simulator has none.
      expect((job.steps ?? []).map((step) => step.uses)).toContain(
        './.github/actions/boot-ios-simulator'
      );
    });

    it('installs the simulator app the caller built, and builds nothing itself', () => {
      expect(JSON.stringify(gate.jobs[iosJobName!].steps)).toContain('inputs.ios-artifact');
      expect(Object.values(gate.jobs).filter((job) => job.uses)).toEqual([]);
    });

    const filterName = Object.keys(filters).find((name) =>
      String(gate.jobs[iosJobName ?? '']?.if ?? '').includes(`outputs.${name}`)
    );

    it('runs on its own filter', () => {
      expect(filterName).toBeDefined();
      expect(gate.jobs.changes as { outputs?: Record<string, string> }).toHaveProperty(
        `outputs.${filterName}`
      );
    });

    it.each([
      'src/app/(tabs)/map.tsx',
      'src/features/maps/components/RegionalMapView.tsx',
      'modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs',
      'package-lock.json',
      'modules/veloqrs/ios/VeloqTileSchemeHandler.m',
    ])('runs for a change to %s', (file) => {
      const isIosMapChange = picomatch(filters[filterName!] ?? [], { dot: true });
      expect(isIosMapChange(file)).toBe(true);
    });

    it('leaves it off for a change no map or native module draws from', () => {
      const isIosMapChange = picomatch(filters[filterName!] ?? [], { dot: true });
      expect(isIosMapChange('src/features/settings/components/NotificationSection.tsx')).toBe(
        false
      );
    });
  });

  /**
   * Scenario: the gate drove a Dev build of its own, so a push built each
   * platform twice and the flows never ran on the app that ships.
   *
   * Expected behaviour: the workflow is called from the push's Build run with
   * that run's production artifacts, builds nothing, and drives the production
   * application id through APP_ID.
   */

  describe('the production build under test', () => {
    const workflow = gate as unknown as {
      on: Record<string, unknown>;
      env?: Record<string, string>;
    };

    it('is started only by the Build workflow, with the artifacts it built', () => {
      expect(Object.keys(workflow.on)).toEqual(['workflow_call']);
      expect(JSON.stringify(workflow.on)).toContain('android-artifact');
      expect(JSON.stringify(gate.jobs.gate.steps)).toContain('inputs.android-artifact');
      expect(JSON.stringify(gate.jobs['map-gate'].steps)).toContain('inputs.android-artifact');
    });

    it('drives the production application id', () => {
      expect(workflow.env?.APP_ID).toBe('com.veloq.app');
    });

    it('passes the application id to the flaky lane, which Maestro runs directly', () => {
      expect(scriptsOf(gate.jobs.gate).join('\n')).toMatch(/maestro" test -e "APP_ID=\$APP_ID"/);
    });

    it('checks the iOS simulator for a crash of the production process', () => {
      const report = (gate.jobs['ios-map-gate'].steps ?? []).find(
        (step) => step.uses === './.github/actions/maestro-report'
      );
      expect(report?.with?.platform).toBe('ios');

      const composite = yaml.load(
        fs.readFileSync(path.join(REPO_ROOT, '.github/actions/maestro-report/action.yml'), 'utf8')
      ) as { runs: { steps: Step[] } };
      const iosCheck = composite.runs.steps
        .filter((step) => /inputs\.platform == 'ios'/.test(step.if ?? ''))
        .map((step) => step.run ?? '')
        .join('\n');
      expect(iosCheck).toMatch(/--process Veloq(\s|$)/);
      expect(iosCheck).not.toContain('VeloqDev');
    });
  });

  /**
   * Scenario: the Android map suite ran every map flow serially on one emulator.
   * Their measured run times sum to 54 minutes for twelve flows, and the rest
   * took the job past its 75 minute cap.
   *
   * Expected behaviour: the suite is dealt across emulators like the main gate,
   * and every shard keeps its own report, artifacts and check name.
   */

  describe('the Android map suite shards', () => {
    const job = gate.jobs['map-gate'] as Job & {
      strategy?: { 'fail-fast'?: boolean; matrix?: { shard?: number[] } };
    };
    const shards = job.strategy?.matrix?.shard ?? [];

    it('runs one emulator per shard without cancelling the others', () => {
      expect(shards.length).toBeGreaterThan(1);
      expect(job.strategy?.['fail-fast']).toBe(false);
    });

    it('hands each emulator its own share of the flows', () => {
      const runStep = (job.steps ?? []).find((step) => step.with?.script?.includes('run-suite.sh'));
      expect(runStep?.env?.MAESTRO_SHARD).toBe(`\${{ matrix.shard }}/${shards.length}`);
    });

    it('keeps each shard report, artifact and check apart', () => {
      const report = (job.steps ?? []).find(
        (step) => step.uses === './.github/actions/maestro-report'
      );
      expect(report?.with?.artifact).toContain('matrix.shard');
      for (const step of job.steps ?? []) {
        if (step.uses?.startsWith('actions/upload-artifact')) {
          expect(step.with?.name).toContain('matrix.shard');
        }
      }
      expect(JSON.stringify(job.steps)).toContain(
        'E2E Map Suite Results (shard ${{ matrix.shard }})'
      );
    });
  });
});

describe('suiteDeviceDeath', () => {
  /**
   * Scenario: the Maestro device server dies mid-suite under software GL. The
   * flow it dies on fails, and every flow queued behind it reports `Unknown
   * error` in milliseconds. The retry pass reruns them on the same poisoned
   * emulator, so the gate reports a dozen map bugs that never happened.
   *
   * Expected behaviour: `run-suite.sh` tells a dead device from a failed step.
   * It restarts the device once, reruns only the flows that died, and lets a
   * flow that failed on a step fail the gate the way it always did.
   */

  /**
   * A stand-in for the maestro binary. The suite pass writes `report` and fails.
   * Each single-flow rerun writes a passing report unless its name is in
   * `failAgain`, and every invocation appends its arguments to a log.
   */

  /** The `tests` and `failures` a report's suite declares, and each case's verdict. */

  describe('a suite that lost the device', () => {
    it('restarts once and reruns the flows that died', () => {
      const result = run([
        { name: 'map-visual-validation', time: '43.2', failure: DIED },
        { name: 'map-activity-popup', time: '0.039', failure: 'Unknown error' },
        { name: 'map-style-switching', time: '1.4', failure: 'Unknown error' },
      ]);

      expect(result.restarts).toBe(1);
      expect(result.calls.filter((c) => c.includes('map-visual-validation.yaml'))).toHaveLength(1);
      expect(result.calls.filter((c) => c.includes('map-style-switching.yaml'))).toHaveLength(1);
      expect(result.status).toBe(0);
    });

    it('does not restart when every failure is a real assertion', () => {
      const result = run(
        [
          {
            name: 'map-style-switching',
            time: '38.1',
            failure: 'Assertion is false: id: map-view',
          },
        ],
        { 'map-style-switching': 'Assertion is false: id: map-view' }
      );

      expect(result.restarts).toBe(0);
      expect(result.status).toBe(1);
    });

    it('still fails when a flow dies again after the restart', () => {
      const result = run([{ name: 'map-visual-validation', time: '43.2', failure: DIED }], {
        'map-visual-validation': DIED,
      });

      expect(result.restarts).toBe(1);
      expect(result.status).toBe(1);
    });

    vaultIt('restarts once, not once per dead flow', () => {
      const result = run([
        { name: 'map-visual-validation', time: '43.2', failure: DIED },
        { name: 'map-style-switching', time: '12.0', failure: DIED },
        { name: 'regional-map-toggles', time: '0.014', failure: 'Unknown error' },
      ]);

      expect(result.restarts).toBe(1);
    });

    /**
     * Scenario: the death lands on the suite's first call rather than mid-run,
     * which is the 2026-08-23 sweep: the opening `deviceInfo` died and all 103
     * flows reported in 27 seconds between them.
     *
     * Expected behaviour: the same one restart, and the retry pass then holds
     * every flow rather than a handful.
     */
    it('recovers a death that landed before the first flow finished', () => {
      const result = run([
        { name: 'map-visual-validation', time: '0.021', failure: DIED },
        { name: 'map-style-switching', time: '0.014', failure: 'Unknown error' },
        { name: 'regional-map-toggles', time: '0.019', failure: 'Unknown error' },
      ]);

      expect(result.restarts).toBe(1);
      expect(result.calls.filter((c) => c.includes('.yaml')).length).toBe(3);
      expect(result.status).toBe(0);
    });

    it('keeps a slow Unknown error as a real failure, it is not the device', () => {
      const result = run(
        [{ name: 'map-style-switching', time: '61.0', failure: 'Unknown error' }],
        {
          'map-style-switching': 'Unknown error',
        }
      );

      expect(result.restarts).toBe(0);
      expect(result.status).toBe(1);
    });
  });

  /**
   * Scenario: the device dies again *inside* the retry pass, which is what run
   * 34360266980 did. `auth-demo-mode` was retried and passed, the device
   * went with it, and the four flows behind it were retried against nothing.
   *
   * Expected behaviour: the pass checks the device before each flow rather than
   * trusting the one restart it did at the start. A flow that never saw a live
   * device has not been tested, so failing the gate on it reports a bug that was
   * never observed.
   */

  describe('a device that dies inside the retry pass', () => {
    it('restarts before the flow behind it, and that flow passes', () => {
      const result = run(
        [
          { name: 'auth-demo-mode', time: '3.8', failure: 'Unknown error' },
          { name: 'settings-support-iap', time: '0.035', failure: 'Unknown error' },
        ],
        {},
        ['auth-demo-mode']
      );

      expect(result.calls.filter((c) => c.includes('settings-support-iap.yaml'))).toHaveLength(1);
      expect(result.restarts).toBe(2);
      expect(result.status).toBe(0);
    });

    vaultIt('does not probe its way into a restart when the device is healthy', () => {
      const result = run([{ name: 'smoke', time: '0.03', failure: 'Unknown error' }]);

      expect(result.restarts).toBe(1);
      expect(result.status).toBe(0);
    });
  });

  /**
   * Scenario: the suite is run on a workstation with more than one device
   * attached. `maestro test .maestro/` is given no device, so Maestro picks one
   * itself and shards the flows across everything it can see.
   *
   * Expected behaviour: naming a device pins every invocation to it, the suite
   * pass and each retry alike. An unpinned local run can put flows such as
   * `section-history` and `settings-support-iap` on a phone that was not the
   * intended target, which the suite's own log records as
   * `[shard 1] Selected device <serial>`. CI attaches one device so it
   * never saw this, and the gate is not where the cost lands.
   */

  describe('a suite told which device to use', () => {
    it('pins the suite pass and every retry to it', () => {
      const result = run(
        [{ name: 'smoke', time: '0.03', failure: 'Unknown error' }],
        {},
        [],
        'emulator-5554'
      );

      expect(result.calls).not.toHaveLength(0);
      for (const call of result.calls) {
        expect(call).toContain('--device emulator-5554');
      }
    });

    vaultIt('leaves the invocation alone when no device is named', () => {
      const result = run([{ name: 'smoke', time: '0.03', failure: 'Unknown error' }]);

      for (const call of result.calls) {
        expect(call).not.toContain('--device');
      }
    });
  });

  /**
   * Scenario: the suite is pinned to one device and loses it, so the built-in
   * `restart_device` runs rather than an overriding `MAESTRO_RESTART_CMD`.
   *
   * Expected behaviour: it restarts that device and nothing else. `adb
   * kill-server` is server-wide and takes every other attached device's
   * connection with it, which on a workstation means dropping a phone somebody
   * is using. A named device is reachable with `-s`, so the blunt instrument is
   * only for the gate's single-device runner.
   */

  describe('restarting a named device', () => {
    function runWithFakeAdb(device?: string) {
      const dir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-adb-')
      );
      const bin = fakeMaestro(dir, junit([{ name: 'smoke', time: '0.03', failure: DIED }]), {}, []);
      const adb = pathSuiteDeviceDeath.join(dir, 'adb');
      fsSuiteDeviceDeath.writeFileSync(
        adb,
        `#!/usr/bin/env bash\necho "$*" >> "${dir}/adb.log"\necho 1\n`
      );
      fsSuiteDeviceDeath.chmodSync(adb, 0o755);
      fsSuiteDeviceDeath.symlinkSync(
        pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
        pathSuiteDeviceDeath.join(dir, '.maestro')
      );
      try {
        execFileSync(
          'bash',
          [
            SCRIPT,
            pathSuiteDeviceDeath.join(dir, 'out.xml'),
            pathSuiteDeviceDeath.join(dir, 'debug'),
          ],
          {
            cwd: dir,
            encoding: 'utf8',
            env: {
              ...process.env,
              CI: 'true',
              PATH: `${dir}:${process.env.PATH}`,
              MAESTRO_BIN: bin,
              ...(device ? { MAESTRO_DEVICE: device } : {}),
            },
          }
        );
      } catch {
        // The suite fails by design; the adb log is what is under test.
      }
      const log = pathSuiteDeviceDeath.join(dir, 'adb.log');
      return fsSuiteDeviceDeath.existsSync(log)
        ? fsSuiteDeviceDeath.readFileSync(log, 'utf8').trim().split('\n')
        : [];
    }

    it('never kills the shared server, and scopes every call to that device', () => {
      const calls = runWithFakeAdb('emulator-5554');

      expect(calls).not.toHaveLength(0);
      expect(calls.some((c) => c.includes('kill-server'))).toBe(false);
      for (const call of calls) {
        expect(call).toContain('-s emulator-5554');
      }
    });

    vaultIt('keeps the blunt restart when no device is named', () => {
      const calls = runWithFakeAdb();

      expect(calls.some((c) => c.includes('kill-server'))).toBe(true);
    });
  });

  /**
   * Scenario: a scheduled run in which the device server dies after seven flows.
   * `run-suite.sh` restarts the device and every retried flow passes, so the job
   * is green, and the summary and the junit check still read the first pass and
   * report 78 failures.
   *
   * Expected behaviour: the named report ends up holding each retried flow's
   * retry result in place of its first one, with the counts recomputed, so
   * whatever reads it reads what the gate decided.
   */

  describe('the report a recovered suite leaves', () => {
    it('holds the retry results, not the first pass', () => {
      const result = run([
        { name: 'smoke', time: '61.0' },
        { name: 'map-visual-validation', time: '43.2', failure: DIED },
        { name: 'map-style-switching', time: '0.039', failure: 'Unknown error' },
      ]);

      expect(result.status).toBe(0);
      const report = verdicts(result.report);
      expect(report.tests).toBe(3);
      expect(report.failures).toBe(0);
      expect(report.cases).toEqual([
        { name: 'smoke', failed: false },
        { name: 'map-visual-validation', failed: false },
        { name: 'map-style-switching', failed: false },
      ]);
    });

    it('keeps a flow that failed its retry as failed, with the retry failure', () => {
      const result = run(
        [
          { name: 'map-visual-validation', time: '43.2', failure: DIED },
          {
            name: 'map-style-switching',
            time: '38.1',
            failure: 'Assertion is false: id: map-view',
          },
        ],
        { 'map-style-switching': 'Assertion is false: id: map-style-picker' }
      );

      expect(result.status).toBe(1);
      const report = verdicts(result.report);
      expect(report.tests).toBe(2);
      expect(report.failures).toBe(1);
      expect(result.report).toContain('map-style-picker');
      expect(result.report).not.toContain('id: map-view');
    });

    it('leaves the first pass where no retry report was written', () => {
      const result = run([{ name: 'no-such-flow', time: '12.0', failure: 'Assertion is false' }]);

      expect(result.status).toBe(1);
      const report = verdicts(result.report);
      expect(report.failures).toBe(1);
      expect(report.cases).toEqual([{ name: 'no-such-flow', failed: true }]);
    });
  });

  /**
   * Scenario: someone runs the suite by hand on a workstation while another
   * session holds a handset's device lock.
   *
   * Expected behaviour: off CI the suite re-execs under the device lock and
   * drives the serial the lock was taken on, and a lost device is never restarted
   * with the server-wide `adb kill-server`. On CI, with its single emulator, it
   * takes no lock.
   */

  describe('the device lock', () => {
    function runByHand(env: Record<string, string>) {
      const dir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-lock-')
      );
      const bin = pathSuiteDeviceDeath.join(dir, 'maestro');
      fsSuiteDeviceDeath.writeFileSync(
        bin,
        `#!/usr/bin/env bash\necho "held=\${VELOQ_DEVICE_LOCK_HELD:-} $*" >> "${dir}/calls.log"\nexit 0\n`,
        { mode: 0o755 }
      );
      fsSuiteDeviceDeath.symlinkSync(
        pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
        pathSuiteDeviceDeath.join(dir, '.maestro')
      );
      const base: NodeJS.ProcessEnv = { ...process.env, MAESTRO_BIN: bin, ...env };
      delete base.VELOQ_DEVICE_LOCK_HELD;
      if (!env.CI) delete base.CI;
      execFileSync(
        'bash',
        [
          SCRIPT,
          pathSuiteDeviceDeath.join(dir, 'out.xml'),
          pathSuiteDeviceDeath.join(dir, 'debug'),
        ],
        {
          cwd: dir,
          env: base,
        }
      );
      return fsSuiteDeviceDeath
        .readFileSync(pathSuiteDeviceDeath.join(dir, 'calls.log'), 'utf8')
        .trim()
        .split('\n');
    }

    it('runs under the lock and pins the locked serial off CI', () => {
      const lockDir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-lockfile-')
      );
      const calls = runByHand({
        ANDROID_SERIAL: 'emulator-5554',
        VELOQ_DEVICE_LOCK: pathSuiteDeviceDeath.join(lockDir, 'device.lock'),
      });

      expect(calls[0]).toContain('held=1');
      expect(calls[0]).toContain('--device emulator-5554');
    });

    vaultIt('takes no lock on CI', () => {
      const calls = runByHand({ CI: 'true' });

      expect(calls[0]).toContain('held= ');
    });
  });

  /**
   * Scenario: a shard reaches its step timeout during the retry pass, so the
   * runner terminates `run-suite.sh` partway through. Folding the retries into
   * the report only at the end of the pass left the uploaded report holding the
   * first pass, so retries that had already passed still read as failures.
   *
   * Expected behaviour: each retry is folded into the report as it finishes, so
   * a suite terminated mid-pass leaves a report holding every retry it finished,
   * and the first-pass result for the flow it was cut off in.
   */

  describe('a suite terminated during the retry pass', () => {
    it('leaves a report holding the retries it finished', async () => {
      const dir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-term-')
      );
      const bin = fakeMaestro(
        dir,
        junit([
          { name: 'smoke', time: '61.0', failure: 'Assertion is false: id: home' },
          {
            name: 'map-style-switching',
            time: '38.1',
            failure: 'Assertion is false: id: map-view',
          },
        ]),
        {},
        [],
        ['map-style-switching']
      );
      fsSuiteDeviceDeath.symlinkSync(
        pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
        pathSuiteDeviceDeath.join(dir, '.maestro')
      );
      const child = spawn(
        'bash',
        [
          SCRIPT,
          pathSuiteDeviceDeath.join(dir, 'out.xml'),
          pathSuiteDeviceDeath.join(dir, 'debug'),
          '--include-tags=pack-map',
        ],
        {
          cwd: dir,
          stdio: 'ignore',
          env: {
            ...process.env,
            CI: 'true',
            MAESTRO_BIN: bin,
            MAESTRO_HEALTH_CMD: 'true',
          },
        }
      );
      const exited = new Promise<void>((resolve) => child.on('exit', () => resolve()));

      const hanging = pathSuiteDeviceDeath.join(dir, 'hanging');
      const deadline = Date.now() + 15000;
      while (
        !fsSuiteDeviceDeath.existsSync(hanging) ||
        !fsSuiteDeviceDeath.readFileSync(hanging, 'utf8').trim()
      ) {
        if (Date.now() > deadline) throw new Error('the second retry never started');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      child.kill('SIGTERM');
      await exited;
      try {
        process.kill(Number(fsSuiteDeviceDeath.readFileSync(hanging, 'utf8').trim()), 'SIGKILL');
      } catch {
        // The script took its retry down with it.
      }

      const report = verdicts(
        fsSuiteDeviceDeath.readFileSync(pathSuiteDeviceDeath.join(dir, 'out.xml'), 'utf8')
      );
      expect(report.cases).toEqual([
        { name: 'smoke', failed: false },
        { name: 'map-style-switching', failed: true },
      ]);
      expect(report.tests).toBe(2);
      expect(report.failures).toBe(1);
    }, 30000);
  });
});
