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

Flows are organized into tiers via tags. CI runs different tiers based on the event type.

| Tier | Tag | When | Purpose |
|------|-----|------|---------|
| **core** | `core` | Every push to main | The gate: 15 flows, one per screen kind the app has |
| **tier0** | `tier0` | On request | Smoke test, app launches |
| **tier1** | `tier1` | On request | Critical path, auth, navigation |
| **tier2** | `tier2` | PRs to main | Feature coverage, all screens |
| **tier3** | `tier3` | On request | Stress tests, rapid interactions |
| **tier4** | `tier4` | Manual only | Tag sweep for screenshot flows that need no input |
| **tier5** | `tier5` | Run by path | Flows that need inputs or device setup, run through their own script |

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
| `npm run maestro:core` | core, excluding `flaky` | The gate set, by its tag |
| `npm run maestro:test` | tier0+tier1+tier2 | Full regression suite |
| `npm run maestro:stress` | tier3 | Stress tests only |
| `npm run maestro:screenshots` | tier4 | Screenshot sweep (no flow is tier4 today) |
| `npm run maestro:full` | tier0-tier3 | Everything except screenshots |

### Run Individual Flows

With both handsets attached, export `ANDROID_SERIAL` first. Maestro takes no lock and picks its own transport, so run flows through the wrapper.

```bash
export ANDROID_SERIAL=<serial>
scripts/with-maestro.sh test .maestro/smoke.yaml
scripts/with-maestro.sh test .maestro/navigation-main-tabs.yaml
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
| `helpers/setup-demo-mode-warm.yaml` | Same but without clearState (for warm restarts) |
| `helpers/navigate-to-fitness.yaml` | Deep link to fitness screen |
| `helpers/navigate-to-map.yaml` | Deep link to map screen |
| `helpers/navigate-to-routes.yaml` | Deep link to routes screen |
| `helpers/navigate-to-settings.yaml` | Deep link to settings screen |
| `helpers/open-detection-preview.yaml` | Settings to routes and sections to the detection preview |
| `helpers/unlock-developer-links.yaml` | Five taps on the settings version line, so a link to a developer screen opens in the build that ships as it does in the development build; held in memory for the session |
| `helpers/unlock-debug.yaml` | The same five taps for the store capture: sent over adb by the capture server on Android, where Maestro's repeat is too slow, and a repeat on iOS |
| `helpers/reveal.yaml` | Scroll `LIST` until a tap on the centre of `ELEMENT` lands on it, clear of the tab bar and the record button; `DIRECTION: UP` scrolls back towards the top |

Usage in a flow:
```yaml
- runFlow:
    file: helpers/setup-demo-mode.yaml

- runFlow:
    file: helpers/navigate-to-fitness.yaml
