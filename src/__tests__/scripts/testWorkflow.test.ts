import { cpSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runScript, writeTree } from '../__shared__/scriptFixture';

const { emptySuites } = require('../../../scripts/lint-empty-test-binaries');

function suite(kind: string, ...names: string[]) {
  return { kind, testcases: Object.fromEntries(names.map((n) => [n, { ignored: false }])) };
}

function list(suites: Record<string, ReturnType<typeof suite>>) {
  return { 'test-count': 0, 'rust-suites': suites };
}

const SCRIPT = join(__dirname, '../../../scripts/lint-workflows.mjs');

function fixture(files: Record<string, string>): string {
  return writeTree(files, { prefix: 'workflow-guard-' });
}

function runGuard(root?: string): { status: number; output: string } {
  return runScript(SCRIPT, root ? ['--root', root] : []);
}

const PIN = '0123456789abcdef0123456789abcdef01234567';

const TEST_YML = `name: Test
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.ref != 'refs/heads/main' }}
jobs:
  jest:
    runs-on: ubuntu-24.04
    timeout-minutes: 25
    steps:
      - uses: actions/checkout@v7
      - uses: ./.github/actions/npm-ci
      - name: Restore Jest cache
        uses: actions/cache/restore@v6
        with:
          path: .jest-cache
          key: jest-\${{ github.sha }}
      - run: npm test
      - name: Save Jest cache
        if: \${{ !cancelled() && github.ref == 'refs/heads/main' }}
        uses: actions/cache/save@v6
        with:
          path: .jest-cache
          key: jest-\${{ github.sha }}
  rust:
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v7
      - name: Cache Rust
        uses: Swatinem/rust-cache@${PIN} # v2
        with:
          save-if: \${{ github.ref == 'refs/heads/main' }}
      - name: Run Rust tests
        run: cargo nextest run -p veloqrs --profile ci
      - name: Clippy
        run: cargo clippy -p veloqrs --all-targets --all-features -- -D warnings
  rust-advisories:
    uses: ./.github/workflows/rust-advisories.yml
  ci-required:
    needs: [jest, rust, rust-advisories]
    if: always()
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - env:
          JEST: \${{ needs.jest.result }}
          RUST: \${{ needs.rust.result }}
          ADVISORIES: \${{ needs.rust-advisories.result }}
        run: for r in "$JEST" "$RUST" "$ADVISORIES"; do [ "$r" = success ] || exit 1; done
`;

const ADVISORIES_YML = `name: Advisories
on:
  workflow_call:
  schedule:
    - cron: "0 5 * * 1"
  workflow_dispatch:
jobs:
  audit:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - name: Scan the lockfile
        working-directory: rust
        run: cargo audit --deny warnings
`;

const NPM_ADVISORIES_YML = `name: npm Advisories
on:
  workflow_call:
  pull_request:
  schedule:
    - cron: "30 5 * * 1"
  workflow_dispatch:
permissions:
  contents: read
jobs:
  audit:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - name: Judge the lockfiles
        run: node scripts/npm-advisories.mjs judge report.json
`;

