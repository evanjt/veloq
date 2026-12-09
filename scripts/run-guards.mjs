#!/usr/bin/env node
// Runs the repository's guard scripts at once and reports every failure.
//
// They ran one after another behind 39 `npm run` calls, which was 22 s of every
// commit, and all of it was process start-up rather than checking. Each guard
// here names the regression it would catch: a guard that cannot say what it
// catches does not belong in a gate, and the test beside this file refuses an
// entry without one.
//
// Sets:
//   commit       correctness and data guards, run by pre-commit
//   data         the data guards alone
//   landing      the commit set and the style guards, run by the land gate (scripts/land-gate.sh)
//                on the merged tree, a guard that names `paths` only when the landing touches them.
//                The style guards are in it because a hand landing runs them: a landing that
//                skipped them left main failing guards that then refused every hand landing
//   land         every kind, run by the merge gates
//   all          the same as land, run by CI through `npm run audit`
//   environment  the worktree checks alone, `npm run doctor`
//
// A guard may carry `paths`, prefixes of the files it judges. In the land and data sets, with
// `VELOQ_MERGE_BASE` set, a guard whose paths the landed range does not touch is
// skipped and printed as such. The `all` set, a hook and an unreadable range run every
// guard.
//
// Usage: node scripts/run-guards.mjs [--set commit|data|land|all|environment]
//          [--list | --json | --planned]
// `--planned` prints the names of the guards the set runs for the landing `VELOQ_MERGE_BASE` names.
// GUARD_WORKERS sets how many run at once, 4 when unset.
// Each guard is killed at its `bound`, in seconds, with every process it started. The default
// is 120 s, about three times the slowest warm guard, which took 39 s when measured under a load
// average of 8 on 4 cores. A guard that freezes is retried once, and one that freezes twice is
// reported as a timeout naming its bound, not as a rule failure.
// `--guards <file.json>` swaps the list for a test's own, the way `--root` does in
// the lints. `VELOQ_GUARD_KINDS_REPORT=<file>` has the kinds of the guards that
// failed written there, so `merge-gates.sh` can tell a lander when only style
// guards did.

import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

import { guardWorkers } from './lib/guardWorkers.mjs';
import { planGuards } from './lib/guardPaths.mjs';
import { gitFreeEnv } from './lib/indexedSources.mjs';

const node = (script, ...args) => ['node', `scripts/${script}`, ...args];
const tsx = (script, ...args) => ['npx', 'tsx', `scripts/${script}`, ...args];

