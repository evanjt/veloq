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
//   canary       correctness, data and build guards: every kind the canary judges, no style
//   all          every kind but the worktree checks, run by CI through `npm run audit` and the sweep
//   environment  the worktree checks alone, `npm run doctor`
//
// The landing gate runs the commit set and its canary the canary set.
// The merge gates run no guard.
//
// Usage: node scripts/run-guards.mjs [--set commit|canary|all|environment]
//          [--list | --json]
//        node scripts/run-guards.mjs --only <name> [-- args]
// `--only` runs the one guard of that name from the registry, whatever its set, with the
// arguments after `--` appended to its command, and exits with its status. An unknown name
// exits 2. `npm run guard -- <name> [args]` is the same.
// GUARD_WORKERS sets how many run at once, 4 when unset.
// Each guard is killed at its `bound`, in seconds, with every process it started. The default
// is 120 s, about three times the slowest warm guard, which took 39 s when measured under a load
// average of 8 on 4 cores. A guard that freezes is retried once, and one that freezes twice is
// reported as a timeout naming its bound, not as a rule failure.
// `--guards <file.json>` swaps the list for a test's own, the way `--root` does in
// the lints.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { guardWorkers } from './lib/guardWorkers.mjs';
import { gitFreeEnv } from './lib/indexedSources.mjs';

const node = (script, ...args) => ['node', `scripts/${script}`, ...args];
const tsx = (script, ...args) => ['npx', 'tsx', `scripts/${script}`, ...args];