const BUILD_YML = `name: Build
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  workflow_dispatch:
concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.ref != 'refs/heads/main' && github.ref_type != 'tag' }}
jobs:
  changes:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    outputs:
      native: \${{ steps.plan.outputs.native }}
    steps:
      - id: plan
        run: node scripts/ci-required.mjs build-plan
  build-android:
    needs: changes
    if: \${{ !cancelled() && needs.changes.outputs.native != 'false' }}
    runs-on: ubuntu-24.04
    timeout-minutes: 60
    steps:
      - name: Setup Gradle
        uses: gradle/actions/setup-gradle@${PIN} # v6
        with:
          cache-read-only: \${{ github.ref != 'refs/heads/main' }}
          cache-cleanup: on-success
      - name: Setup ccache
        uses: hendrikmuhs/ccache-action@${PIN} # v1.2.24
        with:
          key: ndk
          save: \${{ github.ref == 'refs/heads/main' }}
      - name: Compile the C++
        env:
          CMAKE_CXX_COMPILER_LAUNCHER: ccache
          CCACHE_COMPILERCHECK: content
        run: cmake --build build
  bundle-check:
    needs: changes
    if: needs.changes.outputs.native == 'false'
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - run: npx expo export --platform android
  e2e-smoke:
    needs: build-android
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      - run: maestro test smoke.yaml
      - name: Fail on a freeze of our own app
        if: \${{ always() }}
        run: '! grep -qF "ANR in com.veloq" smoke-logcat.txt'
  build-required:
    needs: [changes, build-android, bundle-check, e2e-smoke]
    if: always()
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - env:
          CHANGES: \${{ needs.changes.result }}
          NATIVE: \${{ needs.changes.outputs.native }}
          ANDROID: \${{ needs.build-android.result }}
          BUNDLE: \${{ needs.bundle-check.result }}
          SMOKE: \${{ needs.e2e-smoke.result }}
        run: node scripts/ci-required.mjs build-check
`;

const COVERAGE_YML = `name: Coverage
on:
  schedule:
    - cron: "0 3 * * *"
  workflow_dispatch:
jobs:
  coverage:
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      - name: Look for a run on this sha
        id: measured
        if: github.event_name == 'schedule'
        uses: actions/cache/restore@v6
        with:
          path: .measured
          key: coverage-outcome-\${{ github.sha }}-\${{ github.run_id }}
          restore-keys: coverage-outcome-\${{ github.sha }}-
      - name: Report the earlier result
        if: steps.measured.outputs.cache-matched-key != ''
        run: |
          outcome=$(cat .measured/outcome 2>/dev/null || true)
          if [ "$outcome" != success ]; then
            echo "::error::already measured: $outcome"
            exit 1
          fi
      - name: Measure
        id: measure
        if: steps.measured.outputs.cache-matched-key == ''
        run: npm run test:coverage
      - name: Record the outcome
        if: \${{ !cancelled() && github.ref == 'refs/heads/main' && (steps.measure.outcome == 'success' || steps.measure.outcome == 'failure') }}
        run: |
          mkdir -p .measured
          echo "\${{ steps.measure.outcome }}" > .measured/outcome
      - name: Save the record
        if: \${{ !cancelled() && github.ref == 'refs/heads/main' && (steps.measure.outcome == 'success' || steps.measure.outcome == 'failure') }}
        uses: actions/cache/save@v6
        with:
          path: .measured
          key: coverage-outcome-\${{ github.sha }}-\${{ github.run_id }}
`;

const NPM_ACTION = `name: npm ci
runs:
  using: composite
  steps:
    - uses: actions/setup-node@v7
      with:
        node-version-file: .nvmrc
        package-manager-cache: false
    - id: npm-cache
      uses: actions/cache/restore@v6
      with:
        path: ~/.npm
        key: npm-\${{ hashFiles('package-lock.json') }}
    - shell: bash
      run: npm ci --ignore-scripts
    - if: github.ref == 'refs/heads/main' && steps.npm-cache.outputs.cache-hit != 'true'
      uses: actions/cache/save@v6
      with:
        path: ~/.npm
        key: \${{ steps.npm-cache.outputs.cache-primary-key }}
`;

const CLEAN: Record<string, string> = {
  '.github/workflows/test.yml': TEST_YML,
  '.github/workflows/build.yml': BUILD_YML,
  '.github/workflows/coverage.yml': COVERAGE_YML,
  '.github/workflows/rust-advisories.yml': ADVISORIES_YML,
  '.github/workflows/npm-advisories.yml': NPM_ADVISORIES_YML,
  '.github/actions/npm-ci/action.yml': NPM_ACTION,
  '.npmrc': 'min-release-age=7\n',
  'site/.npmrc': 'min-release-age=7\n',
  'oauth-proxy/.npmrc': 'min-release-age=7\n',
  '.nvmrc': '24\n',
  'package.json': JSON.stringify({ engines: { node: '^24.3.0' } }),
};

