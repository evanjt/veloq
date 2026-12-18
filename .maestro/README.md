# Maestro E2E Tests

Mobile UI testing using [Maestro](https://maestro.mobile.dev/).

## Prerequisites

Install Maestro CLI:
```bash
curl -Ls "https://get.maestro.mobile.dev" | bash
```

Verify installation:
```bash
maestro --version
```

Requires Java 17+ (Maestro 2.x dependency).

## Tier System

Flows carry tags in their header. CI selects them by tag. Most flows carry one tier tag and any number of pack tags.

| Tag | Run by | Purpose |
|-----|--------|---------|
| `core` | `e2e-gate.yml`, after every push to main, Android | The gate set, excluding `flaky` |
| `flaky` | `e2e-gate.yml`, as a separate non-blocking check | Quarantined flows, excluded from the gate |
| `tier0` to `tier3` | `e2e.yml`, on dispatch, through its `tier` input | Smoke, critical path, feature coverage, stress |
| `tier4` | no workflow | Tag that `scripts/check-maestro-flows.mjs` models as a sweep: a flow it selects may read only `APP_ID`. No flow carries it today |
| `tier5` | by path, through the flow's own script | Flows that need inputs or device setup |
| `pack-*` | `e2e.yml` shards, and `npm run maestro:pack:*` | Feature groups, listed under Flows |

## Running Tests

### Quick Start

1. Build and install the app on a simulator/emulator
2. Run smoke test:
   ```bash
   npm run maestro:smoke
   ```

### Available Commands

| Command | Tiers | Description |
|---------|-------|-------------|
| `npm run maestro:smoke` | tier0 | Basic app launch + demo mode |
| `npm run maestro:gate` | core, excluding `flaky` | The gate set |
| `npm run maestro:test` | tier0+tier1+tier2 | Full regression suite |
| `npm run maestro:stress` | tier3 | Stress tests only |
| `npm run maestro:full` | tier0-tier3 | Everything the suite runs by tag |
| `npm run maestro:pack:<name>` | one pack tag | One feature pack, for example `maestro:pack:map` |

### Run Individual Flows

With both handsets attached, export `ANDROID_SERIAL` first. Maestro takes no lock and picks its own transport, so run flows through the wrapper.

```bash
export ANDROID_SERIAL=<serial>
scripts/with-maestro.sh test .maestro/smoke.yaml
scripts/with-maestro.sh test .maestro/settings-cache.yaml
```

### Run by Tag

```bash
scripts/with-maestro.sh test .maestro/ --include-tags=core
```

## Shared Helpers

Sub-flows in `.maestro/helpers/` provide reusable setup and navigation. They are run from a flow, which supplies the `APP_ID` their header reads.

Every flow names its app as `appId: ${APP_ID}`. `scripts/with-maestro.sh` and `.maestro/run-suite.sh` pass `-e APP_ID=...` and default it to the development build, `com.veloq.app.dev`. To drive another build, set `APP_ID` (`APP_ID=com.veloq.app`) or pass `-e APP_ID=...` yourself; `node scripts/check-maestro-flows.mjs` refuses a flow that spells an id itself.

| Helper | Purpose |
|--------|---------|
| `helpers/setup-demo-mode.yaml` | clearState, dismiss dialogs, enter demo mode, wait for home |
| `helpers/navigate-to-fitness.yaml` | Deep link to fitness screen |
| `helpers/navigate-to-map.yaml` | Deep link to map screen |
| `helpers/navigate-to-routes.yaml` | Deep link to routes screen |
| `helpers/navigate-to-settings.yaml` | Deep link to settings screen |
| `helpers/open-detection-preview.yaml` | Settings to routes and sections to the detection preview |
| `helpers/unlock-developer-links.yaml` | Five taps on the settings version line through `unlock-debug-retry.yaml`, so a link to a developer screen opens in the build that ships as it does in the development build; held in memory for the session |
| `helpers/unlock-debug.yaml` | The same five taps for the store capture: sent over adb by the capture server on Android, where Maestro's repeat is too slow, and a repeat on iOS |
| `helpers/reveal.yaml` | Scroll `LIST` until a tap on the centre of `ELEMENT` lands on it, clear of the tab bar and the record button; `DIRECTION: UP` scrolls back towards the top |

Usage in a flow:
```yaml
- runFlow:
    file: helpers/setup-demo-mode.yaml

- runFlow:
    file: helpers/navigate-to-fitness.yaml
```

`ls .maestro/helpers` lists every helper, including those the table above does not name.

## Flows

The flow list is the tree: `ls .maestro/*.yaml` lists the top-level flows, and
`ls .maestro/helpers` the sub-flows. Each flow's tags are the block before the
first `---` in its header, and `node .maestro/shard-flows.mjs --tags .maestro`
prints the tags of every flow.

The fitness tab has one flow per sub-tab, `fitness-metrics` (the core flow, the fitness page), `fitness-performance`, `fitness-trends` and `fitness-calendar`, so the demo entry and the tab open are paid once for each page.

Packs group flows by feature area and are what the `e2e.yml` shards select on.
The pack tags the flows carry are `pack-activity`, `pack-auth`, `pack-data`,
`pack-fitness`, `pack-home`, `pack-map`, `pack-nav`, `pack-recording`,
`pack-recording-long`, `pack-routes`, `pack-routes-long` and `pack-settings`. A flow with a real library is tagged `real-account`
and no suite picks it up, as `first-sync-section-growth.yaml` explains in its header.

## Writing New Flows

### Template

```yaml
# Flow Name
# Description of what this test verifies

appId: ${APP_ID}
tags:
  - tier2
---
- runFlow:
    file: helpers/setup-demo-mode.yaml

# Navigate to feature
- runFlow:
    file: helpers/navigate-to-fitness.yaml

# Wait for content
- extendedWaitUntil:
    visible:
      id: "expected-element"
    timeout: 10000

# Verify behavior
- assertVisible:
    id: "expected-result"

# Document result
- takeScreenshot: "screenshots/test-complete"
```

### Conventions

1. **Always use a helper** for setup and navigation
2. **Always add a tier tag**, unless the flow needs a real library: then it carries `real-account` and no suite selects it
3. **Use testID** over text matching when possible
4. **Set generous timeouts** for React Native boot (30s) and data loading (15s)
5. **Handle system dialogs** with conditional flows in the setup helper
6. **Take screenshots** at the end of each flow for debugging, always under `screenshots/`
7. **Keep flows focused**, one feature per flow

## Screenshots

`takeScreenshot` resolves its path against the working directory, so every
capture names `screenshots/<name>` and lands in `veloq/screenshots/`, which
`.gitignore` already ignores. A bare name drops the PNG beside `package.json`,
and `demoMaestroFlowTags.vault.test.ts` fails the flow that writes one.

## Debugging

### Interactive Mode (Maestro Studio)

```bash
maestro studio
```

Opens browser UI for real-time device view and visual test building.

### Verbose Output

```bash
scripts/with-maestro.sh test .maestro/smoke.yaml --debug-output ./debug
```

## Recording Flows

The `recording-*.yaml` flows exercise the record screen end to end. The
recording screen auto-locks the moment recording starts, so every flow that
needs the control bar has to unlock first:

| Purpose | Selector |
|---------|----------|
| Locked-state marker | `unlock-track` |
| Slide handle to unlock | `unlock-track-handle`, swiped `RIGHT` |
| Re-lock from the header | `recording-lock-toggle` |

The unlock is a slide, not a tap. A `tapOn` on the handle leaves the screen
locked and every later step then fails on a missing `control-pause`.

## CI Integration

E2E tests run in `.github/workflows/e2e-gate.yml` (after every push to main,
called by `build.yml` on the production apps that push built, with
`APP_ID=com.veloq.app`) and `.github/workflows/e2e.yml` (by dispatch only, on the
development build):

- **Every push to main**: the `core` flows on Android, in three shards that each
  take a share of them, excluding `flaky`, each failed flow retried once. The
  quarantined `flaky` flows run in the same job as a non-blocking check.
- **Pushes touching a map surface**: the `pack-map` flows run on Android in an
  extra job, gated on the `maps` path filter in `e2e-gate.yml`: the map
  screens, the engine's tile store and the Android tile interceptor. They are
  slow and GPU-sensitive, so unrelated pushes do not pay for them.
- **Pushes touching a map surface, `package-lock.json` or `modules/**`**: the
  `pack-map` flows run on an iOS simulator too, from the production simulator app
  the push's iOS build makes. A dependency bump that breaks the iOS map changes
  nothing else.
- **Dispatched, by tier**: `e2e.yml` takes a `tier` list, defaulting to tier0
  through tier3, and runs it on both platforms. Each platform runs a matrix of
  shards, `e2e-android` on Ubuntu and `e2e-ios` on macOS, and each shard names the
  packs and tiers it runs. `fail-fast` is off, so one failed shard does not cancel
  the others, and each shard has a 60-minute timeout.
  `src/__tests__/scripts/e2eWorkflow.vault.test.ts` refuses a shard that outgrows
  its timeout or a flow no shard runs. The matrix in `e2e.yml` is the list.

Every suite goes through `.maestro/run-suite.sh`, which retries only the failed
flows and restarts a dead device first. The Android jobs run on hosted Ubuntu
with KVM, since hosted macOS is a nested VM with no hardware acceleration and
the emulator never boots there. The iOS jobs run on hosted macOS simulators.

Results are reported as GitHub Check annotations via JUnit reports.