// correctness: a violation is a broken build, a wrong number or a crash.
// data: a violation loses stored data or breaks an upgrade, so the land gate runs these too.
// style: the code works either way, and the guard keeps it consistent.
// environment: the worktree this runs in is set up wrongly, not the code.
// build: correctness checks that need the host compiler, run at land and in CI.
// merge: correctness checks that compare the tree with its merge base, so they have
// nothing to compare at commit.
const GUARDS = [
  {
    name: 'check:install-scripts',
    kind: 'correctness',
    cmd: node('check-install-scripts.mjs'),
    catches: 'an unreviewed dependency install script leaving native package binaries absent',
  },
  {
    name: 'check:script-modes',
    kind: 'correctness',
    cmd: node('check-script-modes.mjs'),
    catches:
      'a shell script in scripts/ that starts with a shebang and is tracked without the executable bit, so running it by path fails with Permission denied on every checkout',
  },
  {
    name: 'check:typed-mocks',
    kind: 'correctness',
    paths: ['src/__tests__/', 'scripts/check-typed-mocks.mjs', 'scripts/lib/typedMocks.mjs'],
    cmd: node('check-typed-mocks.mjs'),
    catches:
      'a test that mocks the record backup export hook or the activity detail read without its typed factory, so a field added to the real type crashes every suite whose literal lacks it instead of failing the type check where the field is added',
  },
  {
    name: 'check:garmin-key-sites',
    kind: 'correctness',
    cmd: node('check-garmin-key-sites.mjs'),
    catches:
      'the Garmin key read or written by a file outside the connector and the sign-out path, away from the keychain options',
  },
  {
    name: 'check:background-task-entry',
    kind: 'correctness',
    cmd: node('check-background-task-entry.mjs'),
    catches:
      'a background task defined only inside the route tree, or reached by a named import that inline requires defer, so a headless runtime never defines it',
  },
  {
    name: 'check:bindings-fresh',
    kind: 'build',
    // It compiles Rust on a cold cache, which takes longer than the 120 s default on a CI runner.
    bound: 300,
    paths: ['modules/veloqrs/', 'src/', 'package.json'],
    cmd: node('check-bindings-fresh.mjs'),
    catches:
      'stale generated bindings after a Rust signature or doc comment changes its UniFFI checksum',
  },
  {
    name: 'check:apple-crypto',
    kind: 'build',
    paths: ['modules/veloqrs/rust/', 'scripts/check-apple-crypto.mjs', 'scripts/lib/'],
    cmd: node('check-apple-crypto.mjs'),
    catches:
      'an Apple build carrying its own copy of a DTLS cipher for the remote link, or its own SHA-256 and HMAC for the pairing proof',
  },
  {
    name: 'check:export-compliance',
    kind: 'correctness',
    paths: ['app.json', 'app.config.js', 'scripts/check-export-compliance.mjs', 'scripts/lib/'],
    cmd: node('check-export-compliance.mjs'),
    catches:
      "a store build that is asked the encryption question at every upload because the declaration is missing, or one declaring non-exempt encryption for standard TLS and DTLS that protect only the app's own traffic",
  },
  {
    name: 'check:tracematch-docs',
    kind: 'build',
    // It compiles Rust on a cold cache, which takes longer than the 120 s default on a CI runner.
    bound: 300,
    paths: ['modules/veloqrs/rust/tracematch', 'scripts/check-tracematch-docs.mjs', 'scripts/lib/'],
    cmd: node('check-tracematch-docs.mjs'),
    catches:
      "a tracematch doc link to a renamed, moved or private item, which passes every local gate and fails the doc step of tracematch's own CI",
  },
  {
    name: 'check:build-inputs',
    kind: 'correctness',
    cmd: node('check-build-inputs.mjs'),
    catches:
      'a directory or iOS source outside the source hash or the native rules of the change classifier, so CI reuses or skips the native builds',
  },
  {
    name: 'check:codeql-coverage',
    kind: 'correctness',
    cmd: node('check-codeql-coverage.mjs'),
    catches:
      'a Kotlin, Java or C file shipped in the app that the CodeQL compile never reaches and no paths-ignore names, so code scanning reads it as unscanned',
  },
  {
    name: 'check:module-version',
    kind: 'correctness',
    cmd: node('check-module-version.mjs'),
    catches: 'an app release carrying a veloqrs pod with a stale version and source tag',
  },
  {
    name: 'check:matchfile-targets',
    kind: 'correctness',
    paths: [
      'app.json',
      'config/fastlane/Matchfile',
      'src/plugins/',
      'scripts/check-matchfile-targets.mjs',
    ],
    cmd: node('check-matchfile-targets.mjs'),
    catches:
      'an iOS extension or watch app added by a plugin whose bundle id is missing from the Matchfile, so App Store signing fails at the release step',
  },
  {
    name: 'check:maestro-flows',
    kind: 'correctness',
    cmd: node('check-maestro-flows.mjs'),
    catches:
      'a Maestro flow that is not valid YAML, which stops the whole suite on both platforms before any flow runs',
  },
  {
    name: 'check:licences',
    kind: 'correctness',
    cmd: node('check-license-coverage.mjs'),
    catches:
      'a direct shipped dependency missing its in-app licence or repository and notice entry',
  },
  {
    name: 'check:font-licences',
    kind: 'correctness',
    cmd: node('check-font-licences.mjs'),
    catches:
      'an embedded font shipped without its OFL text beside it, or a font the expo-font plugin names that the tree lacks',
  },
  {
    name: 'check:production-console',
    kind: 'correctness',
    cmd: node('check-production-console.mjs'),
    catches:
      'a release bundle shipping debug logs or dropping console errors after a Babel config change',
  },
  {
    name: 'check:webview-hooks',
    kind: 'correctness',
    cmd: node('check-webview-hooks.mjs'),
    catches:
      'a web view library upgrade that renames or changes a private hook the tile overrides replace, which still compiles and drops tiles or the crash client',
  },
  {
    name: 'check:expo',
    kind: 'correctness',
    cmd: node('check-expo-sdk.mjs'),
    catches: 'an Expo package on a different SDK major than expo, which breaks the native build',
  },
  {
    name: 'check:app-icons',
    kind: 'correctness',
    cmd: node('check-app-icons.mjs'),
    catches:
      'an app icon with transparent corners iOS flattens onto white, or no themed, dark or tinted variant',
  },
  {
    name: 'check:peer-ranges',
    kind: 'correctness',
    cmd: node('check-peer-ranges.mjs'),
    catches:
      'a dependency bump that legacy-peer-deps installs off its peer range, such as react-i18next 17 on i18next 25',
  },
  {
    name: 'check:maplibre-attribution',
    kind: 'correctness',
    cmd: node('check-maplibre-attribution.mjs'),
    catches:
      'a map page mounting the attribution control while the bundled renderer still lets markup through its sanitiser',
  },
  {
    name: 'check:debug-push-receiver',
    kind: 'correctness',
    cmd: node('check-debug-push-receiver.mjs'),
    catches: 'an exported debug push receiver entering a release manifest',
  },
  {
    name: 'check:debug-crash-trigger',
    kind: 'correctness',
    cmd: node('check-debug-crash-trigger.mjs'),
    catches:
      'the forced render crash receiver or launch argument reaching a release build, which lets any launch open the crash screen',
  },
  {
    name: 'check:private-data',
    kind: 'correctness',
    cmd: ['bash', 'scripts/check-no-private-data.sh', '--all'],
    catches:
      'a GPS track, a database or a private/ file tracked from a hookless commit, which stays public once pushed',
  },
  {
    name: 'check:oauth-proxy-types',
    kind: 'correctness',
    paths: ['oauth-proxy/', 'scripts/check-oauth-proxy-types.mjs', 'scripts/lib/'],
    cmd: node('check-oauth-proxy-types.mjs'),
    catches:
      'a type error in the OAuth proxy, its own package that no other local gate typechecks, which fails CI on the next push',
  },
  {
    name: 'check:connect-page-local',
    kind: 'correctness',
    cmd: node('check-connect-page-local.mjs'),
    catches:
      'a third-party script or style added to the connect page, which could read the link to the phone and every activity it shows',
  },
  {
    name: 'check:connect-export-labels',
    kind: 'correctness',
    cmd: node('check-connect-export-labels.mjs'),
    catches:
      'a connect export labelled from a retired per-page key set, or a locale missing one of the file-kind labels, so one action reads differently in two places',
  },
  {
    name: 'check:connect-write-policy',
    kind: 'correctness',
    cmd: node('check-connect-write-policy.mjs'),
    catches: 'a new Connect write that ships with neither undo nor a confirm',
  },
  {
    name: 'check:auth-worker-unlogged',
    kind: 'correctness',
    cmd: node('check-auth-worker-unlogged.mjs'),
    catches:
      'request logging switched on for the auth worker, or a console call outside its fault module, which would keep who connected or a token, state or id',
  },
  {
    name: 'config:sports:check',
    kind: 'correctness',
    cmd: tsx('generate-sport-taxonomy.ts', '--check'),
    catches: 'the generated sport taxonomy drifting from its Rust source',
  },
  {
    name: 'config:trend:check',
    kind: 'correctness',
    cmd: tsx('generate-trend-table.ts', '--check'),
    catches: 'the generated trend table drifting from its Rust source',
  },
  {
    name: 'ffi:reach',
    kind: 'correctness',
    paths: ['modules/veloqrs/', 'src/', 'package.json'],
    cmd: tsx('ffi-usage-report.ts', '--check'),
    catches:
      'an engine export no TypeScript caller reaches and no list accounts for, or a list row for an export that is now called or gone',
  },
  {
    name: 'ffi:client-reach',
    kind: 'correctness',
    paths: ['modules/veloqrs/', 'src/', 'package.json'],
    cmd: tsx('ffi-usage-report.ts', '--client', '--check'),
    catches:
      'an EngineClient method no production code calls, left for the next caller to reach for a fact a screen read already serves',
  },
  {
    name: 'ffi:orphans:check',
    kind: 'correctness',
    paths: ['modules/veloqrs/', 'src/', 'package.json'],
    cmd: node('engine-orphan-report.mjs', '--check'),
    catches:
      'an engine method only tests call, or none call, that the checked-in list does not account for',
  },
  {
    name: 'lint:engine-client-forwards',
    kind: 'style',
    paths: [
      'modules/veloqrs/src/EngineClient.ts',
      'scripts/lint-engine-client-forwards.mjs',
      'scripts/lib/',
    ],
    cmd: node('lint-engine-client-forwards.mjs'),
    catches:
      'a client member that only hands itself to a delegate, a second door to a function the bound namespace already exports',
  },
  {
    name: 'check:gallery-coverage',
    kind: 'style',
    paths: [
      'src/shared/ui/index.ts',
      'src/shared/gallery/',
      'scripts/check-gallery-coverage.mjs',
      'scripts/lib/galleryCoverage.mjs',
    ],
    cmd: node('check-gallery-coverage.mjs'),
    catches:
      'a shared UI component added with no gallery entry, so the design discussion has no picture of it and the gallery drifts the way the screen captures did',
  },
  {
    name: 'lint:connect-css',
    kind: 'style',
    paths: ['web/connect/'],
    cmd: node('lint-connect-css.mjs'),
    catches:
      'a colour, a spacing, radius, border or font-size length, or a z-index number written into the connect page past the generated token file, so the page drifts from the app and a dialog paints under a sticky header',
  },
  {
    name: 'lint:connect-toggle-controls',
    kind: 'style',
    paths: ['web/connect/ui/', 'scripts/lint-connect-toggle-controls.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-toggle-controls.mjs'),
    catches:
      'a filter chip or a segmented control drawn from the kit button again, so a choice shares a variant with the page actions and reads as one',
  },
  {
    name: 'lint:connect-data-attributes',
    kind: 'correctness',
    paths: [
      'web/connect/',
      'src/__tests__/',
      'scripts/lint-connect-data-attributes.mjs',
      'scripts/connect-data-attributes-baseline.json',
      'scripts/lib/',
    ],
    cmd: node('lint-connect-data-attributes.mjs'),
    catches:
      'a state flag a connect page sets on an element that no stylesheet, test or lookup reads, so the state is set and never shown',
  },
  {
    name: 'lint:connect-new-tab',
    kind: 'correctness',
    paths: ['web/connect/', 'scripts/lint-connect-new-tab.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-new-tab.mjs'),
    catches: 'a link that opens a new tab without telling the athlete',
  },
  {
    name: 'lint:connect-day-format',
    kind: 'correctness',
    paths: ['web/connect/', 'scripts/lint-connect-day-format.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-day-format.mjs'),
    catches:
      'a connect page that prints an ISO day in a table cell, an axis or a palette row beside days the page locale writes, so one page shows two date formats',
  },
  {
    name: 'lint:connect-css-elements',
    kind: 'style',
    paths: ['web/connect/', 'scripts/lint-connect-css-elements.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-css-elements.mjs'),
    catches:
      'a page stylesheet naming a kit `ui-` class, so a component is styled in two places, or a bare svg, section, table, td or th, which restyles every such element on the page, so a kit chart stretches to its card and a kit table shrink-wraps',
  },
  {
    name: 'lint:connect-contrast',
    kind: 'correctness',
    paths: ['web/connect/', 'scripts/lint-connect-contrast.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-contrast.mjs'),
    catches:
      'a text or link colour under 4.5:1 on a connect ground in either scheme, such as a link that read the button fill and drew 3.8:1 on the dark page',
  },
  {
    name: 'crash:guard',
    kind: 'correctness',
    cmd: node('crash-guard-sweep.mjs'),
    catches:
      'latent crashes: Math.max or Math.min over a possibly empty spread, an unguarded JSON.parse',
  },
  {
    name: 'check:rust-ffi-panic-boundaries',
    kind: 'correctness',
    cmd: node('check-rust-ffi-panic-boundaries.mjs'),
    catches:
      'a C or JNI entry point losing its panic refusal during a merge and aborting the app process',
  },
  {
    name: 'check:rust-file-locks',
    kind: 'correctness',
    cmd: node('check-rust-file-locks.mjs'),
    catches:
      'a std File lock in the engine, which Android refuses at runtime and which closed the engine on every Android launch',
  },
  {
    name: 'lint:engine-bridge',
    kind: 'correctness',
    cmd: node('engine-event-bridge-audit.mjs'),
    catches:
      'engine-derived data that nothing invalidates after a sync, the strength and wellness stale-data bugs',
  },
  {
    name: 'lint:render-engine-reads',
    kind: 'correctness',
    cmd: node('lint-render-engine-reads.mjs'),
    catches: 'a synchronous engine read in render, which blocks the JS thread every frame',
  },
  {
    name: 'lint:bottom-inset',
    kind: 'correctness',
    cmd: node('lint-bottom-inset.mjs'),
    catches:
      'a control under the navigation bar, on the screen edge with no inset, or padded by the inset twice',
  },
  {
    name: 'lint:rendered-decimals',
    kind: 'correctness',
    cmd: node('lint-rendered-decimals.mjs'),
    catches:
      'a rendered number written with a period decimal and no grouping under a language that writes them otherwise',
  },
  {
    name: 'lint:untyped-require',
    kind: 'correctness',
    cmd: node('lint-untyped-require.mjs'),
    catches:
      'a lazily required name missing from its module, which typechecks as any and throws at runtime',
  },
  {
    name: 'lint:muscle-polygons',
    kind: 'correctness',
    cmd: node('generate-muscle-polygons.mjs', '--check'),
    catches:
      'the generated muscle polygons or widget body outlines drifting from their source drawing',
  },
  {
    name: 'lint:notification-icon',
    kind: 'correctness',
    cmd: node('lint-notification-icon.mjs'),
    catches: 'a notification small icon that renders as a solid square in the status bar',
  },
  {
    name: 'lint:expo-location-altitude',
    kind: 'correctness',
    cmd: node('lint-expo-location-altitude.mjs'),
    catches: 'an unpatched expo-location, so an Android fix with no altitude records 0 m',
  },
  {
    name: 'check:jsi-bindings-selector',
    kind: 'correctness',
    cmd: node('check-jsi-bindings-selector.mjs'),
    catches:
      'an installed iOS module implementing only a JSI-bindings selector React Native no longer calls, so iOS aborts at launch',
  },
  {
    name: 'lint:detector-ordering',
    kind: 'correctness',
    cmd: node('lint-detector-ordering.mjs'),
    catches:
      'a public function returning a hash container, whose seed makes detection order differ run to run',
  },
  {
    name: 'lint:ios-availability',
    kind: 'style',
    cmd: node('lint-ios-availability.mjs'),
    catches:
      'an iOS availability check at or below the deployment target, whose fallback no installable build reaches, and reads the whole tree',
  },
  {
    name: 'lint:pod-source-links',
    kind: 'correctness',
    cmd: node('lint-pod-source-links.mjs'),
    catches:
      'a tracked link in the iOS pod directory that CocoaPods does not follow, bundling no files',
  },
  {
    name: 'lint:generated-files',
    kind: 'correctness',
    cmd: node('lint-generated-files.mjs'),
    catches: 'a generated file a fresh clone cannot regenerate going untracked',
  },
  {
    name: 'config:activity-window:check',
    kind: 'correctness',
    cmd: node('generate-activity-window.mjs', '--check'),
    catches:
      'a Rust activity window change leaving the settings range and empty library answer stale',
  },
  {
    name: 'lint:engine-surface',
    kind: 'correctness',
    paths: ['modules/veloqrs/', 'src/', 'package.json'],
    // Through npm, so the ceiling stays in the one place the ratchet tells you to
    // lower it.
    cmd: ['npm', 'run', '--silent', 'lint:engine-surface'],
    catches: 'a new store, giving a fact a second reader',
  },
  {
    name: 'lint:submodule-pointer',
    kind: 'correctness',
    cmd: node('lint-submodule-pointer.mjs'),
    catches:
      'the tracematch pointer and the submodule on disk disagreeing, so builds test the wrong detector',
  },
  {
    name: 'lint:detector-revision',
    kind: 'data',
    cmd: node('lint-detector-revision.mjs'),
    catches:
      "a tracematch pointer bump that moves the bitwise golden with DETECTOR_REVISION unchanged, so upgraded installs adopt the old detector's evidence cache",
  },
  {
    name: 'lint:tracematch-lockfile',
    kind: 'correctness',
    cmd: node('lint-tracematch-lockfile.mjs'),
    catches:
      "tracematch's standalone Cargo.lock naming another version than its manifest, which fails its CI publish after the next push",
  },
  {
    name: 'lint:tls-verifier-hold',
    kind: 'correctness',
    cmd: node('lint-tls-verifier-hold.mjs'),
    catches:
      'a reqwest bump pulling rustls-platform-verifier with no Android init, failing every engine HTTPS request on the handset, or Dependabot grouping that bump with every other cargo update',
  },
  {
    name: 'lint:device-writes',
    kind: 'correctness',
    cmd: node('lint-device-writes.mjs'),
    catches:
      'a new place the app or the engine writes on the device that the wipe inventory does not list, so an athlete hand-off leaves it behind',
  },
  {
    name: 'lint:engine-write-lock',
    kind: 'correctness',
    cmd: node('lint-engine-write-lock.mjs'),
    catches: 'a screen read moved onto the pooled reader going back to the write lock',
  },
  {
    name: 'lint:sync-writes-stamped',
    kind: 'data',
    cmd: node('lint-sync-writes-stamped.mjs'),
    catches:
      'a sync write that takes the engine without its install, so a restore mid-pass writes the old library into the restored database',
  },
  {
    name: 'lint:detect-recv',
    kind: 'correctness',
    cmd: node('lint-detect-recv.mjs'),
    catches:
      'a detection recv that defaults away a refused or dead run, reading it as an empty catalogue',
  },
  {
    name: 'lint:bare-thread-spawn',
    kind: 'correctness',
    cmd: node('lint-bare-thread-spawn.mjs'),
    catches:
      'a long engine pass spawned unnamed, so a per-thread sampler reads it as the JavaScript thread',
  },
  {
    name: 'lint:connect-theme-subset',
    kind: 'style',
    paths: ['web/connect/', 'src/theme/', 'scripts/lint-connect-theme-subset.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-theme-subset.mjs'),
    catches:
      'a native import reaching the connect page theme subset, which a browser bundle cannot load',
  },
  {
    name: 'lint:connect-page-builds',
    kind: 'correctness',
    cmd: node('lint-connect-page-builds.mjs'),
    catches:
      'a dependency or an eager import that adds to what every first open of the connect page downloads, or a module importing a name the page theme subset does not export',
  },
  {
    name: 'lint:intervals-paths',
    kind: 'style',
    paths: ['modules/veloqrs/rust/veloqrs/', 'scripts/lib/', 'scripts/lint-intervals-paths.mjs'],
    cmd: node('lint-intervals-paths.mjs'),
    catches:
      'an intervals.icu request built outside the endpoint module, which a second data source could not be put behind',
  },
  {
    name: 'lint:intervals-source',
    kind: 'style',
    paths: ['modules/veloqrs/rust/veloqrs/', 'scripts/lib/', 'scripts/lint-intervals-source.mjs'],
    cmd: node('lint-intervals-source.mjs'),
    catches:
      'an intervals.icu request that calls the endpoint module past the session, or the intervals.icu session named past the live source owner, bypassing the source boundary a second data source is put behind',
  },
  {
    name: 'check:link-schema',
    kind: 'correctness',
    cmd: node('generate-link-schema.mjs', '--check'),
    catches: "a page schema older than the engine's method table or records",
  },
  {
    name: 'check:api-reference',
    kind: 'correctness',
    cmd: node('build-api-reference.mjs', '--check'),
    catches:
      'a published API reference older than the link schema, or a method added to the engine table without a doc string, so a client reads a method list that is not the phone',
  },
  {
    name: 'lint:link-serialize',
    kind: 'style',
    paths: ['modules/veloqrs/rust/veloqrs/', 'scripts/lib/', 'scripts/lint-link-serialize.mjs'],
    cmd: node('lint-link-serialize.mjs'),
    catches:
      'a uniffi::Record or Enum without serde::Serialize, or a Vec<u8> field without the base64 helper, which the link protocol would then refuse or bloat',
  },
  {
    name: 'lint:point-shapes',
    kind: 'correctness',
    cmd: node('lint-point-shapes.mjs'),
    catches:
      'a local copy of the track point type that stops following LatLng when a field is added or renamed',
  },
  {
    name: 'lint:setting-keys',
    kind: 'data',
    cmd: node('lint-setting-keys.mjs'),
    catches:
      'a key written through setSetting that the settings migration does not copy, so an upgrade silently drops that preference',
  },
  {
    name: 'lint:maestro-open-link',
    kind: 'style',
    paths: ['.maestro/', 'scripts/lint-maestro-open-link.mjs', 'scripts/lib/'],
    cmd: node('lint-maestro-open-link.mjs'),
    catches:
      'a Maestro flow following a deep link with a one-shot tap on the iOS open-in-app sheet, which a late sheet outlives so the flow asserts its screen behind the sheet',
  },
  {
    name: 'lint:maestro-strip-tap',
    kind: 'style',
    paths: ['.maestro/', 'scripts/lint-maestro-strip-tap.mjs', 'scripts/lib/'],
    cmd: node('lint-maestro-strip-tap.mjs'),
    catches:
      'a Maestro flow tapping the insights Sections tab while the screen is still resizing, so the tap lands on the search field and the section list never appears',
  },
  {
    name: 'lint:maestro-capture-debug',
    kind: 'style',
    paths: ['.maestro/', 'scripts/lint-maestro-capture-debug.mjs', 'scripts/lib/'],
    cmd: node('lint-maestro-capture-debug.mjs'),
    catches:
      'a store capture shot taken with debug mode on, putting the repost buttons into the listing set, or a debug-mode switch-off that is missed without the run noticing',
  },
  {
    name: 'lint:maestro-debug-switch',
    kind: 'style',
    paths: ['.maestro/', 'scripts/lint-maestro-debug-switch.mjs', 'scripts/lib/'],
    cmd: node('lint-maestro-debug-switch.mjs'),
    catches:
      'a Maestro flow tapping the debug switch under the version line before scrolling to it, so the switch reads as not found below the fold and the flow stops at the tap',
  },
  {
    name: 'lint:maestro-store-shots',
    kind: 'style',
    paths: ['.maestro/', 'scripts/lint-maestro-store-shots.mjs', 'scripts/lib/'],
    cmd: node('lint-maestro-store-shots.mjs'),
    catches:
      'a store shot that no longer shows what its headline claims: a section page that is not the notified section, an insights shot with no insight opened to its method, or a recording shot taken before the ride has covered distance',
  },
  {
    name: 'lint:maestro-ids',
    kind: 'correctness',
    cmd: node('lint-maestro-ids.mjs'),
    catches:
      'a Maestro flow naming a testID no component renders, or tapping a sheet close button Android does not draw',
  },
  {
    name: 'lint:device-drivers',
    kind: 'correctness',
    cmd: node('lint-device-drivers.mjs'),
    catches:
      'a script driving the handset outside the device lock, running Maestro bare so a flow lands on the other phone, or booting an emulator beside the one the host already runs',
  },
  {
    name: 'lint:observer-vtable',
    kind: 'correctness',
    cmd: node('lint-one-observer-vtable.mjs'),
    catches:
      'a second binding installing the engine observer vtable, where the last writer silently wins',
  },
  {
    name: 'lint:foreign-converter',
    kind: 'correctness',
    cmd: node('lint-foreign-converter-cursor.mjs'),
    catches: 'a JavaScript-implemented object written through a cursor, which throws at the FFI',
  },
  {
    name: 'lint:ffi-throw-type',
    kind: 'correctness',
    cmd: node('lint-ffi-throw-type.mjs'),
    catches: 'an export throwing anything but VeloqError, which panics the bindings generator',
  },
  {
    name: 'lint:absent-mark',
    kind: 'correctness',
    cmd: node('lint-absent-mark.mjs'),
    catches: 'a missing value printed as its own hyphen, which a screen reader announces as minus',
  },
  {
    name: 'lint:awake-deadlines',
    kind: 'correctness',
    cmd: node('lint-awake-deadlines.mjs'),
    catches:
      'a foreground deadline read off Date.now, which an iOS suspension expires over work still running',
  },
  {
    name: 'lint:engine-date-reads',
    kind: 'correctness',
    cmd: node('lint-engine-date-reads.mjs'),
    catches:
      'an engine wall-clock date read as a true instant, which prints the neighbouring day outside UTC',
  },
  {
    name: 'lint:form-zone-edges',
    kind: 'correctness',
    cmd: node('lint-form-zone-edges.mjs'),
    catches:
      'a screen holding the form zone edges or deriving a form, zone or text from loads, so two surfaces name different zones for the same day',
  },
  {
    name: 'lint:device-locale-dates',
    kind: 'correctness',
    cmd: node('lint-device-locale-dates.mjs'),
    catches:
      'an athlete-facing date formatted with the device locale, which shows English month names under another app language',
  },
  {
    name: 'lint:engine-read-empty',
    kind: 'correctness',
    cmd: node('lint-engine-read-empty.mjs'),
    catches:
      'a catch in the engine client, a delegate, a hook or a screen answering a thrown VeloqError with an empty literal or a module-level sentinel constant a caller reads as nothing there',
  },
  {
    name: 'lint:generated-free-functions',
    kind: 'correctness',
    cmd: node('lint-generated-free-functions.mjs'),
    catches:
      'a screen importing a synchronous generated function from veloqrs and calling it past the timing wrapper, so the FFI table never lists it',
  },
  {
    name: 'lint:ffi-bigint',
    kind: 'correctness',
    cmd: node('lint-ffi-bigint.mjs'),
    catches:
      'a record field, export parameter or export return TypeScript lifts as bigint, which JSON.stringify throws on in release',
  },
  {
    name: 'lint:ffi-twin-records',
    kind: 'correctness',
    cmd: node('lint-ffi-twin-records.mjs'),
    catches:
      'a second struct for one domain record, an Ffi copy beside the domain struct, so a field added to one half never reaches the app',
  },
  {
    name: 'lint:decline-visible',
    kind: 'correctness',
    cmd: node('lint-decline-visible.mjs'),
    catches: 'a job that declines below warn level, which a release engine on a phone never logs',
  },
  {
    name: 'lint:trend-thresholds',
    kind: 'correctness',
    cmd: node('lint-trend-thresholds.mjs'),
    catches:
      'a surface handing a trend call its own threshold or its own copy of the call, so two cards call the same week up and flat',
  },
  {
    name: 'lint:zero-warnings',
    kind: 'correctness',
    cmd: node('lint-zero-warnings.mjs'),
    catches:
      'a commit raising --max-warnings beside the warnings that fill it, or an ESLint cache in the node_modules every worktree shares',
  },
  {
    name: 'lint:jest-mocks',
    kind: 'correctness',
    cmd: node('lint-jest-mock-partial.mjs'),
    catches:
      'a jest.mock factory that replaces a whole package, leaving every export it omits undefined for the rest of the suite',
  },
  {
    name: 'lint:test-timezone',
    kind: 'correctness',
    cmd: node('lint-test-timezone.mjs'),
    catches:
      'a Jest suite assigning process.env.TZ, which changes nothing after the worker has read its zone, so its timezone cases only ever run in the machine zone',
  },
  {
    name: 'lint:rust-manifests',
    kind: 'correctness',
    cmd: node('lint-rust-manifests.mjs'),
    catches:
      'a feature-gated Rust test or bench with no required-features stanza reporting `ok. 0 passed`, a member profile cargo discards, or the root and tracematch release profiles drifting apart',
  },
  {
    name: 'lint:rust-test-wall-clock',
    kind: 'correctness',
    cmd: node('lint-rust-test-wall-clock.mjs'),
    catches:
      'a Rust test asserting a wall-clock bound, which fails the per-push lane when the machine is busy rather than when the code regresses',
  },
  {
    name: 'lint:rust-test-serial',
    kind: 'correctness',
    cmd: node('lint-rust-test-serial.mjs'),
    catches:
      'a Rust test reading the global engine install without the serial lock, which is refused only in filtered or loaded runs when a parallel test moves the install',
  },
  {
    name: 'lint:test-temp-dirs',
    kind: 'correctness',
    cmd: node('lint-test-temp-dirs.mjs'),
    catches:
      'the Jest temp directory cleanup being dropped, or a test making a temp path outside it, which leaks a directory per run until /tmp has no inodes and every gate fails',
  },
  {
    name: 'lint:workflows',
    kind: 'correctness',
    cmd: node('lint-workflows.mjs'),
    catches:
      'a cache written off main, a schedule re-running an unchanged sha or skipping one measured red as green, a superseded main push read as red, a job no aggregator reports, a job skipped on what changed that its aggregator reads without the plan, so a required skip passes or every skip fails, benches linked or left unchecked, a native build copied outside its platform definition, a call passing inputs the definition does not declare, a cache key hashing what the build wrote, a native build whose identity one step sets rather than the job, a Rust lockfile no cargo audit scans on every change and on a schedule, a tag release that skips a store deploy and ends green with nothing uploaded, CI installing an unpinned CocoaPods that writes another Podfile.lock version than the machines, a job on a floating -latest runner whose image moves on a date GitHub sets and changes the generated bindings or a release build with no commit, a third-party action on a tag or branch that whoever holds its repository can move to code run beside the signing keys, an action pinned at a version that runs on Node 20, or a dispatch input, event field or head ref expanded inside a run body or an action script, where the value runs as shell commands',
  },
  {
    name: 'lint:counted-translation',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'counted-translation'),
    catches: 'a numeric expression joined to a bare translated noun on the same line',
  },
  {
    name: 'lint:joined-translations',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'joined-translations'),
    catches:
      'two translations set side by side, which keeps English word order in every language and reorders a saved activity name',
  },
  {
    name: 'lint:static-loading-glyph',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'static-loading-glyph'),
    catches: 'a wait drawn as the static loading glyph, which never turns',
  },
  {
    name: 'lint:chrome-glyphs',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'chrome-glyphs'),
    catches:
      "a share or delete action drawn with the other platform's glyph, or with a second glyph for the same role",
  },
  {
    name: 'lint:decorative-icons',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'decorative-icons'),
    catches:
      'an icon glyph drawn outside the shared Icon, which a screen reader stops on and reads as a private-use character',
  },
  {
    name: 'lint:paper-spinner',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'paper-spinner'),
    catches:
      "Paper's ActivityIndicator, a drawn Material arc that puts a second spinner style beside the system indicator on iOS",
  },
  {
    name: 'lint:bare-refresh-control',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'bare-refresh-control'),
    catches:
      "a screen's own pull-to-refresh control, which draws Android's light disc and default arc in the dark theme and skips the pull haptic",
  },
  {
    name: 'lint:bare-spinner',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'bare-spinner'),
    catches:
      "react-native's ActivityIndicator drawn outside Spinner and Button, a wait in the wrong colour for the theme that names nothing to a screen reader",
  },
  {
    name: 'lint:lone-spinner-in-padding',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'lone-spinner-in-padding'),
    catches:
      'a spinner alone in a box sized by its padding, which the content it waits for replaces at another height and so moves everything below it',
  },
  {
    name: 'lint:coverage-hooks-read',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'coverage-hooks-read'),
    catches: 'a coverage hook reading around a subscription trigger, which goes stale after a sync',
  },
  {
    name: 'lint:picker-default-period',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'picker-default-period'),
    catches: 'a period picker opening on a literal of its own rather than the shared default',
  },
  {
    name: 'lint:insight-targets',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'insight-targets'),
    catches: 'an insight card sending the athlete to the Insights tab the sheet was opened from',
  },
  {
    name: 'lint:glyph-stacks',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'glyph-stacks'),
    catches:
      'a 3D map label with no bundled text-font, which fetches its glyphs off the network and 404s',
  },
  {
    name: 'lint:metrics-one-writer',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'metrics-one-writer'),
    catches:
      'a TypeScript activity_metrics write beside the engine writer, which replaces its row with a second precedence',
  },
  {
    name: 'lint:one-library-open',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'one-library-open'),
    catches: 'an engine open that leaves the library in the iOS device backup',
  },
  {
    name: 'lint:one-back',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'one-back'),
    catches:
      'a back or close control that does nothing on a screen with no history, because it pops past the owner that falls back to the Feed',
  },
  {
    name: 'lint:one-text-field',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'one-text-field'),
    catches:
      'a form input drawn outside the shared field, named by its placeholder alone and raising the light keyboard in the dark theme',
  },
  {
    name: 'lint:shared-import-cycles',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'shared-import-cycles'),
    catches:
      'a cycle between modules under src/shared, whose initialisation order breaks on the one import that trips it',
  },
  {
    name: 'lint:shared-ui-accessibility',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'shared-ui-accessibility'),
    catches:
      'a shared pressable with no accessibility role or label, inherited by every screen that adopts it',
  },
  {
    name: 'lint:banner-live-region',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'banner-live-region'),
    catches:
      'an offline, save-error or sync banner that appears with no live region or announcement, so a screen reader says nothing',
  },
  {
    name: 'lint:selected-state-accessibility',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'selected-state-accessibility'),
    catches:
      'a chip or pill whose selection shows only as a tint, so a screen reader never hears which one is chosen',
  },
  {
    name: 'lint:invert-colors-opt-out',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'invert-colors-opt-out'),
    catches: 'a photo or map surface that iOS Smart Invert turns into a negative',
  },
  {
    name: 'lint:no-geocoding',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'no-geocoding'),
    catches:
      'athlete coordinates sent to a geocoder, through the platform API, a geocoding host in TypeScript or any engine file, or a geocoding module returning',
  },
  {
    name: 'lint:unused-i18n-keys',
    kind: 'style',
    cmd: node('lint-source-rules.mjs', '--rule', 'unused-i18n-keys'),
    catches:
      'a locale key with no reader, left in all locales after the feature that used it went, and reads the whole tree',
  },
  {
    name: 'lint:unused-styles',
    kind: 'correctness',
    cmd: node('lint-unused-styles.mjs'),
    catches: 'a StyleSheet key with no local or imported reader after a UI change',
  },
  {
    name: 'check:colour-tokens',
    kind: 'correctness',
    cmd: tsx('gen-colour-tokens.ts', '--check'),
    catches:
      'a colour table drifting from the committed token file, a token missing a theme, a palette key mapped to no role, or a role nothing reads',
  },
  {
    name: 'check:widget-theme',
    kind: 'correctness',
    cmd: tsx('gen-widget-theme.ts', '--check'),
    catches: 'the native widget theme drifting from the app tokens',
  },
  {
    name: 'check:shortcut-glyphs',
    kind: 'correctness',
    cmd: tsx('gen-shortcut-glyphs.ts', '--check'),
    catches:
      'a launcher shortcut drawable whose path data differs from the glyph the sport family list names',
  },
  {
    name: 'lint:reachability',
    kind: 'style',
    cmd: node('reachability-audit.mjs'),
    catches:
      'a module nothing imports, left behind after its caller went, and reads the whole tree',
  },
  {
    name: 'lint:unused-exports',
    kind: 'style',
    cmd: node('lint-unused-exports.mjs'),
    catches:
      'an export, barrel line or star re-export that no import reaches, left behind after its only importer went, and reads the whole tree',
  },
  {
    name: 'lint:generated-typechecked',
    kind: 'correctness',
    cmd: node('lint-generated-typechecked.mjs'),
    catches:
      'a generated binding carrying @ts-nocheck, so a generator change that breaks a caller passes the typecheck',
  },
  {
    name: 'lint:map-chrome-theme',
    kind: 'correctness',
    cmd: node('lint-map-chrome-theme.mjs'),
    catches: 'map chrome drawn from the base map instead of the app theme',
  },
  {
    name: 'lint:map-layer-colours',
    kind: 'correctness',
    cmd: node('lint-map-layer-colours.mjs'),
    catches:
      'a map layer builder drawing a theme colour, which stays the same over every base map instead of following the palette its surface passes',
  },
  {
    name: 'lint:chart-colour-roles',
    kind: 'correctness',
    cmd: node('lint-chart-colour-roles.mjs'),
    catches:
      'a chart reading gold, the direction pair or a wellness colour outside its role, or a retired chart or line alias, so a series takes a colour that means something else',
  },
  {
    name: 'lint:engine-client-casts',
    kind: 'correctness',
    cmd: node('lint-engine-client-casts.mjs'),
    catches:
      'an engine call cast through unknown to a hand-written shape, so a renamed export or field passes the typecheck and fails on the device',
  },
  {
    name: 'lint:em-dashes',
    kind: 'style',
    cmd: node('lint-em-dashes.mjs'),
    catches:
      'an em dash in prose, comments or a web page, written as the character or as its HTML reference, and reads the whole tree',
  },
  {
    name: 'lint:service-name',
    kind: 'style',
    cmd: node('lint-service-name.mjs'),
    catches:
      'the data service named with a capital first letter in copy, where it writes its name in lower case, and reads the whole tree',
  },
  {
    name: 'lint:jsdoc-tags',
    kind: 'style',
    cmd: node('lint-jsdoc-tags.mjs'),
    catches:
      'a JSDoc tag line (@param, @returns, @example, @throws, @fileoverview) in TypeScript, which style.md does not allow, and reads the whole tree',
  },
  {
    name: 'lint:question-titles',
    kind: 'style',
    paths: ['src/i18n/locales/', 'scripts/lib/', 'scripts/lint-question-titles.mjs'],
    cmd: node('lint-question-titles.mjs'),
    catches:
      'a settings group header or info title phrased as a clause opening with a question word where a noun belongs',
  },
  {
    name: 'lint:comment-line-refs',
    kind: 'style',
    cmd: node('lint-comment-line-refs.mjs'),
    catches: 'a comment citing a line number, which drifts, and reads the whole tree',
  },
  {
    name: 'lint:au-spelling',
    kind: 'style',
    cmd: node('lint-au-spelling.mjs'),
    catches: 'American spelling in our own identifiers and prose, and reads the whole tree',
  },
  {
    name: 'lint:sentence-case',
    kind: 'style',
    paths: ['src/i18n/locales/', 'scripts/lib/', 'scripts/lint-sentence-case.mjs'],
    cmd: node('lint-sentence-case.mjs'),
    catches: 'a Title Case label beside sentence-case ones, so one term reads two ways',
  },
  {
    name: 'lint:locale-ellipsis',
    kind: 'style',
    paths: ['src/i18n/locales/', 'scripts/lib/', 'scripts/lint-locale-ellipsis.mjs'],
    cmd: node('lint-locale-ellipsis.mjs'),
    catches:
      'three full stops written for an ellipsis in a locale value, which a line that adds its own then doubles',
  },
  {
    name: 'lint:locale-overrides',
    kind: 'correctness',
    cmd: node('lint-locale-overrides.mjs'),
    catches: 'a copied regional string masking a later change to its base translation',
  },
  {
    name: 'lint:widget-image-labels',
    kind: 'correctness',
    cmd: node('lint-widget-image-labels.mjs'),
    catches: 'a widget chart, route, body or tone image that a screen reader reaches with no words',
  },
  {
    name: 'lint:locale-bundles',
    kind: 'correctness',
    cmd: node('lint-locale-bundles.mjs'),
    catches:
      'a translation that drops or invents a placeholder, or a locale missing a plural form its counts select, which then reads in English',
  },
  {
    name: 'lint:locale-capitals',
    kind: 'style',
    paths: ['src/i18n/locales/', 'scripts/lib/', 'scripts/lint-locale-capitals.mjs'],
    cmd: node('lint-locale-capitals.mjs'),
    catches: 'a label stored in capitals, so the style and the string both claim the case',
  },
  {
    name: 'lint:tab-label-budget',
    kind: 'correctness',
    cmd: node('lint-tab-label-budget.mjs'),
    catches: 'a bottom tab label that truncates in a new or edited locale',
  },
  {
    name: 'lint:insight-valence',
    kind: 'correctness',
    cmd: node('lint-insight-valence.mjs'),
    catches: 'a punitive second-person insight string in the English base or regional copy',
  },
  {
    name: 'lint:audit-ids',
    kind: 'style',
    cmd: node('lint-audit-ids.mjs'),
    catches: 'a task tracker id in a comment, which rots, and reads the whole tree',
  },
  {
    name: 'lint:exhaustive-deps-disables',
    kind: 'style',
    paths: [
      'src/',
      'modules/veloqrs/src/',
      'scripts/lint-exhaustive-deps-disables.mjs',
      'scripts/lib/',
    ],
    cmd: node('lint-exhaustive-deps-disables.mjs'),
    catches:
      'an exhaustive-deps disable with no stated reason for omitting a dependency, or any disable in an effect that rebuilds its list from a key',
  },
  {
    name: 'lint:feature-imports',
    kind: 'style',
    paths: ['src/', 'scripts/lint-feature-imports.mjs', 'scripts/lib/'],
    cmd: node('lint-feature-imports.mjs'),
    catches: 'a new deep import between features, past the recorded baseline',
  },
  {
    name: 'lint:window-dimensions',
    kind: 'style',
    paths: ['src/', 'scripts/lint-window-dimensions.mjs', 'scripts/lib/'],
    cmd: node('lint-window-dimensions.mjs'),
    catches: 'a static Dimensions read that ignores rotation and split screen',
  },
  {
    name: 'lint:chart-window-width',
    kind: 'correctness',
    cmd: node('lint-chart-window-width.mjs'),
    catches: 'a chart sized from the window overflows a sheet or pane narrower than the window',
  },
  {
    name: 'lint:route-default-exports',
    kind: 'correctness',
    cmd: node('lint-route-default-exports.mjs'),
    catches:
      'a non-screen module under src/app registering as a route, so its link throws in a release build',
  },
  {
    name: 'lint:tsconfig-paths',
    kind: 'correctness',
    cmd: node('lint-tsconfig-paths.mjs'),
    catches:
      'a tsconfig path alias left pointing at a deleted directory, which reads as a real location and resolves nothing',
  },
  {
    name: 'lint:point-shape',
    kind: 'style',
    paths: ['src/', 'modules/veloqrs/src/', 'scripts/lint-point-shape.mjs', 'scripts/lib/'],
    cmd: node('lint-point-shape.mjs'),
    catches:
      'a second lat/lng point declaration, which typechecks beside LatLngShort and ignores a change to it',
  },
  {
    name: 'lint:generated-name-aliases',
    kind: 'style',
    paths: ['modules/veloqrs/src/', 'scripts/lint-generated-name-aliases.mjs', 'scripts/lib/'],
    cmd: node('lint-generated-name-aliases.mjs'),
    catches:
      'a generated engine export renamed on its way out of the veloqrs barrel, so one export has two names and every stub mirrors one',
  },
  {
    name: 'lint:retired-names',
    kind: 'style',
    paths: ['src/', 'modules/veloqrs/', 'scripts/lint-retired-names.mjs', 'scripts/lib/'],
    cmd: node('lint-retired-names.mjs'),
    catches:
      'the removed activity retention path coming back by name, in the store, the engine or the stream window comment',
  },
  {
    name: 'lint:verdict-palette',
    kind: 'style',
    paths: ['src/', 'scripts/lint-verdict-palette.mjs', 'scripts/lib/'],
    cmd: node('lint-verdict-palette.mjs'),
    catches: 'a verdict colour outside the shared palette',
  },
  {
    name: 'lint:mark-contrast',
    kind: 'style',
    paths: ['src/', 'scripts/lint-mark-contrast.mjs', 'scripts/lib/'],
    cmd: node('lint-mark-contrast.mjs'),
    catches:
      'success or warning used as a text, border or icon colour, below the contrast a mark needs',
  },
  {
    name: 'lint:press-feedback',
    kind: 'style',
    paths: ['src/', 'scripts/lint-press-feedback.mjs', 'scripts/lib/'],
    cmd: node('lint-press-feedback.mjs'),
    catches:
      'a new press target that shows no focus ring, a pressable with no pressed state, a rendered Touchable control, a press wrapper that skips the platform press answer, or an icon glyph that takes a press itself',
  },
  {
    name: 'lint:dialog-owner',
    kind: 'correctness',
    cmd: node('lint-dialog-owner.mjs'),
    catches:
      'a dialog raised with Alert.alert, which Android back and a scrim tap cannot dismiss, a failure notice titled with a bare generic error word, and a confirm button labelled Confirm rather than the action',
  },
  {
    name: 'lint:canvas-owner',
    kind: 'correctness',
    cmd: node('lint-canvas-owner.mjs'),
    catches:
      'a Skia canvas sized from layout or data growing past the GPU texture limit, which aborts the Android render thread with Invalid GrBackendTexture and kills the app',
  },
  {
    name: 'lint:modal-owner',
    kind: 'correctness',
    cmd: node('lint-modal-owner.mjs'),
    catches:
      'a modal opened with Modal from react-native, which under a top banner inherits the stack inset of zero and draws its controls under the status bar',
  },
  {
    name: 'lint:notice-owner',
    kind: 'correctness',
    cmd: node('lint-notice-owner.mjs'),
    catches:
      'a snackbar rendered outside the notice owner, which iOS does not announce and whose action times out under a screen reader',
  },
  {
    name: 'lint:external-link-owner',
    kind: 'correctness',
    cmd: node('lint-external-link-owner.mjs'),
    catches:
      'a web page opened outside the app with no way back, or a store link that does nothing on a device with no store',
  },
  {
    name: 'lint:haptics-owner',
    kind: 'style',
    paths: ['src/', 'scripts/lint-haptics-owner.mjs', 'scripts/lib/'],
    cmd: node('lint-haptics-owner.mjs'),
    catches: 'a haptic fired outside the one helper, with its own platform gate or no catch',
  },
  {
    name: 'lint:navigation-haptics',
    kind: 'correctness',
    cmd: node('lint-navigation-haptics.mjs'),
    catches:
      'a haptic fired again by the navigation helpers, which every press that only opens a screen or goes back reaches',
  },
  {
    name: 'lint:sheet-card-navigation',
    kind: 'correctness',
    cmd: node('lint-sheet-card-navigation.mjs'),
    catches:
      'a row in a map sheet card that pushes a detail screen, opening a second screen with its own sheet stacked over the first',
  },
  {
    name: 'lint:gesture-callbacks',
    kind: 'correctness',
    cmd: node('lint-gesture-callbacks.mjs'),
    catches:
      'a worklet handing a callback straight to the JS thread, which keeps every closed screen it belonged to',
  },
  {
    name: 'lint:sharing-owner',
    kind: 'correctness',
    cmd: node('lint-sharing-owner.mjs'),
    catches:
      'a second share path that skips the owner, so on Android the file reaches only the share chooser with no save to the device, the file goes out under its storage id or a generic type, the iPad popover points at nothing, or a missing share sheet fails silently',
  },
  {
    name: 'lint:switch-owner',
    kind: 'style',
    paths: ['src/', 'scripts/lint-switch-owner.mjs', 'scripts/lib/'],
    cmd: node('lint-switch-owner.mjs'),
    catches:
      'a switch drawing its own colours or carrying no name, so an off state falls under 3:1 or a screen reader reads no label',
  },
  {
    name: 'lint:hold-durations',
    kind: 'style',
    paths: ['src/', 'scripts/lint-hold-durations.mjs', 'scripts/lib/'],
    cmd: node('lint-hold-durations.mjs'),
    catches: 'a local hold drifting from its preview, deliberate or confirm class',
  },
  {
    name: 'lint:tap-targets',
    kind: 'style',
    paths: ['src/', 'scripts/lint-tap-targets.mjs', 'scripts/lib/'],
    cmd: node('lint-tap-targets.mjs'),
    catches:
      'an explicitly undersized pressable with no hit slop, or a literal hit slop that lets a target drift under the platform minimum',
  },
  {
    name: 'lint:rgba',
    kind: 'style',
    paths: ['src/', 'scripts/lint-rgba-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-rgba-literals.mjs'),
    catches: 'a colour literal outside the theme tokens',
  },
  {
    name: 'lint:unchecked-index',
    kind: 'style',
    // It runs tsc over the whole tree. On a 32-core host with no device build running, cold (no
    // incremental build info) it took 73.5 s and 88.1 s at a 1-minute load of 11 to 14, and warm
    // 9.3 s and 7.3 s at a load of 21. Beside a debug device build (Gradle assembleDebug and the
    // veloqrs Rust compile) on the same host, cold took 54.5 s at a load of 6.1 to 16.4 and 37.9 s
    // at 15.8 to 11.9, and warm 4.1 s at 11.9 to 11.1 and 4.9 s at 11.1 to 11.3. Two runs in a row
    // once exceeded the 120 s default under a device build, and their durations were not recorded.
    // The 300 s bound is about 3.4 times the slowest cold run measured so far.
    bound: 300,
    cmd: node('lint-unchecked-index.mjs'),
    catches:
      'a new index read that can be undefined, in a directory whose count under noUncheckedIndexedAccess only falls, and reads the whole tree',
  },
  {
    name: 'lint:connect-page-titles',
    kind: 'style',
    paths: ['web/connect/pages/', 'scripts/lint-connect-page-titles.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-page-titles.mjs'),
    catches:
      'a connect page drawing its own screen name as an h1 or h2 under the top bar, which already shows it, so the title appears twice',
  },
  {
    name: 'lint:connect-terms',
    kind: 'correctness',
    paths: ['src/i18n/locales/en-GB.json', 'scripts/lint-connect-terms.mjs'],
    cmd: node('lint-connect-terms.mjs'),
    catches:
      'a retired Connect term (ride for an activity, passes, attempts or visits for a count) reappears in a connectPage string',
  },
  {
    name: 'lint:connect-bare-controls',
    kind: 'style',
    paths: [
      'web/connect/',
      'scripts/connect-bare-controls-baseline.json',
      'scripts/lint-connect-bare-controls.mjs',
      'scripts/lib/',
    ],
    cmd: node('lint-connect-bare-controls.mjs'),
    catches:
      'a bare button, select or input in a connect page file instead of the kit in web/connect/ui, so controls differ page to page',
  },
  {
    name: 'lint:connect-icon-buttons',
    kind: 'correctness',
    paths: ['web/connect/', 'scripts/lint-connect-icon-buttons.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-icon-buttons.mjs'),
    catches:
      'an icon-only control shipped with no visible name, or a typed glyph standing in for an icon',
  },
  {
    name: 'lint:connect-alert-owner',
    kind: 'style',
    paths: ['web/connect/', 'scripts/lint-connect-alert-owner.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-alert-owner.mjs'),
    catches:
      'a refusal drawn as plain muted text with no tone or icon, because a page wrote role="alert" itself instead of using Alert from web/connect/ui',
  },
  {
    name: 'lint:connect-mantine',
    kind: 'correctness',
    paths: ['web/connect/', 'scripts/lint-connect-mantine.mjs', 'scripts/lib/'],
    cmd: node('lint-connect-mantine.mjs'),
    catches:
      "a Mantine import outside web/connect/ui, or ColorSchemeScript, an inline script the page's strict script-src blocks so the page boots without its colour scheme",
  },
  {
    name: 'lint:connect-i18n-namespaces',
    kind: 'correctness',
    paths: [
      'web/connect/',
      'src/i18n/locales/',
      'scripts/lint-connect-i18n-namespaces.mjs',
      'scripts/lib/',
    ],
    cmd: node('lint-connect-i18n-namespaces.mjs'),
    catches:
      'a connect page calling t() under a namespace its locale chunk does not carry, so the reader sees a raw translation key where the words belong, on a label, a toast or a confirm',
  },
  {
    name: 'lint:local-card-surfaces',
    kind: 'style',
    paths: ['src/', 'scripts/lint-local-card-surfaces.mjs', 'scripts/lib/'],
    cmd: node('lint-local-card-surfaces.mjs'),
    catches:
      'a component drawing its own rounded card surface or card elevation instead of rendering Card, which gives its card a different edge from the cards beside it',
  },
  {
    name: 'lint:hand-rolled-buttons',
    kind: 'style',
    paths: ['src/', 'scripts/lint-hand-rolled-buttons.mjs', 'scripts/lib/'],
    cmd: node('lint-hand-rolled-buttons.mjs'),
    catches:
      "a new hand-built button instead of the shared one, or Paper's IconButton, which takes no label and reaches a screen reader unnamed",
  },
  {
    name: 'lint:heading-tokens',
    kind: 'style',
    paths: ['src/', 'scripts/lint-heading-tokens.mjs', 'scripts/lib/'],
    cmd: node('lint-heading-tokens.mjs'),
    catches:
      'a title styled as a section or card title by hand, with no header role for heading navigation',
  },
  {
    name: 'lint:icon-sizes',
    kind: 'style',
    paths: ['src/', 'scripts/lint-icon-sizes.mjs', 'scripts/lib/'],
    cmd: node('lint-icon-sizes.mjs'),
    catches:
      "an icon drawn at a size the guide does not have, so one screen's glyph reads larger than its neighbour's",
  },
  {
    name: 'lint:row-chevrons',
    kind: 'style',
    paths: ['src/', 'scripts/lint-row-chevrons.mjs', 'scripts/lib/'],
    cmd: node('lint-row-chevrons.mjs'),
    catches:
      'a disclosure chevron or typed › drawn beside the shared Row, or one on a row that acts rather than opens',
  },
  {
    name: 'lint:single-line-text',
    kind: 'style',
    paths: ['src/', 'scripts/lint-single-line-text.mjs', 'scripts/lib/'],
    cmd: node('lint-single-line-text.mjs'),
    catches:
      'a number, date or name held to one line and cut off with an ellipsis, past the recorded baseline, instead of shrinking through FitText or wrapping through NameText',
  },
  {
    name: 'lint:button-row-siblings',
    kind: 'style',
    paths: ['src/', 'scripts/lint-button-row-siblings.mjs', 'scripts/lib/'],
    cmd: node('lint-button-row-siblings.mjs'),
    catches:
      'a new row of flex: 1 Button siblings outside ButtonRow, which breaks a label inside a word when a share is narrower than its longest word',
  },
  {
    name: 'lint:empty-state-styles',
    kind: 'style',
    paths: ['src/', 'scripts/lint-empty-state-styles.mjs', 'scripts/lib/'],
    cmd: node('lint-empty-state-styles.mjs'),
    catches: 'a new hand-rolled empty state style instead of the shared EmptyState',
  },
  {
    name: 'lint:font-size-pluck',
    kind: 'style',
    paths: ['src/', 'scripts/lint-font-size-pluck.mjs', 'scripts/lib/'],
    cmd: node('lint-font-size-pluck.mjs'),
    catches:
      "a text style built from one role's size, line height or weight and the rest set by hand, which drops the role's tracking and figures",
  },
  {
    name: 'lint:floor-type-styles',
    kind: 'style',
    paths: ['src/', 'scripts/lint-floor-type-styles.mjs', 'scripts/lib/'],
    cmd: node('lint-floor-type-styles.mjs'),
    catches:
      'a sentence or a new label set at the 9 or 10px floor, except licence and attribution text',
  },
  {
    name: 'lint:style-font-weight',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'font-weight'),
    catches:
      'a font weight written by hand instead of read from a typography role, or a weight of 500, which a platform with static font files draws as 400 or 600',
  },
  {
    name: 'lint:style-line-height',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'line-height'),
    catches:
      'a line height written by hand, which drifts from the size it was paired with in the typography role',
  },
  {
    name: 'lint:style-letter-spacing',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'letter-spacing'),
    catches: 'tracking written by hand instead of read from a typography role',
  },
  {
    name: 'lint:style-font-family',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'font-family'),
    catches: 'a font family named in a component, which bypasses the type scale and a font change',
  },
  {
    name: 'lint:style-font-style',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'font-style'),
    catches: 'italic text, which the design language does not draw',
  },
  {
    name: 'lint:style-border-width',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'border-width'),
    catches: 'a border or rule width written by hand, a fourth hairline weight nobody chose',
  },
  {
    name: 'lint:style-stroke-width',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'stroke-width'),
    catches:
      'a chart or glyph stroke width written by hand, so two charts draw the same line at two weights',
  },
  {
    name: 'lint:style-icon-size',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'icon-size'),
    catches: 'an icon drawn at a size written by hand, off the icon ladder',
  },
  {
    name: 'lint:style-shadow',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'shadow'),
    catches:
      'an elevation or shadow written by hand instead of a shadows preset, which drifts between platforms',
  },
  {
    name: 'lint:style-opacity',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'opacity'),
    catches: 'an opacity written by hand instead of an opacity step',
  },
  {
    name: 'lint:style-alpha',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'alpha'),
    catches:
      'a colour alpha written by hand, through colorWithOpacity or a hex suffix, instead of an opacity step',
  },
  {
    name: 'lint:style-status-tints',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'status-tint'),
    catches:
      'a notice ground or edge tinted from a status hue by hand, which disagrees with the banner of its tone',
  },
  {
    name: 'lint:style-z-index',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'z-index'),
    catches:
      'a layer written by hand, so two floating pieces can share a layer or cover each other',
  },
  {
    name: 'lint:style-motion',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'motion'),
    catches: 'an animation duration or delay written by hand instead of a named duration',
  },
  {
    name: 'lint:style-size',
    kind: 'style',
    paths: [
      'src/',
      'scripts/lint-style-literals.mjs',
      'scripts/style-size-geometry.json',
      'scripts/lib/',
    ],
    cmd: node('lint-style-literals.mjs', '--class', 'size'),
    catches:
      'an icon tile, avatar, dot or handle sized by hand, so the same element draws at two sizes on two screens, or a new size no token or listed geometry accounts for',
  },
  {
    name: 'lint:style-containers',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'container'),
    catches:
      'a card, button, chip, field, banner, sheet header or row drawn by hand outside src/shared/ui',
  },
  {
    name: 'lint:style-badges',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'badge'),
    catches: 'a new hand-built badge or pill with its own radius, padding and tint',
  },
  {
    name: 'lint:style-theme-imports',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'theme-import'),
    catches: 'a style value imported from inside src/theme rather than its one index',
  },
  {
    name: 'lint:style-combos',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'style-combo'),
    catches:
      'a text role and its colour, a row layout or a screen ground restated in a StyleSheet, so the same element draws differently on two screens',
  },
  {
    name: 'lint:style-layout-constants',
    kind: 'style',
    paths: ['src/', 'scripts/lint-style-literals.mjs', 'scripts/lib/'],
    cmd: node('lint-style-literals.mjs', '--class', 'layout-constant'),
    catches:
      'a gap, radius, padding or margin constant set to a bare number, which the scale rules that read style properties do not see',
  },
  {
    name: 'check:style-owners',
    kind: 'style',
    paths: ['src/', 'scripts/check-style-owners.mjs', 'scripts/run-guards.mjs', 'scripts/lib/'],
    cmd: node('check-style-owners.mjs'),
    catches:
      'a style property key with no token owner in src/theme and no guard, so a new class of style value arrives unowned',
  },
  {
    name: 'lint:reduce-motion',
    kind: 'correctness',
    cmd: node('lint-reduce-motion.mjs'),
    catches: 'motion that ignores Reduce Motion',
  },
  {
    name: 'lint:modal-sheets',
    kind: 'style',
    paths: ['src/', 'scripts/lint-modal-sheets.mjs', 'scripts/lib/'],
    cmd: node('lint-modal-sheets.mjs'),
    catches: 'a hand-built Modal sheet instead of a formSheet route',
  },
  {
    name: 'lint:react-native-text',
    kind: 'style',
    paths: ['src/', 'scripts/lint-react-native-text.mjs', 'scripts/lib/'],
    cmd: node('lint-react-native-text.mjs'),
    catches:
      "a new react-native Text, which skips the Material 3 type and colour defaults Android takes from Paper's",
  },
  {
    name: 'check:sheet-scroll',
    kind: 'correctness',
    cmd: node('check-sheet-scroll.mjs'),
    catches: 'a sheet whose content scrolls down and never back up on Android',
  },
  {
    name: 'lint:sheet-headers',
    kind: 'style',
    paths: ['src/', 'scripts/lint-sheet-headers.mjs', 'scripts/lib/'],
    cmd: node('lint-sheet-headers.mjs'),
    catches: 'a sheet route drawing its own title row and dismissal instead of SheetHeader',
  },
  {
    name: 'lint:roleless-pressables',
    kind: 'style',
    paths: ['src/', 'scripts/lint-roleless-pressables.mjs', 'scripts/lib/'],
    cmd: node('lint-roleless-pressables.mjs'),
    catches:
      'a new press target outside the shared ui, an icon taking a press among them, that a screen reader announces with no role, or one anywhere with a role and no label or text, announced as "button" alone',
  },
  {
    name: 'lint:untranslated-labels',
    kind: 'correctness',
    cmd: node('lint-untranslated-labels.mjs'),
    catches:
      'a new English sentence or accessibility label written into JSX, which reads in English whatever the app language is',
  },
  {
    name: 'lint:bash-empty-arrays',
    kind: 'correctness',
    cmd: node('lint-bash-empty-arrays.mjs'),
    catches:
      'an unguarded array expansion under set -u in a Maestro script, which passes on bash 5 and stops the suite on macOS bash 3.2',
  },
  {
    name: 'lint:native-header',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'native-header'),
    catches:
      'a screen drawing its own back button or header row, or the root stack turning the native header off',
  },
  {
    name: 'lint:large-title-scroll',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'large-title-scroll'),
    catches:
      'a large-title route whose scroll view does not inset its content, which leaves the content under the title at rest on iOS',
  },
  {
    name: 'lint:ground-token-text',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'ground-token-text'),
    catches: 'a ground token colouring text, a hue that answers to no contrast bar',
  },
  {
    name: 'lint:disabled-ink-content',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'disabled-ink-content'),
    catches: 'disabled-grade ink on live content',
  },
  {
    name: 'lint:dark-counterpart',
    kind: 'style',
    paths: ['src/', 'scripts/lint-source-rules.mjs', 'scripts/lib/'],
    cmd: node('lint-source-rules.mjs', '--rule', 'dark-counterpart'),
    catches: 'a light-only text, ground or border colour drawn in dark mode',
  },
  {
    name: 'lint:light-only-roles',
    kind: 'style',
    paths: ['src/', 'scripts/lint-light-only-roles.mjs', 'scripts/lib/'],
    cmd: node('lint-light-only-roles.mjs'),
    catches:
      'a bare light primary drawn on a dark ground, or a raw brand ramp step read outside the theme, in a file whose count only falls',
  },
  {
    name: 'lint:dimmed-text',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs', '--rule', 'dimmed-text'),
    catches:
      'text dimmed below its token by a style opacity or a colour built at an alpha, which the token contrast test cannot see',
  },
  {
    name: 'lint:widget-layouts',
    kind: 'correctness',
    cmd: node('lint-widget-layouts.mjs'),
    catches:
      'a widget layout holding a view a launcher refuses to inflate, or a match_parent child beside weighted columns squeezing them to 0 wide',
  },
  {
    name: 'lint:widget-face',
    kind: 'correctness',
    cmd: node('lint-widget-face.mjs'),
    catches:
      "a widget label that names no font family or a platform one, which a launcher draws in the phone's own sans beside labels in the app's face",
  },
  {
    name: 'lint:widget-kotlin-arity',
    kind: 'correctness',
    cmd: node('lint-widget-kotlin-arity.mjs'),
    catches:
      'a widget Kotlin call passing more arguments than its helper declares, which leaves the tracked source uncompilable in a fresh Android project',
  },
  {
    name: 'lint:widget-text-probes',
    kind: 'correctness',
    cmd: node('lint-widget-text-probes.mjs'),
    catches:
      'an iOS widget text the capture test never judges, so a cut-off line ships with the capture green',
  },
  {
    name: 'lint:module-link',
    kind: 'environment',
    cmd: node('lint-module-link.mjs'),
    catches:
      "node_modules/veloqrs pointing at a third tree, so a build anywhere ships that tree's engine, and reads the whole tree",
  },
  {
    name: 'lint:node-modules-link',
    kind: 'environment',
    cmd: node('lint-node-modules-link.mjs'),
    catches:
      "a job tree's node_modules linked to another job tree's install, which lacks packages the Jest config names and fails the suite at config validation, and reads the whole tree",
  },
  {
    name: 'lint:worktree-config',
    kind: 'environment',
    cmd: node('lint-worktree-config.mjs'),
    catches:
      'core.bare or user.email a leaked test fixture wrote onto the main checkout, and reads the whole tree',
  },
  {
    name: 'lint:tracematch-clone',
    kind: 'environment',
    cmd: node('lint-tracematch-clone.mjs'),
    catches:
      "a worktree's tracematch tree shared with the main checkout, so one job commits another's detector edits, and reads the whole tree",
  },
  {
    name: 'lint:cargo-config-reach',
    kind: 'environment',
    cmd: node('lint-cargo-config-reach.mjs'),
    catches:
      'a worktree outside the directory whose cargo config caps jobs and names the corpus, and reads the whole tree',
  },
  {
    name: 'check:no-install-gate',
    kind: 'style',
    cmd: node('check-no-install-gate.mjs'),
    catches:
      'a Play Integrity, Play Licensing, App Attest or install-source check entering the app or the proxy, which gates a feature on a store install and breaks it on the sideloaded and source builds, and reads the whole tree',
  },
];