function refused(files: Record<string, string>): string {
  const { status, output } = runGuard(fixture(files));
  expect(status).toBe(1);
  return output;
}

/**
 * Scenario: a Rust test target that executes nothing. A file gating on a
 * feature with no matching Cargo stanza compiles to an empty binary, prints
 * `running 0 tests` and `ok`, and every gate reads it as a pass. The resume
 * suite was red on main for days behind exactly that.
 *
 * Expected behaviour: a target that lists no tests fails the job, and a `bin`
 * target, which has no tests by design, does not.
 */

/**
 * `testcases` is an object keyed by test name, not an array. Counting it as an
 * array reads every target as non-empty and the guard passes everything.
 */

describe('empty test binary guard', () => {
  it('names a test target that lists nothing', () => {
    const empty = emptySuites(
      list({
        'veloqrs::detection_resume': suite('test', 'a_resumed_run'),
        'veloqrs::evidence_cache_encode_off_lock': suite('test'),
      })
    );

    expect(empty).toEqual(['veloqrs::evidence_cache_encode_off_lock']);
  });
});

describe('submodules checked out before cargo runs in the workspace', () => {
  const BUILD = (checkout: string): Record<string, string> => ({
    ...CLEAN,
    '.github/workflows/tool-release.yml': `name: Tool Release
on:
  workflow_dispatch:
jobs:
  build:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
${checkout}
      - name: Test
        working-directory: modules/veloqrs/rust
        run: cargo test --locked -p some-tool
`,
  });

  it('refuses a cargo run in the workspace after a checkout without submodules', () => {
    const output = refused(BUILD('      - uses: actions/checkout@v7'));
    expect(output).toContain('.github/workflows/tool-release.yml (job build)');
    expect(output).toContain('submodules: recursive');
  });

  it('passes a cargo run in the workspace after a recursive checkout', () => {
    const { status } = runGuard(
      fixture(
        BUILD('      - uses: actions/checkout@v7\n        with:\n          submodules: recursive')
      )
    );
    expect(status).toBe(0);
  });
});

describe('signing and store secrets sit behind an environment', () => {
  const WITH = (job: string): Record<string, string> => ({
    ...CLEAN,
    '.github/workflows/ship.yml': `name: Ship
on:
  workflow_dispatch:
jobs:
${job}
`,
  });

  const UPLOAD = (environment: string) => `  upload:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
${environment}    steps:
      - name: Upload
        env:
          STORE_KEY: \${{ secrets.ASC_API_KEY }}
        run: echo "$STORE_KEY" | wc -c
`;

  it('refuses a step that reads a store key in a job with no environment', () => {
    const output = refused(WITH(UPLOAD('')));
    expect(output).toContain('.github/workflows/ship.yml (job upload)');
    expect(output).toContain('ASC_API_KEY');
  });

  it('passes the same step in a job that names an environment', () => {
    const { status } = runGuard(fixture(WITH(UPLOAD('    environment: release\n'))));
    expect(status).toBe(0);
  });

  it('passes an environment chosen by an expression', () => {
    const { status } = runGuard(
      fixture(WITH(UPLOAD("    environment: ${{ inputs.release && 'release' || '' }}\n")))
    );
    expect(status).toBe(0);
  });

  it('passes a job that reads only the token and the build configuration', () => {
    const { status } = runGuard(
      fixture(
        WITH(`  plain:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - name: Read
        env:
          TOKEN: \${{ secrets.GITHUB_TOKEN }}
          CONFIG: \${{ secrets.GOOGLE_SERVICES_JSON }}
        run: echo done
`)
      )
    );
    expect(status).toBe(0);
  });

  it('refuses secrets: inherit on a call to a reusable workflow', () => {
    const output = refused({
      ...WITH(`  call:
    uses: ./.github/workflows/inner.yml
    secrets: inherit
`),
      '.github/workflows/inner.yml': `name: Inner
on:
  workflow_call:
jobs:
  noop:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - run: echo done
`,
    });
    expect(output).toContain('.github/workflows/ship.yml (job call)');
    expect(output).toContain('secrets: inherit');
  });
});