// correctness: a violation is a broken build, a wrong number or a crash.
// data: a violation loses stored data or breaks an upgrade, so pre-commit runs these too.
// style: the code works either way, and the guard keeps it consistent.
// environment: the worktree this runs in is set up wrongly, not the code.
// build: correctness checks that need the host compiler, run in CI.
const GUARDS = [
  {
    name: 'check:install-scripts',
    kind: 'correctness',
    cmd: node('check-install-scripts.mjs'),
    catches: 'an unreviewed dependency install script leaving native package binaries absent',
  },
  {
    name: 'check:install-scripts:site',
    kind: 'correctness',
    cmd: node('check-install-scripts.mjs', '--root', 'site'),
    catches:
      'an unreviewed install script in the site dependencies, which CI installs without scripts',
  },
  {
    name: 'check:install-scripts:oauth-proxy',
    kind: 'correctness',
    cmd: node('check-install-scripts.mjs', '--root', 'oauth-proxy'),
    catches:
      'an unreviewed install script in the OAuth proxy dependencies, which CI installs without scripts',
  },
  {
    name: 'check:capture-scripts-load',
    kind: 'correctness',
    cmd: node('check-capture-scripts-load.mjs'),
    catches:
      'a React Native or Expo import reaching the docs capture scripts under tsx, which leaves every docs walk uncapturable',
  },
  {
    name: 'check:no-mlkit',
    kind: 'correctness',
    cmd: node('check-no-mlkit.mjs'),
    catches:
      'expo-camera linking ML Kit, whose diagnostics and installation id the privacy page and store declarations deny',
  },
  {
    name: 'check:script-modes',
    kind: 'correctness',
    cmd: node('check-script-modes.mjs'),
    catches:
      'a shell script in scripts/ that starts with a shebang and is tracked without the executable bit, so running it by path fails with Permission denied on every checkout',
  },
  {
    name: 'check:staged-gitlinks',
    kind: 'correctness',
    cmd: node('check-staged-gitlinks.mjs'),
    catches:
      'a directory a tool left inside the checkout staged as a gitlink, a pointer to a nested repository that resolves in no other checkout, committed past every gate',
  },
  {
    name: 'check:schema-golden',
    kind: 'data',
    cmd: node('check-schema-golden.mjs'),
    catches:
      'a schema version raised without its fresh-install golden file, which passes every commit check and fails only the migration tests a batch later',
  },
  {
    name: 'check:table-registrations',
    kind: 'data',
    cmd: node('check-table-registrations.mjs'),
    catches:
      'a new table missing its owner declaration, its wipe on clear, its seeded backup row or its migration checksum, each of which a Rust test finds only on its own run',
  },
  {
    name: 'check:sealed-releases',
    kind: 'data',
    cmd: node('check-sealed-releases.mjs'),
    catches:
      'a build past the first sealing release with no sealed archive for it in SEALED_RELEASES, so the later-version restore test opens nothing and a new build cannot restore the backup an athlete holds',
  },
  {
    name: 'check:android-jvm-modules',
    kind: 'correctness',
    cmd: node('check-android-jvm-modules.mjs'),
    catches:
      'an Android module with tracked JVM tests that the CI unit-test step or test:android:unit never runs, so its tests run nowhere',
  },
  {
    name: 'check:spawn-errors',
    kind: 'correctness',
    cmd: node('check-spawn-errors.mjs'),
    catches:
      'a spawnSync in a script an operator waits on a lock for that does not report why the command could not start, so the run ends with a bare exit 1 after the wait',
  },
  {
    name: 'check:generated-files',
    kind: 'correctness',
    cmd: node('check-generated-files.mjs'),
    catches:
      'a file the landing regenerates that .gitattributes does not mark merge=regenerated, so two branches that each change it conflict as text',
  },
  {
    name: 'check:typed-mocks',
    kind: 'correctness',
    cmd: node('check-typed-mocks.mjs'),
    catches:
      'a test that mocks the record backup export hook or the activity detail read without its typed factory, so a field added to the real type crashes every suite whose literal lacks it instead of failing the type check where the field is added',
  },
  {
    name: 'check:connect-storage-sites',
    kind: 'correctness',
    cmd: node('check-connect-storage-sites.mjs'),
    catches:
      'the connect page reading or writing localStorage, sessionStorage, indexedDB or caches outside its storage owner, so a key of the athlete is kept in a place the one erase never reaches',
  },
  {
    name: 'check:garmin-key-sites',
    kind: 'correctness',
    cmd: node('check-garmin-key-sites.mjs'),
    catches:
      'the Garmin key read or written by a file outside the connector and the sign-out path, away from the keychain options',
  },
  {
    name: 'check:ride-holder-sites',
    kind: 'correctness',
    cmd: node('check-ride-holder-sites.mjs'),
    catches:
      "a ride's source decided from its key's prefix or an intervals_id column outside the holder owner, so a ride a new source holds is deleted or asked for by the wrong rule",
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
    // A landing regenerates the bindings when a Rust source changed, but a landing that skipped the
    // regeneration, or left an export's removal out of it, committed bindings naming a symbol the
    // engine no longer has, and only the native link failed. The canary judges the landed head, so
    // it runs the check too.
    kind: 'build',
    // It compiles Rust on a cold cache, which takes longer than the 120 s default on a CI runner.
    bound: 300,
    cmd: node('check-bindings-fresh.mjs'),
    catches:
      'stale generated bindings after a Rust signature or doc comment changes its UniFFI checksum',
  },
  {
    name: 'check:apple-crypto',
    kind: 'build',
    cmd: node('check-apple-crypto.mjs'),
    catches:
      'an Apple build carrying its own copy of a DTLS cipher for the remote link, or its own SHA-256 and HMAC for the pairing proof',
  },
  {
    name: 'check:export-compliance',
    kind: 'correctness',
    cmd: node('check-export-compliance.mjs'),
    catches:
      "a store build that is asked the encryption question at every upload because the declaration is missing, or one declaring non-exempt encryption for standard TLS and DTLS that protect only the app's own traffic",
  },
  {
    name: 'check:tracematch-docs',
    kind: 'build',
    // It compiles Rust on a cold cache, which takes longer than the 120 s default on a CI runner.
    bound: 300,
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
    cmd: node('check-licence-coverage.mjs'),
    catches:
      'a direct shipped dependency missing its in-app licence or repository and notice entry, or a released binary or wheel dependency missing from the notice binaries section',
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
    name: 'check:expo-sdk',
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
    name: 'check:no-private-data',
    kind: 'correctness',
    cmd: ['bash', 'scripts/check-no-private-data.sh', '--all'],
    catches:
      'a GPS track, a database, a private/ file or a real whole-account export (its index, summaries or nested ride archive) tracked from a hookless commit, which stays public once pushed',
  },
  {
    name: 'check:vendor-patches',
    kind: 'correctness',
    cmd: node('check-vendor-patches.mjs'),
    catches:
      'a change made to a vendored decoder and left out of vendor/patches, which vendor/refresh.sh then drops',
  },
  {
    name: 'check:oauth-proxy-types',
    kind: 'correctness',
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
    name: 'check:sports',
    kind: 'correctness',
    cmd: tsx('generate-sport-taxonomy.ts', '--check'),
    catches: 'the generated sport taxonomy drifting from its Rust source',
  },
  {
    name: 'check:readable',
    kind: 'correctness',
    cmd: tsx('generate-readable-table.ts', '--check'),
    catches:
      'a format the import walk learns, or a type it names, missing from the picker, the opened and shared file types, Connect or the share filter, so a file the phone reads is refused before it reaches the walk',
  },
  {
    name: 'check:trend',
    kind: 'correctness',
    cmd: tsx('generate-trend-table.ts', '--check'),
    catches: 'the generated trend table drifting from its Rust source',
  },
  {
    name: 'check:name-lists',
    kind: 'correctness',
    cmd: node('check-name-lists.mjs'),
    catches:
      'a name renamed on one side of a Swift, Kotlin, Rust, TypeScript or generated-catalogue pair and not the other, which compiles on both and fails on a device as a push never enriched, a widget that never decodes or a missing string',
  },
  {
    name: 'ffi:reach',
    kind: 'correctness',
    cmd: tsx('ffi-usage-report.ts', '--check'),
    catches:
      'an engine export no TypeScript caller reaches and no list accounts for, or a list row for an export that is now called or gone, an EngineClient method no production code calls, left for the next caller to reach for a fact a screen read already serves, or an engine method only tests call, or none call, that the checked-in list does not account for',
  },
  {
    name: 'lint:engine-client-forwards',
    kind: 'style',
    cmd: node('lint-engine-client-forwards.mjs'),
    catches:
      'a client member that only hands itself to a delegate, a second door to a function the bound namespace already exports',
  },
  {
    name: 'check:gallery-coverage',
    kind: 'style',
    cmd: node('check-gallery-coverage.mjs'),
    catches:
      'a shared UI component added with no gallery entry, so the design discussion has no picture of it and the gallery drifts the way the screen captures did',
  },
  {
    name: 'lint:connect-css',
    kind: 'style',
    cmd: node('lint-connect-css.mjs'),
    catches:
      'a colour, a spacing, radius, border or font-size length, or a z-index number written into the connect page past the generated token file, so the page drifts from the app and a dialog paints under a sticky header',
  },
  {
    name: 'lint:connect-data-attributes',
    kind: 'correctness',
    cmd: node('lint-connect-data-attributes.mjs'),
    catches:
      'a state flag a connect page sets on an element that no stylesheet, test or lookup reads, so the state is set and never shown',
  },
  {
    name: 'lint:connect-day-format',
    kind: 'correctness',
    cmd: node('lint-connect-day-format.mjs'),
    catches:
      'a connect page that prints an ISO day in a table cell, an axis or a palette row beside days the page locale writes, so one page shows two date formats',
  },
  {
    name: 'lint:connect-unit-text',
    kind: 'correctness',
    cmd: node('lint-connect-unit-text.mjs'),
    catches:
      'a connect page that ends a figure with a hand-written kg, °C or metre unit, so an athlete who reads imperial sees metric beside charts and tiles that convert',
  },
  {
    name: 'lint:connect-css-elements',
    kind: 'style',
    cmd: node('lint-connect-css-elements.mjs'),
    catches:
      'a page stylesheet naming a kit `ui-` class, so a component is styled in two places, or a bare svg, section, table, td or th, which restyles every such element on the page, so a kit chart stretches to its card and a kit table shrink-wraps',
  },
  {
    name: 'lint:connect-contrast',
    kind: 'correctness',
    cmd: node('lint-connect-contrast.mjs'),
    catches:
      'a text or link colour under 4.5:1 on a connect ground in either scheme, such as a link that read the button fill and drew 3.8:1 on the dark page',
  },
  {
    name: 'crash:guard',
    kind: 'correctness',
    cmd: node('crash-guard-sweep.mjs'),
    catches: 'an unguarded JSON.parse, which throws on a malformed string',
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
    name: 'check:rust-library-opens',
    kind: 'correctness',
    cmd: node('check-rust-library-opens.mjs'),
    catches:
      'a library connection opened without the key, which reads a keyed library as damaged and sets it aside',
  },
  {
    name: 'check:rust-embeds',
    kind: 'correctness',
    cmd: node('check-rust-embeds.mjs'),
    catches:
      'a vendored or new Rust source embedding a path the tree lacks, such as a crate shipped without its test fixture, which stops every native build before Cargo runs',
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
    name: 'lint:hermes-intl',
    kind: 'correctness',
    cmd: node('lint-hermes-intl.mjs'),
    catches:
      'a new Intl.RelativeTimeFormat, ListFormat, DisplayNames, Segmenter or PluralRules that Hermes on Android lacks, which throws on the device and passes Jest on Node',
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
    name: 'check:muscle-polygons',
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
    name: 'check:background-job-tokens',
    kind: 'correctness',
    cmd: node('generate-background-job-tokens.mjs', '--check'),
    catches:
      'a job added to the engine with no entry in the app table of titles, icons and purposes',
  },
  {
    name: 'check:activity-window',
    kind: 'correctness',
    cmd: node('generate-activity-window.mjs', '--check'),
    catches:
      'a Rust activity window change leaving the settings range and empty library answer stale',
  },
  {
    name: 'lint:engine-surface',
    kind: 'correctness',
    cmd: node('lint-engine-surface.mjs'),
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
    name: 'lint:job-slot',
    kind: 'correctness',
    cmd: node('lint-job-slot.mjs'),
    catches:
      'a background pass that frees its one-run flag on its last line, so a panic leaves every later start answering busy',
  },
  {
    name: 'lint:connect-theme-subset',
    kind: 'style',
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
    cmd: node('lint-intervals-paths.mjs'),
    catches:
      'an intervals.icu request built outside the endpoint module, which a second data source could not be put behind',
  },
  {
    name: 'lint:intervals-source',
    kind: 'style',
    cmd: node('lint-intervals-source.mjs'),
    catches:
      'an intervals.icu request that calls the endpoint module past the session, or the intervals.icu session named past the live source owner, bypassing the source boundary a second data source is put behind',
  },
  {
    name: 'check:one-index-reader',
    kind: 'correctness',
    cmd: node('check-one-index-reader.mjs'),
    catches:
      'a second copy of the git index walk in scripts/, which reads the object headers its own way and keeps a defect the shared reader has fixed',
  },
  {
    name: 'check:link-schema-units',
    kind: 'correctness',
    cmd: node('check-link-schema-units.mjs'),
    catches:
      'a numeric field of a type the link carries that declares no unit and is not in the listed unitless fields, so a client reading schema.json cannot name what it measures',
  },
  {
    name: 'check:link-schema',
    kind: 'correctness',
    cmd: node('generate-link-schema.mjs', '--check'),
    catches: "a page schema older than the engine's method table or records",
  },
  {
    // The published docs that follow the tree: the API reference rendered from the link schema,
    // and the facts file the docs pages take their figures from.
    name: 'check:docs-from-tree',
    kind: 'correctness',
    cmd: tsx('docs-facts.ts', '--check'),
    catches:
      'a published API reference older than the link schema, a method added to the engine table without a doc string, a figure the docs state (a constant, a default, a host, an OS floor, the source table) changed in the tree without the facts file written again, a page naming a fact that does not exist, a page listing no claims, or a claim citing a path or symbol that is gone',
  },
  {
    // The docs name app labels by locale key, and where a picture was taken by a walk of taps by
    // testID. The keys are checked against the bundles the page's language falls back through,
    // and each walk against the parsed source, so a renamed key or a removed step fails the
    // landing and names the page.
    name: 'check:docs-labels',
    kind: 'correctness',
    cmd: tsx('check-docs-labels.ts'),
    catches:
      'a docs page naming an app label by a locale key that no bundle of its language or its fallbacks holds, or a key that names a group of labels rather than one, so the reader sees the key path where the label belongs; or a docs walk tapping a testID no element carries any more, reaching a screen that was deleted, or captioned from a label its element or screen header no longer shows, so the page describes a path the app no longer has; or a basic docs page naming an app label for a screen or control with no walk or gallery picture on the page, so the reader is told to open a screen they are never shown',
  },
  {
    // A link from one docs page to another is written relative to the page, since the docs are
    // served under a base that a root-absolute address leaves out. The check reads each link off
    // the tree and resolves it against the page it is on.
    name: 'check:docs-links',
    kind: 'correctness',
    cmd: tsx('check-docs-links.ts'),
    catches:
      'a docs page linking to another docs page by a root-absolute address, which leaves the docs base out and reaches no page on the built site, a link with no address, or a link to a page that does not exist, so the reader lands on a 404',
  },
  {
    name: 'lint:link-serialize',
    kind: 'style',
    cmd: node('lint-link-serialize.mjs'),
    catches:
      'a uniffi::Record or Enum without serde::Serialize, or a Vec<u8> field without the base64 helper, which the link protocol would then refuse or bloat',
  },
  {
    name: 'lint:point-shapes',
    kind: 'correctness',
    cmd: node('lint-point-shapes.mjs'),
    catches:
      'a local copy of the track point type that stops following LatLng when a field is added or renamed, or a bare lat/lng shape declared beside LatLngShort, which typechecks and ignores a change to it',
  },
  {
    name: 'lint:setting-keys',
    kind: 'data',
    cmd: node('lint-setting-keys.mjs'),
    catches:
      'a key written through setSetting that the settings migration does not copy, so an upgrade silently drops that preference',
  },
  {
    name: 'lint:maestro-strip-tap',
    kind: 'style',
    cmd: node('lint-maestro-strip-tap.mjs'),
    catches:
      'a Maestro flow tapping the insights Sections tab while the screen is still resizing, so the tap lands on the search field and the section list never appears',
  },
  {
    name: 'lint:maestro-capture-debug',
    kind: 'style',
    cmd: node('lint-maestro-capture-debug.mjs'),
    catches:
      'a store capture shot taken with debug mode on, putting the repost buttons into the listing set, or a debug-mode switch-off that is missed without the run noticing',
  },
  {
    name: 'lint:maestro-debug-switch',
    kind: 'style',
    cmd: node('lint-maestro-debug-switch.mjs'),
    catches:
      'a Maestro flow tapping the debug switch before scrolling to it, the switch sitting above the version line on the settings hub, so it reads as not found off the fold and the flow stops at the tap',
  },
  {
    name: 'lint:maestro-store-shots',
    kind: 'style',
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
    name: 'lint:jest-mock-partial',
    kind: 'correctness',
    cmd: node('lint-jest-mock-partial.mjs'),
    catches:
      'a jest.mock factory that replaces a whole package, leaving every export it omits undefined for the rest of the suite',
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
    name: 'lint:rust-test-files',
    kind: 'correctness',
    cmd: node('lint-rust-test-files.mjs'),
    catches:
      'a Rust test file holding only a header or a bare import, whose comment reads as a suite that the tree does not run',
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
    name: 'lint:import-graph',
    kind: 'style',
    cmd: node('lint-import-graph.mjs'),
    catches:
      'a module nothing imports, or an export, barrel line or star re-export that no import reaches, each printed under its own rule, and reads the whole tree once',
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
    name: 'lint:source-rules',
    kind: 'correctness',
    cmd: node('lint-source-rules.mjs'),
    catches:
      'a source rule broken, each failing rule printed under its own name with what it catches: translations joined or counted by hand, a wait drawn without motion or a second spinner, a hand-rolled header, a text colour that dims or drops its dark counterpart, a screen with two owners of one fact, a shared import cycle, a missing accessibility role, a geocoder, or a locale key nobody reads, a connect page new tab, icon-only button, role="alert", duplicate screen title or retired term, a filter chip drawn from the kit button, a Maestro flow bare openLink, a persistence write opening its own transaction, a suite with its own contrastRatio, a pixel length in the connect root scale, a handset script spelling the application id, a non-screen module under src/app, or a map sheet card row that pushes a detail screen. Reads the union of their paths once and parses each file once',
  },
  {
    name: 'lint:prose',
    kind: 'style',
    cmd: node('lint-prose.mjs'),
    catches:
      'an em dash, a service name with a capital, a JSDoc tag, a comment citing a line, American spelling or a tracker id in a comment, each printed under its own rule, and reads the whole tree once',
  },
  {
    name: 'lint:question-titles',
    kind: 'style',
    cmd: node('lint-question-titles.mjs'),
    catches:
      'a settings group header or info title phrased as a clause opening with a question word where a noun belongs',
  },
  {
    name: 'lint:sentence-case',
    kind: 'style',
    cmd: node('lint-sentence-case.mjs'),
    catches: 'a Title Case label beside sentence-case ones, so one term reads two ways',
  },
  {
    name: 'lint:generic-ride',
    kind: 'style',
    cmd: node('lint-generic-ride.mjs'),
    catches:
      'English copy, docs or release notes calling an activity a ride, which reads wrong over a run, a swim or a walk',
  },
  {
    name: 'lint:locale-ellipsis',
    kind: 'style',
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
    name: 'lint:locale-stale',
    kind: 'correctness',
    cmd: node('lint-locale-stale.mjs'),
    catches:
      'a commit that rewords en-GB, or the base a regional bundle overrides, without the locale following in the same change, so the locale keeps the English it was translated from and reads the old meaning in its own language',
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
    name: 'lint:translation-keys',
    kind: 'correctness',
    cmd: node('lint-translation-keys.mjs'),
    catches:
      'a source file passing `t` a key the reference bundle lacks, so the screen shows the key path where a label belongs',
  },
  {
    name: 'lint:i18n-call-params',
    kind: 'correctness',
    cmd: node('lint-i18n-call-params.mjs'),
    catches:
      'a `t()` call that leaves out a placeholder its en-GB string holds, or a plural call without `count`, so the screen shows braces or the key where a sentence belongs',
  },
  {
    name: 'lint:locale-capitals',
    kind: 'style',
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
    name: 'lint:exhaustive-deps-disables',
    kind: 'style',
    cmd: node('lint-exhaustive-deps-disables.mjs'),
    catches:
      'an exhaustive-deps disable with no stated reason for omitting a dependency, or any disable in an effect that rebuilds its list from a key',
  },
  {
    name: 'lint:feature-imports',
    kind: 'style',
    cmd: node('lint-feature-imports.mjs'),
    catches:
      'a deep import between features, or any import or require from src/shared into src/features',
  },
  {
    name: 'lint:window-dimensions',
    kind: 'style',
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
    name: 'lint:chart-heights',
    kind: 'style',
    cmd: node('lint-chart-heights.mjs'),
    catches:
      "a chart, plot or sparkline given a numeric height, or a chart height constant set to a number, outside the chartHeight family, so plot sizes drift per file instead of following the chart's job",
  },
  {
    name: 'lint:tsconfig-paths',
    kind: 'correctness',
    cmd: node('lint-tsconfig-paths.mjs'),
    catches:
      'a tsconfig path alias left pointing at a deleted directory, which reads as a real location and resolves nothing',
  },
  {
    name: 'lint:generated-name-aliases',
    kind: 'style',
    cmd: node('lint-generated-name-aliases.mjs'),
    catches:
      'a generated engine export renamed on its way out of the veloqrs barrel, so one export has two names and every stub mirrors one',
  },
  {
    name: 'check:guard-wiring',
    kind: 'style',
    cmd: node('check-guard-wiring.mjs'),
    catches:
      'a lint or check script that no guard, hook, workflow or npm script runs, so the rule it states is never enforced',
  },
  {
    name: 'lint:retired-names',
    kind: 'style',
    cmd: node('lint-retired-names.mjs'),
    catches:
      'the removed activity retention path or the per-area engine export ceiling, which would refuse a new feature, coming back by name',
  },
  {
    name: 'lint:verdict-palette',
    kind: 'style',
    cmd: node('lint-verdict-palette.mjs'),
    catches: 'a verdict colour outside the shared palette',
  },
  {
    name: 'lint:mark-contrast',
    kind: 'style',
    cmd: node('lint-mark-contrast.mjs'),
    catches:
      'success or warning used as a text, border or icon colour, below the contrast a mark needs',
  },
  {
    name: 'lint:press-feedback',
    kind: 'style',
    cmd: node('lint-press-feedback.mjs'),
    catches:
      'a new press target that shows no focus ring, a pressable with no pressed state, a rendered Touchable control, a press wrapper that skips the platform press answer, or an icon glyph that takes a press itself',
  },
  {
    name: 'lint:canvas-owner',
    kind: 'correctness',
    cmd: node('lint-canvas-owner.mjs'),
    catches:
      'a Skia canvas sized from layout or data growing past the GPU texture limit, which aborts the Android render thread with Invalid GrBackendTexture and kills the app',
  },
  {
    name: 'lint:track-preview-owner',
    kind: 'correctness',
    cmd: node('lint-track-preview-owner.mjs'),
    catches:
      'a screen drawing a route or section shape with its own Svg polyline instead of TrackPreview',
  },
  {
    name: 'lint:navigation-haptics',
    kind: 'correctness',
    cmd: node('lint-navigation-haptics.mjs'),
    catches:
      'a haptic fired again by the navigation helpers, which every press that only opens a screen or goes back reaches',
  },
  {
    name: 'lint:navigation-casts',
    kind: 'correctness',
    cmd: node('lint-navigation-casts.mjs'),
    catches:
      'a cast route at a navigation call, which compiles after the file it names is renamed or deleted',
  },
  {
    name: 'lint:sheet-card-ground',
    kind: 'style',
    cmd: node('lint-sheet-card-ground.mjs'),
    catches: 'a card ground drawn inside a sheet body',
  },
  {
    name: 'lint:gesture-callbacks',
    kind: 'correctness',
    cmd: node('lint-gesture-callbacks.mjs'),
    catches:
      'a worklet handing a callback straight to the JS thread, which keeps every closed screen it belonged to',
  },
  {
    name: 'lint:hold-durations',
    kind: 'style',
    cmd: node('lint-hold-durations.mjs'),
    catches: 'a local hold drifting from its preview, deliberate or confirm class',
  },
  {
    name: 'lint:tap-targets',
    kind: 'style',
    cmd: node('lint-tap-targets.mjs'),
    catches:
      'an explicitly undersized pressable with no hit slop, or a literal hit slop that lets a target drift under the platform minimum',
  },
  {
    name: 'lint:rgba',
    kind: 'style',
    cmd: node('lint-rgba-literals.mjs'),
    catches: 'a colour literal outside the theme tokens',
  },
  {
    name: 'lint:unchecked-index',
    kind: 'style',
    // The TypeScript the project compiles, by the prefixes it reaches: the include set in
    // tsconfig.json and the scripts and modules its imports pull in. Tests are exempt from the
    // count, and the JavaScript the tests read is not checked, so neither is listed. A landing
    // that changes none of these cannot move the count.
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
    name: 'lint:screen-read-gate',
    kind: 'correctness',
    cmd: node('lint-screen-read-gate.mjs'),
    catches:
      'an engine screen read added under persistence/screens and left out of the table the read-cost gate measures, so its bytes, allocations and SQLite steps can grow with the library with no test failing',
  },
  {
    name: 'lint:file-size',
    kind: 'style',
    cmd: node('lint-file-size.mjs'),
    catches:
      'a Rust engine file growing past 1,500 production lines, or a file already over it growing further, so removal, linking and transactions pile into one unreadable file, or a route file under src/app growing screen logic of its own, where it cannot be tested without the router',
  },
  {
    name: 'lint:connect-bare-controls',
    kind: 'style',
    cmd: node('lint-connect-bare-controls.mjs'),
    catches:
      'a bare button, select or input in a connect page file instead of the kit in web/connect/ui, so controls differ page to page',
  },
  {
    name: 'lint:connect-mantine',
    kind: 'correctness',
    cmd: node('lint-connect-mantine.mjs'),
    catches:
      "a Mantine import outside web/connect/ui, or ColorSchemeScript, an inline script the page's strict script-src blocks so the page boots without its colour scheme",
  },
  {
    name: 'lint:connect-i18n-namespaces',
    kind: 'correctness',
    cmd: node('lint-connect-i18n-namespaces.mjs'),
    catches:
      'a connect page calling t() under a namespace its locale chunk does not carry, so the reader sees a raw translation key where the words belong, on a label, a toast or a confirm',
  },
  {
    name: 'lint:local-card-surfaces',
    kind: 'style',
    cmd: node('lint-local-card-surfaces.mjs'),
    catches:
      'a component drawing its own rounded card surface or card elevation instead of rendering Card, which gives its card a different edge from the cards beside it',
  },
  {
    name: 'lint:card-shadow',
    kind: 'style',
    cmd: node('lint-card-shadow.mjs'),
    catches: "a card shadow on a card that is not one of the feed's tap-to-open cards",
  },
  {
    name: 'lint:hand-rolled-buttons',
    kind: 'style',
    cmd: node('lint-hand-rolled-buttons.mjs'),
    catches:
      "a new hand-built button instead of the shared one, or Paper's IconButton, which takes no label and reaches a screen reader unnamed",
  },
  {
    name: 'lint:heading-tokens',
    kind: 'style',
    cmd: node('lint-heading-tokens.mjs'),
    catches:
      'a title styled as a section or card title by hand, with no header role for heading navigation',
  },
  {
    name: 'lint:icon-sizes',
    kind: 'style',
    cmd: node('lint-icon-sizes.mjs'),
    catches:
      "an icon drawn at a size the guide does not have, so one screen's glyph reads larger than its neighbour's",
  },
  {
    name: 'lint:row-chevrons',
    kind: 'style',
    cmd: node('lint-row-chevrons.mjs'),
    catches:
      'a disclosure chevron or typed › drawn beside the shared Row, or one on a row that acts rather than opens',
  },
  {
    name: 'lint:single-line-text',
    kind: 'style',
    cmd: node('lint-single-line-text.mjs'),
    catches:
      'a number, date or name held to one line and cut off with an ellipsis, past the recorded baseline, instead of shrinking through FitText or wrapping through NameText',
  },
  {
    name: 'lint:button-row-siblings',
    kind: 'style',
    cmd: node('lint-button-row-siblings.mjs'),
    catches:
      'a new row of flex: 1 Button siblings outside ButtonRow, which breaks a label inside a word when a share is narrower than its longest word',
  },
  {
    name: 'lint:settings-cards',
    kind: 'style',
    cmd: node('lint-settings-cards.mjs'),
    catches: 'a settings card drawn edge to edge or flush against the next',
  },
  {
    name: 'lint:empty-state-styles',
    kind: 'style',
    cmd: node('lint-empty-state-styles.mjs'),
    catches: 'a new hand-rolled empty state style instead of the shared EmptyState',
  },
  {
    name: 'lint:font-size-pluck',
    kind: 'style',
    cmd: node('lint-font-size-pluck.mjs'),
    catches:
      "a text style built from one role's size, line height or weight and the rest set by hand, which drops the role's tracking and figures",
  },
  {
    name: 'lint:floor-type-styles',
    kind: 'style',
    cmd: node('lint-floor-type-styles.mjs'),
    catches:
      'a sentence or a new label set at the 9 or 10px floor, except licence and attribution text',
  },
  {
    name: 'lint:style-literals',
    kind: 'style',
    cmd: node('lint-style-literals.mjs'),
    catches:
      'a style value written by hand where a token in src/theme owns it, named by class with the rule it breaks: weight, line height, tracking, family, borders, strokes, icon sizes, shadows, opacity, tints, layers, motion, sizes, containers, badges, theme imports, restated style shapes and layout constants',
  },
  {
    name: 'check:style-owners',
    kind: 'style',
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
    name: 'lint:unprompted-dialogs',
    kind: 'correctness',
    cmd: node('lint-unprompted-dialogs.mjs'),
    catches:
      'a dialog raised from an effect, or from a launch, sign-out or linked-browser module, which blocks the athlete with a warning they never asked for instead of leaving it in the notification panel',
  },
  {
    name: 'lint:modal-sheets',
    kind: 'style',
    cmd: node('lint-modal-sheets.mjs'),
    catches: 'a hand-built Modal sheet instead of a formSheet route',
  },
  {
    name: 'lint:react-native-text',
    kind: 'style',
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
    cmd: node('lint-sheet-headers.mjs'),
    catches: 'a sheet route drawing its own title row and dismissal instead of SheetHeader',
  },
  {
    name: 'lint:roleless-pressables',
    kind: 'style',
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
    name: 'lint:light-only-roles',
    kind: 'style',
    cmd: node('lint-light-only-roles.mjs'),
    catches:
      'a bare light primary drawn on a dark ground, or a raw brand ramp step read outside the theme, in a file whose count only falls',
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
    name: 'lint:android-local-network',
    kind: 'correctness',
    cmd: node('lint-android-local-network.mjs'),
    catches:
      'an Android target of 37 or more with no ACCESS_LOCAL_NETWORK declared, which closes the direct listener on every phone, or the permission declared while the target is below 37',
  },
  {
    name: 'lint:watch-read-only',
    kind: 'data',
    cmd: node('lint-watch-read-only.mjs'),
    catches:
      "a USB write path that can delete or change files on an athlete's watch: a transfer or claim outside the one transport file, a forced claim, android.mtp, a ninth command, or a reader function that sends caller bytes",
  },
  {
    name: 'lint:ios-privacy-manifests',
    kind: 'correctness',
    cmd: node('lint-ios-privacy-manifests.mjs'),
    catches:
      'an iOS extension whose Swift calls a required reason API with no privacy manifest listing it, which App Store Connect warns about or refuses at upload',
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
    name: 'lint:test-placement',
    kind: 'correctness',
    cmd: node('lint-test-placement.mjs'),
    catches:
      'a per-bug test file, a second test file for a unit that already has one, or a test that matches the text of a source file',
  },
  {
    name: 'lint:test-tree-git',
    kind: 'correctness',
    cmd: node('lint-test-tree.mjs', '--rules', 'git'),
    catches:
      'a test that runs git or a script that reads git without the environment gitFreeEnv builds, which writes the real index when a hook runs the suite, and a count of such spawns that grows back',
  },
  {
    name: 'lint:test-tree',
    kind: 'style',
    cmd: node('lint-test-tree.mjs', '--rules', 'style'),
    catches:
      'an app suite naming a tooling path, a test mocking the engine binding with its own object instead of the shared stub, a test writing a fixture under src/ that other gates scan, or a runGuard that spawns node itself instead of through runScript, which keeps a copy of how the status and output of a guard are read',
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
  canary: ['correctness', 'data', 'build'],
  all: ['correctness', 'data', 'style', 'environment', 'build'],
  environment: ['environment'],
};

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

// A guard that could not run (a missing compiler, a tool it needs) exits with this status. It judged
// nothing, so it refuses the run but blames no rule and no build.
const NOT_JUDGED = 75;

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
function attempt(guard) {
  return new Promise((resolve) => {
    const [bin, ...args] = guard.cmd;
    const started = Date.now();
    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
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
async function run(guard) {
  let result = await attempt(guard);
  for (let retry = 0; retry < TIMEOUT_RETRIES && result.timedOut; retry++) {
    result = { ...(await attempt(guard)), retried: true };
  }
  return result;
}

async function runAll(guards, limit) {
  const results = [];
  let next = 0;
  async function worker() {
    while (next < guards.length) results.push(await run(guards[next++]));
  }
  await Promise.all(Array.from({ length: Math.min(limit, guards.length) }, worker));
  return results;
}

async function main() {
  const argv = process.argv.slice(2);
  const set = argv.includes('--set') ? argv[argv.indexOf('--set') + 1] : 'all';
  if (argv.includes('--only')) {
    const rest = argv.indexOf('--') < 0 ? [] : argv.slice(argv.indexOf('--') + 1);
    const name = argv[argv.indexOf('--only') + 1];
    const registry = argv.includes('--guards')
      ? JSON.parse(readFileSync(argv[argv.indexOf('--guards') + 1], 'utf8'))
      : GUARDS;
    const guard = registry.find((g) => g.name === name);
    if (!name || !guard) {
      console.error(`run-guards: no guard named "${name ?? ''}", \`--list --set all\` names them`);
      process.exit(2);
    }
    const [bin, ...args] = guard.cmd;
    const result = spawnSync(bin, [...args, ...rest], {
      stdio: 'inherit',
    });
    if (result.error) {
      console.error(`run-guards: could not run ${bin}: ${result.error.message}`);
      process.exit(1);
    }
    process.exit(result.status ?? 1);
  }
  if (!SETS[set]) {
    console.error(
      `run-guards: unknown set "${set}", expected one of ${Object.keys(SETS).join(', ')}`
    );
    process.exit(2);
  }
  const source = argv.includes('--guards')
    ? JSON.parse(readFileSync(argv[argv.indexOf('--guards') + 1], 'utf8'))
    : GUARDS;
  const guards = source.filter((g) => SETS[set].includes(g.kind));
  if (argv.includes('--json')) {
    console.log(JSON.stringify(guards, null, 2));
    return;
  }
  if (argv.includes('--list')) {
    for (const g of guards) console.log(`${g.kind.padEnd(12)} ${g.name.padEnd(26)} ${g.catches}`);
    return;
  }
  if (set === 'all' || set === 'canary') {
    const unstaged = unstagedPaths();
    if (unstaged.length > 0) {
      console.error(
        `run-guards: the guards read the index, so these would be judged as their base. git add them first:\n${unstaged.map((p) => `  ${p}`).join('\n')}`
      );
      process.exit(1);
    }
  }

  const limit = guardWorkers();
  const started = Date.now();
  const results = await runAll(guards, limit);
  const notJudged = results.filter((r) => r.code === NOT_JUDGED && !r.timedOut);
  const failed = results.filter((r) => r.code !== 0 && !notJudged.includes(r));
  for (const r of notJudged) {
    console.error(
      `\n--- ${r.guard.name} not judged (${r.guard.kind}): it could not run, so no rule failed and no build is to blame`
    );
    process.stderr.write(r.output.endsWith('\n') ? r.output : `${r.output}\n`);
  }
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
    console.error(
      `\nrun-guards: ${failed.length} of ${results.length} ${set} guards failed in ${seconds} s`
    );
    process.exit(1);
  }
  if (notJudged.length > 0) {
    console.error(
      `\nrun-guards: ${notJudged.length} of ${results.length} ${set} guards not judged in ${seconds} s`
    );
    process.exit(NOT_JUDGED);
  }
  console.log(`run-guards: ${results.length} ${set} guards passed in ${seconds} s`);
}

main();