const SETS = {
  commit: ['correctness', 'data'],
  data: ['data'],
  landing: ['correctness', 'data', 'style'],
  land: ['correctness', 'data', 'style', 'environment', 'build', 'merge'],
  all: ['correctness', 'data', 'style', 'environment', 'build', 'merge'],
  environment: ['environment'],
};

// The sets the land gates run, which skip a guard whose paths the landing does not touch.
const SCOPED_SETS = new Set(['land', 'data', 'landing']);

// The lines git prints for `args`, run without the environment a hook hands down.
function gitLines(...args) {
  return execFileSync('git', args, {
    env: gitFreeEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .split('\n')
    .filter(Boolean);
}

// The whole-tree guards read the index, which is the tree under judgement in a
// hook and a stale base by hand: a build left unstaged would pass as its base.
function unstagedPaths() {
  return [
    ...new Set([
      ...gitLines('diff', '--name-only'),
      ...gitLines('ls-files', '-o', '--exclude-standard'),
    ]),
  ];
}

const DEFAULT_BOUND = 120;
const TIMEOUT_RETRIES = 1;

const boundOf = (guard) => guard.bound ?? DEFAULT_BOUND;

// Process groups still running, so that a runner ending early takes its guards with it.
const live = new Set();

function killGroup(pid) {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // The group has already ended.
  }
}

process.on('exit', () => {
  for (const pid of live) killGroup(pid);
});
for (const [signal, status] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
]) {
  process.once(signal, () => process.exit(status));
}