describe('a job that publishes installs and builds nothing', () => {
  const WITH = (job: string, top = 'permissions:\n  contents: read\n'): Record<string, string> => ({
    ...CLEAN,
    '.github/workflows/ship.yml': `name: Ship
on:
  workflow_dispatch:
${top}jobs:
${job}
`,
  });

  const JOB = (permissions: string, step: string) => `  publish:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
${permissions}    steps:
      - ${step}
`;

  it('refuses the npm-ci action in a job holding id-token: write', () => {
    const output = refused(
      WITH(JOB('    permissions:\n      id-token: write\n', 'uses: ./.github/actions/npm-ci'))
    );
    expect(output).toContain('.github/workflows/ship.yml (job publish)');
    expect(output).toContain('id-token: write');
  });

  it('refuses npm ci in a job holding contents: write', () => {
    const output = refused(
      WITH(JOB('    permissions:\n      contents: write\n', 'run: npm ci --prefix site'))
    );
    expect(output).toContain('contents: write');
  });

  it('refuses a job that inherits a write permission from the workflow', () => {
    const output = refused(
      WITH(JOB('', 'run: npm install'), 'permissions:\n  contents: read\n  id-token: write\n')
    );
    expect(output).toContain('id-token: write');
  });

  it('refuses cargo publish that runs the verify build in such a job', () => {
    const output = refused(
      WITH(JOB('    permissions:\n      id-token: write\n', 'run: cargo publish'))
    );
    expect(output).toContain('cargo publish');
  });

  it('passes cargo publish --no-verify and a read-only job that installs', () => {
    const publish = WITH(
      JOB('    permissions:\n      id-token: write\n', 'run: cargo publish --no-verify')
    );
    expect(runGuard(fixture(publish)).status).toBe(0);
    const build = WITH(
      JOB('    permissions:\n      contents: read\n', 'run: npm ci --ignore-scripts')
    );
    expect(runGuard(fixture(build)).status).toBe(0);
  });
});

describe('a scheduled npm advisory scan', () => {
  it('refuses a tree where no scheduled workflow judges the npm lockfiles', () => {
    const { '.github/workflows/npm-advisories.yml': _unused, ...withoutNpmScan } = CLEAN;

    const output = refused(withoutNpmScan);

    expect(output).toContain('npm-advisories.mjs judge');
  });

  it('refuses an npm scan that only runs on pull requests', () => {
    const pullRequestOnly = NPM_ADVISORIES_YML.replace(
      /  schedule:\n    - cron: "30 5 \* \* 1"\n/,
      ''
    );

    const output = refused({ ...CLEAN, '.github/workflows/npm-advisories.yml': pullRequestOnly });

    expect(output).toContain('schedule');
  });

  it('passes a tree whose scheduled workflow judges the npm lockfiles', () => {
    expect(runGuard(fixture(CLEAN)).status).toBe(0);
  });
});