```

## Test Flows (41 total)

### Smoke & Auth (tier0, tier1)

| Flow | Tier | Purpose |
|------|------|---------|
| `smoke.yaml` | tier0 | Basic app launch, demo mode entry |
| `auth-demo-mode.yaml` | tier1 | Demo mode authentication flow |

### Navigation (tier2)

| Flow | Tier | Purpose |
|------|------|---------|
| `navigation-main-tabs.yaml` | tier2 | Bottom tab bar navigation |
| `navigation-secondary.yaml` | tier2 | Settings, About screens |
| `navigation-activity-detail.yaml` | tier2 | Activity detail screen flows |

### Feature Tests (tier2)

| Flow | Tier | Purpose |
|------|------|---------|
| `home-weekly-summary.yaml` | tier2 | Home screen weekly stats |
| `fitness-metrics.yaml` | tier2 | Fitness/form tracking |
| `fitness-collapsible-sections.yaml` | tier2 | Expand/collapse fitness sections |
| `fitness-time-range.yaml` | tier2 | Switch fitness time ranges |
| `wellness-dashboard.yaml` | tier2 | Wellness data display |
| `training-wellness-dashboard.yaml` | tier2 | Wellness indicators on the fitness tab |
| `routes-list.yaml` | tier2 | Routes listing |
| `sections-list.yaml` | tier2 | Sections listing |
| `route-detail.yaml` | tier2 | Route detail navigation |
| `section-detail.yaml` | tier2 | Section detail navigation |
| `section-rename.yaml` | tier2 | Section rename flow |
| `activity-chart-types.yaml` | core, tier2, pack-activity | Every chart type, invalid-value checks and ten rounds of rapid toggling on one activity |
| `activity-detail-overview.yaml` | tier2, pack-activity | Scroll, map, chart scrub, zones row, interval table and the section encounter cards of one activity |
| `activity-sections-tab.yaml` | tier2, pack-activity | The sections tab: long-press highlight and scrub, clipped card Hide, swipe-to-hide and the `?tab=` links |
| `activity-card-stats.yaml` | tier2 | Activity card statistics |
| `activity-gpx-export-validation.yaml` | tier3, pack-activity | GPX export, alone because it leaves the app for the share sheet |
| `activity-section-matches.yaml` | tier2 | Section matches on activity |
| `stats-power-curve.yaml` | tier2 | Power curve display |
| `data-verification.yaml` | tier2, pack-data | Invalid-value checks across home, fitness, routes and one activity; it spans screens, so it joins no activity group |

### Settings (tier2)

| Flow | Tier | Purpose |
|------|------|---------|
| `settings-logout.yaml` | tier2 | Logout returns to login |
| `settings-cache.yaml` | tier2 | Cache clear button |
| `settings-language.yaml` | tier2 | Language options |

### Map Tests (tier2)

| Flow | Tier | Purpose |
|------|------|---------|
| `regional-map-toggles.yaml` | core, tier2 | Layer toggles and repeated toggling |
| `map-style-switching.yaml` | tier2 | Map styles, heatmap trace colour, route and section lines, world zoom, compass |
| `map-timeline.yaml` | tier2 | Map timeline scrubbing |

### Stress Tests (tier3)

| Flow | Tier | Purpose |
|------|------|---------|
| `stress-timeline-scrub.yaml` | tier3 | Timeline scrubbing performance |

### Screenshots (tier4)

| Flow | Tier | Purpose |
|------|------|---------|
| `screenshots-light.yaml` | tier4 | Marketing screenshots (light) |
| `screenshots-dark.yaml` | tier4 | Marketing screenshots (dark) |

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
2. **Always add a tier tag**, no untagged flows
3. **Use testID** over text matching when possible
4. **Set generous timeouts** for React Native boot (30s) and data loading (15s)
5. **Handle system dialogs** with conditional flows in the setup helper
6. **Take screenshots** at the end of each flow for debugging, always under `screenshots/`
7. **Keep flows focused**, one feature per flow

## Screenshots

`takeScreenshot` resolves its path against the working directory, so every
capture names `screenshots/<name>` and lands in `veloq/screenshots/`, which
`.gitignore` already ignores. A bare name drops the PNG beside `package.json`,
and `maestroFlowTags.vault.test.ts` fails the flow that writes one.

To capture for App Store:
```bash
npm run maestro:screenshots
```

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

The nine `recording-*.yaml` flows exercise the record screen end to end. The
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

- **Every push to main**: the 15 `core` flows on Android, excluding `flaky`, each
  failed flow retried once. The quarantined `flaky` flows run in the same job
  as a non-blocking check.
- **Pushes touching a map surface**: the `pack-map` flows run on Android in an
  extra job, gated on the `maps` path filter in `e2e-gate.yml`: the map
  screens, the engine's tile store and the Android tile interceptor. They are
  slow and GPU-sensitive, so unrelated pushes do not pay for them.
- **Pushes touching a map surface, `package-lock.json` or `modules/**`**: the
  `pack-map` flows run on an iOS simulator too, from the production simulator app
  the push's iOS build makes. A dependency bump that breaks the iOS map changes
  nothing else.
- **Dispatched, with a tier list**: tier0 to tier3 on both platforms.
  Android runs as one job. iOS runs as shards by pack, narrowed by tier where
  one pack is too slow, each inside an hour. The shard list sits in the
  `e2e-ios` matrix in `e2e.yml`.

Every suite goes through `.maestro/run-suite.sh`, which retries only the failed
flows and restarts a dead device first. The Android jobs run on hosted Ubuntu
with KVM, since hosted macOS is a nested VM with no hardware acceleration and
the emulator never boots there. The iOS jobs run on hosted macOS simulators.

Results are reported as GitHub Check annotations via JUnit reports.