// One run of a guard as a process group of its own, so the bound kills the guard and the
// processes it started together. The bound settles the run without waiting for the pipes to
// close, since a child that escaped the group could hold them open.
function attempt(guard, set) {
  return new Promise((resolve) => {
    const [bin, ...args] = guard.cmd;
    const started = Date.now();
    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, VELOQ_GUARD_SET: set },
      detached: true,
    });
    live.add(child.pid);
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const finish = (result) => {
      clearTimeout(timer);
      live.delete(child.pid);
      resolve({ guard, output, ms: Date.now() - started, ...result });
    };
    const timer = setTimeout(
      () => {
        killGroup(child.pid);
        finish({ code: 124, timedOut: true });
      },
      boundOf(guard) * 1000
    );
    child.on('close', (code) => finish({ code, timedOut: false }));
    child.on('error', (error) => finish({ code: 127, output: String(error), timedOut: false }));
  });
}

// A freeze is retried once, since a guard frozen before its script starts has judged nothing.
// A rule failure is not retried.
async function run(guard, set) {
  let result = await attempt(guard, set);
  for (let retry = 0; retry < TIMEOUT_RETRIES && result.timedOut; retry++) {
    result = { ...(await attempt(guard, set)), retried: true };
  }
  return result;
}

// The files the landing changes, or null when the range cannot be read: no base, a base
// the repository lacks, or not a repository. Then every guard runs. The working tree and its
// untracked files count too: a job's gate runs before its work is committed, and a landing's
// tree is clean, so the two agree there.
function landedPaths(base) {
  if (!base) return null;
  try {
    return [
      ...new Set([
        ...gitLines('diff', '--name-only', base),
        ...gitLines('ls-files', '-o', '--exclude-standard'),
      ]),
    ];
  } catch {
    return null;
  }
}