describe('a release attests every file it attaches', () => {
  const WITH = (job: string, top = 'permissions:\n  contents: read\n'): Record<string, string> => ({
    ...CLEAN,
    '.github/workflows/release.yml': `name: Release
on:
  workflow_dispatch:
${top}jobs:
${job}
`,
  });

  const JOB = (permissions: string, steps: string) => `  release:
    runs-on: ubuntu-24.04
    timeout-minutes: 30
${permissions}    steps:
${steps}`;

  const ATTEST = (subject: string) => `      - uses: actions/attest-build-provenance@v4
        with:
          subject-path: ${subject}
`;

  const RELEASE = `      - uses: softprops/action-gh-release@8a0cd651e5b2365bd640854a3fa5dfc70e4875f3 # v3
        with:
          files: release/*
`;

  const HOLDS = `    permissions:
      contents: write
      id-token: write
      attestations: write
`;
  const NO_ATTESTATIONS = `    permissions:
      contents: write
      id-token: write
`;
  const NO_ID_TOKEN = `    permissions:
      contents: write
      attestations: write
`;

  it('refuses a release that attaches files it does not attest', () => {
    const output = refused(WITH(JOB(HOLDS, RELEASE)));
    expect(output).toContain('.github/workflows/release.yml (job release)');
    expect(output).toContain('release/*');
  });

  it('refuses an attestation over fewer files than the release attaches', () => {
    const output = refused(WITH(JOB(HOLDS, `${ATTEST('release/veloq-connect-*.zip')}${RELEASE}`)));
    expect(output).toContain('release/*');
  });

  it('refuses an attestation written after the release is created', () => {
    const output = refused(WITH(JOB(HOLDS, `${RELEASE}${ATTEST('release/*')}`)));
    expect(output).toContain('release/*');
  });

  it('refuses an attestation in a job without attestations: write', () => {
    const output = refused(WITH(JOB(NO_ATTESTATIONS, `${ATTEST('release/*')}${RELEASE}`)));
    expect(output).toContain('attestations: write');
  });

  it('refuses an attestation in a job without id-token: write', () => {
    const output = refused(WITH(JOB(NO_ID_TOKEN, `${ATTEST('release/*')}${RELEASE}`)));
    expect(output).toContain('id-token: write');
  });

  it('passes a release that attests the same files it attaches before creating the release', () => {
    expect(runGuard(fixture(WITH(JOB(HOLDS, `${ATTEST('release/*')}${RELEASE}`)))).status).toBe(0);
  });

  const ATTESTER = (permissions: string, steps: string) => `  attest:
    runs-on: ubuntu-24.04
    timeout-minutes: 30
${permissions}    steps:
${steps}`;
  const ATTESTER_HOLDS = `    permissions:
      contents: read
      id-token: write
      attestations: write
`;
  const RELEASE_AFTER_ATTESTER = `  release:
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    needs: [find-and-wait, attest]
    permissions:
      contents: write
    steps:
${RELEASE}`;
  const SPLIT = (attester: string, release: string) => WITH(`${attester}\n${release}`);

  it('passes a release that attaches the files an attesting job it needs produced', () => {
    const attester = ATTESTER(ATTESTER_HOLDS, `${ATTEST('release/*')}`);
    expect(runGuard(fixture(SPLIT(attester, RELEASE_AFTER_ATTESTER))).status).toBe(0);
  });

  it('refuses a release that attaches files from an attesting job it does not need', () => {
    const release = RELEASE_AFTER_ATTESTER.replace(
      'needs: [find-and-wait, attest]',
      'needs: [find-and-wait]'
    );
    const attester = ATTESTER(ATTESTER_HOLDS, ATTEST('release/*'));
    const output = refused(SPLIT(attester, release));
    expect(output).toContain('.github/workflows/release.yml (job release)');
  });

  it('refuses an attesting job it needs that attests fewer files than the release attaches', () => {
    const attester = ATTESTER(ATTESTER_HOLDS, ATTEST('release/veloq-connect-*.zip'));
    const output = refused(SPLIT(attester, RELEASE_AFTER_ATTESTER));
    expect(output).toContain('release/*');
  });

  it('refuses an attesting job that runs npm ci while it holds id-token: write', () => {
    const attester = ATTESTER(ATTESTER_HOLDS, `      - run: npm ci\n${ATTEST('release/*')}`);
    const output = refused(SPLIT(attester, RELEASE_AFTER_ATTESTER));
    expect(output).toContain('installs npm packages');
  });

  it('refuses an attesting job without attestations: write', () => {
    const attester = ATTESTER(
      '    permissions:\n      contents: read\n      id-token: write\n',
      ATTEST('release/*')
    );
    const output = refused(SPLIT(attester, RELEASE_AFTER_ATTESTER));
    expect(output).toContain('attestations: write');
  });
});

describe('a workflow a release tag starts takes no cache from main', () => {
  const TAGGED = (header: string): Record<string, string> => ({
    ...CLEAN,
    '.github/workflows/ship.yml': `name: Ship
on:
  push:
    tags:
      - '[0-9]+.[0-9]+.[0-9]+'
${header}jobs:
  gates:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - run: node scripts/check-main-gates.mjs "\${{ github.sha }}"
  pack:
    needs: gates
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - run: echo packed
`,
  });

  it('refuses a tag workflow with no cache-mode', () => {
    const output = refused(TAGGED(''));
    expect(output).toContain('.github/workflows/ship.yml');
    expect(output).toContain('cache-mode: none');
  });

  it('refuses a tag workflow whose cache-mode lets it read or write', () => {
    expect(refused(TAGGED('cache-mode: read\n'))).toContain('cache-mode: none');
  });

  it('passes a tag workflow that sets cache-mode: none', () => {
    expect(runGuard(fixture(TAGGED('cache-mode: none\n'))).status).toBe(0);
  });

  it('does not ask a workflow no tag starts for the setting', () => {
    expect(runGuard(fixture(CLEAN)).status).toBe(0);
  });
});

/**
 * Scenario: the github-pages environment admits only the branch main. A tag run
 * deploys from the tag ref, which no rule admits, so the publish is refused
 * after the release is already out.
 *
 * Expected behaviour: a tag-started workflow naming that environment fails the
 * guard, and the same job started from main or by dispatch passes.
 */
describe('a workflow a release tag starts does not deploy to github-pages', () => {
  const PAGES = (on: string): Record<string, string> => ({
    ...CLEAN,
    '.github/workflows/site.yml': `name: Site
on:
${on}permissions:
  contents: read
cache-mode: none
jobs:
  gates:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - run: node scripts/check-main-gates.mjs "\${{ github.sha }}"
  publish:
    needs: gates
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    environment:
      name: github-pages
    steps:
      - uses: actions/checkout@v7
      - run: echo deployed
`,
  });
  const TAG = `  push:
    tags:
      - '[0-9]+.[0-9]+.[0-9]+'
`;

  it('refuses a tag workflow that names the github-pages environment', () => {
    const output = refused(PAGES(TAG));
    expect(output).toContain('.github/workflows/site.yml (job publish)');
    expect(output).toContain('github-pages');
  });

  it('passes the same job started from main', () => {
    expect(runGuard(fixture(PAGES('  push:\n    branches: [main]\n'))).status).toBe(0);
  });

  it('passes the same job started by dispatch', () => {
    expect(runGuard(fixture(PAGES('  workflow_dispatch:\n'))).status).toBe(0);
  });
});

describe('dependencies install with no script and a release age', () => {
  const WITH_STEP = (run: string): Record<string, string> => ({
    ...CLEAN,
    '.github/workflows/test.yml': TEST_YML.replace(
      '      - run: npm test\n',
      `      - run: ${run}\n      - run: npm test\n`
    ),
  });

  it('refuses a workflow step that runs npm ci with install scripts on', () => {
    const output = refused(WITH_STEP('npm ci --prefix site'));
    expect(output).toContain('--ignore-scripts');
  });

  it('refuses npm ci in a composite action with install scripts on', () => {
    const output = refused({
      ...CLEAN,
      '.github/actions/npm-ci/action.yml': NPM_ACTION.replace('npm ci --ignore-scripts', 'npm ci'),
    });
    expect(output).toContain('--ignore-scripts');
  });

  it('passes npm ci with --ignore-scripts, in any flag order', () => {
    expect(runGuard(fixture(WITH_STEP('npm ci --prefix site --ignore-scripts'))).status).toBe(0);
  });

  it.each(['.npmrc', 'site/.npmrc', 'oauth-proxy/.npmrc'])(
    'refuses %s with no min-release-age',
    (file) => {
      const output = refused({ ...CLEAN, [file]: 'legacy-peer-deps=true\n' });
      expect(output).toContain(file);
      expect(output).toContain('min-release-age');
    }
  );

  it('refuses a min-release-age under seven days', () => {
    expect(refused({ ...CLEAN, 'site/.npmrc': 'min-release-age=6\n' })).toContain('site/.npmrc');
  });

  it('refuses a missing .npmrc', () => {
    const { 'oauth-proxy/.npmrc': _gone, ...rest } = CLEAN;
    expect(refused(rest)).toContain('oauth-proxy/.npmrc');
  });
});