async function runAll(guards, limit, set) {
  const results = [];
  let next = 0;
  async function worker() {
    while (next < guards.length) results.push(await run(guards[next++], set));
  }
  await Promise.all(Array.from({ length: Math.min(limit, guards.length) }, worker));
  return results;
}

async function main() {
  const argv = process.argv.slice(2);
  const set = argv.includes('--set') ? argv[argv.indexOf('--set') + 1] : 'all';
  if (!SETS[set]) {
    console.error(
      `run-guards: unknown set "${set}", expected one of ${Object.keys(SETS).join(', ')}`
    );
    process.exit(2);
  }
  const source = argv.includes('--guards')
    ? JSON.parse(readFileSync(argv[argv.indexOf('--guards') + 1], 'utf8'))
    : GUARDS;
  // The landing set is the commit set and the style guards: a job's commit runs no hook, so a
  // whole-tree guard the land gate left out reached main unjudged and then refused every commit
  // and every hand landing made on top of it.
  const guards = source.filter((g) => SETS[set].includes(g.kind));
  if (argv.includes('--json')) {
    console.log(JSON.stringify(guards, null, 2));
    return;
  }
  if (argv.includes('--list')) {
    for (const g of guards) console.log(`${g.kind.padEnd(12)} ${g.name.padEnd(26)} ${g.catches}`);
    return;
  }
  if (argv.includes('--planned')) {
    const plan = planGuards(guards, landedPaths(process.env.VELOQ_MERGE_BASE));
    for (const g of plan.run) console.log(g.name);
    return;
  }

  if (set === 'all') {
    const unstaged = unstagedPaths();
    if (unstaged.length > 0) {
      console.error(
        `run-guards: the guards read the index, so these would be judged as their base. git add them first:\n${unstaged.map((p) => `  ${p}`).join('\n')}`
      );
      process.exit(1);
    }
  }

  let toRun = guards;
  if (SCOPED_SETS.has(set)) {
    const plan = planGuards(guards, landedPaths(process.env.VELOQ_MERGE_BASE));
    toRun = plan.run;
    for (const g of plan.skipped) {
      console.log(
        `run-guards: skipped ${g.name}, the landing touches none of ${g.paths.join(' ')}`
      );
    }
  }

  const limit = guardWorkers();
  const started = Date.now();
  const results = await runAll(toRun, limit, set);
  const failed = results.filter((r) => r.code !== 0);
  for (const r of failed) {
    if (r.timedOut) {
      console.error(
        `\n--- ${r.guard.name} timed out twice at its ${boundOf(r.guard)} s bound, so it never returned (${r.guard.kind}); this is a timeout, not a rule failure`
      );
      continue;
    }
    console.error(
      `\n--- ${r.guard.name} failed (${r.guard.kind}), guarding against ${r.guard.catches}`
    );
    process.stderr.write(r.output.endsWith('\n') ? r.output : `${r.output}\n`);
  }
  for (const r of results.filter((x) => x.retried && x.code === 0)) {
    console.log(
      `run-guards: ${r.guard.name} did not return within its ${boundOf(r.guard)} s bound, and passed on its retry`
    );
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (failed.length > 0) {
    if (process.env.VELOQ_GUARD_KINDS_REPORT) {
      const kinds = [...new Set(failed.map((r) => r.guard.kind))].sort();
      writeFileSync(process.env.VELOQ_GUARD_KINDS_REPORT, `${kinds.join(' ')}\n`);
    }
    console.error(
      `\nrun-guards: ${failed.length} of ${results.length} ${set} guards failed in ${seconds} s`
    );
    process.exit(1);
  }
  console.log(`run-guards: ${results.length} ${set} guards passed in ${seconds} s`);
}

main();