/**
 * Scenario: the local push gate runs a command a workflow step runs with a variable set, as the
 * vault Jest leg runs with the vault switch on. Run without it, the vault cases skip and the gate
 * prints green where the workflow goes red.
 *
 * Expected behaviour: a gate line must carry the step's variables, less the worker counts and the
 * timezone, and one that runs the command bare is refused.
 */
describe('push gate steps carry the env of the step they copy', () => {
  const VAULT_YML = `name: Vault
on:
  push:
    branches: [main]
concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: false
jobs:
  jest:
    runs-on: ubuntu-24.04
    timeout-minutes: 25
    steps:
      - uses: actions/checkout@v7
      - uses: ./.github/actions/npm-ci
      - name: Run the vault tests
        run: npx jest --selectProjects vault
        env:
          JEST_WORKERS: 2
          VELOQ_VAULT: 1
`;
  const withGate = (command: string): Record<string, string> => ({
    ...CLEAN,
    '.github/workflows/vault.yml': VAULT_YML,
    'scripts/lib/push-gate-steps.txt': `vault-jest\t.\t${command}\n`,
  });

  it('refuses a gate line that runs the command without the step’s switch', () => {
    const output = refused(withGate('npx jest --selectProjects vault'));
    expect(output).toContain('scripts/lib/push-gate-steps.txt');
    expect(output).toContain('VELOQ_VAULT=1');
  });

  it('passes the same line carrying the switch', () => {
    const { status } = runGuard(fixture(withGate('VELOQ_VAULT=1 npx jest --selectProjects vault')));
    expect(status).toBe(0);
  });

  it('refuses a switch the step does not set', () => {
    const output = refused(withGate('VELOQ_VAULT=1 VELOQ_EXTRA=1 npx jest --selectProjects vault'));
    expect(output).toContain('VELOQ_EXTRA=1');
  });
});

/**
 * Scenario: tracematch is a submodule with its own .github, which the guard did
 * not read. Its release job ran softprops/action-gh-release from a movable tag,
 * so whoever took over that action's repository ran code with contents: write
 * on the repository the detector is built from.
 *
 * Expected behaviour: every rule reads the submodule's workflows, so a
 * third-party action there that is not pinned to a commit, or a floating runner, fails the guard. The
 * submodule's workflows as they stand pass.
 */
describe('the tracematch submodule pins its third-party actions', () => {
  const WORKFLOWS = 'modules/veloqrs/rust/tracematch/.github/workflows';
  const SUBMODULE_WORKFLOWS = join(__dirname, '../../../', WORKFLOWS);

  it('refuses a third-party action in the submodule that is pinned to a moving tag', () => {
    const output = refused({
      ...CLEAN,
      [`${WORKFLOWS}/release.yml`]: `name: Release
on:
  workflow_dispatch:
permissions:
  contents: read
jobs:
  release:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@v7
      - uses: softprops/action-gh-release@v2
`,
    });
    expect(output).toContain(`${WORKFLOWS}/release.yml`);
    expect(output).toContain('softprops/action-gh-release@v2 is not pinned');
  });

  it('refuses a floating runner in the submodule, so every rule reads it', () => {
    const output = refused({
      ...CLEAN,
      [`${WORKFLOWS}/ci.yml`]: `name: CI
on:
  workflow_dispatch:
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
`,
    });
    expect(output).toContain(`${WORKFLOWS}/ci.yml`);
    expect(output).toContain('ubuntu-latest');
  });

  // A clone without the submodule checked out has no workflows to read: skip there.
  const CHECKED_OUT =
    existsSync(SUBMODULE_WORKFLOWS) && readdirSync(SUBMODULE_WORKFLOWS).length > 0;

  (CHECKED_OUT ? it : it.skip)('passes the submodule workflows as they stand', () => {
    const root = fixture(CLEAN);
    cpSync(SUBMODULE_WORKFLOWS, join(root, WORKFLOWS), { recursive: true });
    expect(runGuard(root).status).toBe(0);
  });
});
