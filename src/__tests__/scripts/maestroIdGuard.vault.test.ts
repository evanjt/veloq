/**
 * Scenario: a rename moves a `testID` and no flow is touched. The flow then
 * fails at the step that names the old id, and every step after it never runs,
 * so the flow quietly stops checking the thing it exists for. One flow sat
 * that way for eight days.
 *
 * Expected behaviour: the guard resolves every id a flow asserts against the
 * ids the tree renders, including the templated ones, and names the flows that
 * assert an id nothing renders.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');
const GUARD = path.join(REPO, 'scripts/lint-maestro-ids.mjs');

/** A throwaway tree with one component file and one flow. */
function treeWith(component: string, flow: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-maestro-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, '.maestro'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/Thing.tsx'), component);
  fs.writeFileSync(path.join(root, '.maestro/flow.yaml'), flow);
  return root;
}

function runGuard(root: string, baseline: string[] = []) {
  const baselineFile = path.join(root, 'baseline.json');
  fs.writeFileSync(baselineFile, JSON.stringify({ unresolved: baseline }));
  try {
    const out = execFileSync('node', [GUARD, '--root', root, '--baseline', baselineFile], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

/** Whether the guard resolves `id` against a tree rendering `component`. */
function resolves(component: string, id: string): boolean {
  const root = treeWith(component, `- assertVisible:\n    id: "${id}"\n`);
  return runGuard(root).code === 0;
}

describe('resolving a flow id against the tree', () => {
  it('takes a literal the tree renders', () => {
    expect(resolves('<View testID="routes-list" />', 'routes-list')).toBe(true);
  });

  it('takes the error line and reveal control a text field derives from its id', () => {
    const component = '<TextField\n  testID="key-input"\n  label="Key"\n/>';
    expect(resolves(component, 'key-input-error')).toBe(true);
    expect(resolves(component, 'key-input-reveal')).toBe(true);
    expect(resolves(component, 'key-input-hint')).toBe(false);
  });

  it('does not count an id the open-link helper passes through as a target', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- runFlow:\n    file: open-link.yaml\n    env:\n      LINK: "x://y"\n      TARGET: "${TARGET}"\n'
    );
    expect(runGuard(root).code).toBe(0);
  });

  it('takes an id a component carries in an exported constant', () => {
    const component =
      "export const MAP_GONE_TEST_ID = 'map-gone';\n<View testID={MAP_GONE_TEST_ID} />";
    expect(resolves(component, 'map-gone')).toBe(true);
    expect(resolves(component, 'map-gone-too')).toBe(false);
  });

  it("takes the id iOS gives a navigation bar's back control, which no component renders", () => {
    // Maestro's `back` does nothing on iOS, so a flow leaves a pushed screen by
    // tapping the platform's own control.
    expect(resolves('<View testID="routes-list" />', 'BackButton')).toBe(true);
    expect(resolves('<View testID="routes-list" />', 'BackButtons')).toBe(false);
  });

  it('does not take a literal the tree does not render', () => {
    expect(resolves('<View testID="routes-list" />', 'routes-lists')).toBe(false);
    expect(resolves('<View testID="routes-list" />', 'routes')).toBe(false);
  });

  it('takes a templated id, whatever the interpolation turns out to be', () => {
    const periods = '<View testID={`strength-period-${p.id}`} />';

    expect(resolves(periods, 'strength-period-7d')).toBe(true);
    expect(resolves(periods, 'strength-period-6m')).toBe(true);
  });

  it('keeps a template from resolving an id it cannot produce', () => {
    // The literal parts have to match, or the template for `-distance` would
    // resolve `-duration` and a renamed row would go unnoticed.
    const card = '<View testID={`activity-card-${id}-distance`} />';

    expect(resolves(card, 'activity-card-a1-distance')).toBe(true);
    expect(resolves(card, 'activity-card-a1-duration')).toBe(false);
  });

  it('refuses a template with no literal of its own to anchor on', () => {
    // `${testID}-${id}` is a component composing an id its parent passed in. As
    // a pattern it matches nearly every id in the tree, so taking it would
    // resolve the wrong ids as readily as the right ones. The honest answer is
    // that it cannot be read from here.
    expect(resolves('<View testID={`${testID}-${id}`} />', 'anything-at-all')).toBe(false);
  });

  it('takes both sides of an id chosen by a ternary', () => {
    const list = '<View testID={rows.length > 0 ? "sections-list" : "sections-list-empty"} />';

    expect(resolves(list, 'sections-list')).toBe(true);
    expect(resolves(list, 'sections-list-empty')).toBe(true);
  });

  it('takes an id built by concatenation', () => {
    expect(resolves("<View testID={'route-row-' + index} />", 'route-row-')).toBe(true);
  });

  it('takes a row id a prefix prop builds, and not the bare prefix', () => {
    const table = '<DataTable rowTestIDPrefix="chart-data-row-" />';
    expect(resolves(table, 'chart-data-row-0')).toBe(true);
    expect(resolves(table, 'chart-data-row-')).toBe(false);
  });

  it('takes an id a lower-case testIDPrefix prop hands to a control column', () => {
    const map = '<ControlColumn testIDPrefix="trail-map" />';
    expect(resolves(map, 'trail-map-3d-toggle')).toBe(true);
    expect(resolves(map, 'other-map-3d-toggle')).toBe(false);
  });

  it('takes an id a consumer builds from an object-form testIDPrefix, and only the suffixes it builds', () => {
    // The prefix is set in a props object and the consumer appends the suffix
    // it renders, so `activity-map-bogus` is a suffix nothing builds.
    const controls = [
      "const props = { testIDPrefix: 'activity-map' };",
      'const rows = [{ testID: `${testIDPrefix}-3d-toggle` }];',
    ].join('\n');

    expect(resolves(controls, 'activity-map-3d-toggle')).toBe(true);
    expect(resolves(controls, 'activity-map-bogus')).toBe(false);
    expect(resolves(controls, 'activity-map')).toBe(false);
  });

  it('takes an id the operating system draws, which no component renders', () => {
    expect(resolves('<View testID="routes-list" />', 'BackButton')).toBe(true);
    expect(resolves('<View testID="routes-list" />', 'Toolbar')).toBe(true);
  });

  it('does not take a near miss of an id the operating system draws', () => {
    expect(resolves('<View testID="routes-list" />', 'backButton')).toBe(false);
  });

  it('takes an id handed down through a prop that is not called testID', () => {
    const screen = '<Screen containerTestID="tide-chart-content" />';

    expect(resolves(screen, 'tide-chart-content')).toBe(true);
  });

  it('does not take an id only a test file mentions, since a test renders nothing on a device', () => {
    // A rename that leaves the old id inside a test's fixture string would
    // otherwise keep every flow asserting it green while each one fails on
    // the handset.
    const root = treeWith(
      '<View testID="ride-log-screen" />',
      '- assertVisible:\n    id: "ride-log-content"\n'
    );
    fs.mkdirSync(path.join(root, 'src/__tests__'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/__tests__/rideLog.test.tsx'),
      '<Screen containerTestID="ride-log-content" />'
    );
    fs.writeFileSync(
      path.join(root, 'src/rideLog.spec.ts'),
      "const props = { testID: 'ride-log-content' };"
    );

    const result = runGuard(root);

    expect(result.code).not.toBe(0);
    expect(result.out).toContain('ride-log-content');
  });

  it('takes a templated id carried in an options object', () => {
    const row =
      'options={TIDES.map((tide) => ({ value: tide.id, testID: `tide-pick-${tide.id}` }))}';

    expect(resolves(row, 'tide-pick-neap')).toBe(true);
    expect(resolves(row, 'tide-picker-neap')).toBe(false);
  });
});

describe('the guard over a tree', () => {
  it('passes when every asserted id resolves', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- assertVisible:\n    id: "routes-list"\n'
    );

    expect(runGuard(root).code).toBe(0);
  });

  it('fails on an id nothing renders, and names the flow that asserts it', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- assertVisible:\n    id: "routes-lst"\n'
    );

    const result = runGuard(root);

    expect(result.code).not.toBe(0);
    expect(result.out).toContain('routes-lst');
    expect(result.out).toContain('flow.yaml');
  });

  it('fails on an id nothing renders when the flow writes it in a flow map', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- scrollUntilVisible:\n    element: { id: "routes-lst" }\n'
    );

    const result = runGuard(root);

    expect(result.code).not.toBe(0);
    expect(result.out).toContain('routes-lst');
  });

  it('passes an id written in a flow map when it resolves', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- scrollUntilVisible:\n    element: { id: "routes-list" }\n'
    );

    expect(runGuard(root).code).toBe(0);
  });

  const themes =
    "const OPTIONS = [{ testID: 'theme-button-light' }, { testID: 'theme-button-dark' }];";

  it('passes a templated id that a rendered literal fills in', () => {
    const root = treeWith(themes, '- tapOn:\n    id: "theme-button-${THEME}"\n');

    expect(runGuard(root).code).toBe(0);
  });

  it('fails a templated id no rendered literal fills in, and names it', () => {
    const root = treeWith(themes, '- tapOn:\n    id: "map-toggle-${LAYER}"\n');

    const result = runGuard(root);

    expect(result.code).not.toBe(0);
    expect(result.out).toContain('map-toggle-${LAYER}');
  });

  it('passes a wildcard id that a rendered literal matches', () => {
    const root = treeWith(
      '<View testID="route-overlay-list" />',
      '- assertVisible:\n    id: "route-overlay-.*"\n'
    );

    expect(runGuard(root).code).toBe(0);
  });

  it('skips an id the flow computes at run time, which has no literal to read', () => {
    const root = treeWith(themes, '- tapOn:\n    id: "${output.layerKey}"\n');

    expect(runGuard(root).code).toBe(0);
  });

  it('passes an unresolved id the baseline already lists', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- assertVisible:\n    id: "routes-lst"\n'
    );

    expect(runGuard(root, ['routes-lst']).code).toBe(0);
  });

  it('fails a baseline entry the tree has already beaten, so ground is not given back', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- assertVisible:\n    id: "routes-list"\n'
    );

    const result = runGuard(root, ['routes-list']);

    expect(result.code).not.toBe(0);
    expect(result.out).toMatch(/delete/i);
  });
});

describe('a sheet close button the guard knows only iOS draws', () => {
  // An Android sheet that only shows something has no close control: system
  // back dismisses it. A flow that taps the iOS control on both platforms
  // fails on Android at that step and runs nothing after.
  const sheet = '<SheetHeader title="Kiln" onClose={() => goBack()} closeTestID="kiln-close" />';

  it('fails a flow that taps it on every platform, and names the flow and the id', () => {
    const root = treeWith(sheet, '- tapOn:\n    id: "kiln-close"\n');

    const result = runGuard(root);

    expect(result.code).not.toBe(0);
    expect(result.out).toContain('kiln-close');
    expect(result.out).toContain('flow.yaml');
  });

  it('passes a flow that taps it only on iOS', () => {
    const flow = [
      '- runFlow:',
      '    when:',
      '      platform: iOS',
      '    commands:',
      '      - tapOn:',
      '          id: "kiln-close"',
      '- runFlow:',
      '    when:',
      '      platform: Android',
      '    commands:',
      '      - back',
      '',
    ].join('\n');

    expect(runGuard(treeWith(sheet, flow)).code).toBe(0);
  });

  it('fails a flow that taps it under an Android gate', () => {
    const flow = [
      '- runFlow:',
      '    when:',
      '      platform: Android',
      '    commands:',
      '      - tapOn:',
      '          id: "kiln-close"',
      '',
    ].join('\n');

    expect(runGuard(treeWith(sheet, flow)).code).not.toBe(0);
  });

  it('passes an optional tap, which Android skips', () => {
    const flow = '- tapOn:\n    id: "kiln-close"\n    optional: true\n';

    expect(runGuard(treeWith(sheet, flow)).code).toBe(0);
  });

  it('passes a condition on it, which only reads as not visible on Android', () => {
    const flow = [
      '- runFlow:',
      '    when:',
      '      visible:',
      '        id: "kiln-close"',
      '    commands:',
      '      - back',
      '',
    ].join('\n');

    expect(runGuard(treeWith(sheet, flow)).code).toBe(0);
  });

  it('passes a close button outside a sheet header, which every platform draws', () => {
    const popup = '<MapPopup title="Kiln" onClose={() => close()} closeTestID="kiln-close" />';

    expect(runGuard(treeWith(popup, '- tapOn:\n    id: "kiln-close"\n')).code).toBe(0);
  });
});

describe('the design reference capture flows', () => {
  it('fails on a design-refs flow that taps an id no screen renders', () => {
    const root = treeWith(
      '<View testID="home-activity-list" />',
      '- tapOn:\n    id: "home-activity-list"\n'
    );
    fs.mkdirSync(path.join(root, '.maestro/helpers'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.maestro/design-refs.yaml'),
      '---\n- runFlow:\n    file: helpers/capture-design-ref.yaml\n    env:\n      READY: "home-activity-list"\n- tapOn:\n    id: "renamed-away"\n'
    );
    const result = runGuard(root);
    expect(result.code).toBe(1);
    expect(result.out).toContain('renamed-away');
    expect(result.out).toContain('design-refs.yaml');
  });

  it('fails on a ready id a capture waits for that no screen renders', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- runFlow:\n    file: ../helpers/capture-design-ref.yaml\n    env:\n      LINK: "veloq://insights"\n      TARGET: "routes-list"\n      READY: "routes-lst"\n      NAME: "routes"\n'
    );

    const result = runGuard(root);

    expect(result.code).toBe(1);
    expect(result.out).toContain('routes-lst');
  });

  it('fails on a shot id that no screen renders, so the capture would silently be skipped', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- runFlow:\n    file: shot.yaml\n    env: { NAME: "routes", ID: "routes-lst" }\n'
    );

    const result = runGuard(root);

    expect(result.code).toBe(1);
    expect(result.out).toContain('routes-lst');
  });

  it('passes a shot id that lists alternatives when one of them renders', () => {
    const root = treeWith(
      '<View testID="routes-list" />',
      '- runFlow:\n    file: shot.yaml\n    env: { NAME: "routes", ID: "routes-lst|routes-list" }\n'
    );

    expect(runGuard(root).code).toBe(0);
  });

  it('fails on a stale id planted in a design-refs nav flow or screen flow', () => {
    const root = treeWith('<View testID="routes-list" />', '- tapOn: { id: "routes-list" }\n');
    for (const dir of ['nav', 'screens']) {
      fs.mkdirSync(path.join(root, '.maestro/design-refs', dir), { recursive: true });
    }
    fs.writeFileSync(
      path.join(root, '.maestro/design-refs/nav/stale.yaml'),
      '- runFlow:\n    file: shot.yaml\n    env: { NAME: "x", ID: "renamed-nav-id" }\n'
    );
    fs.writeFileSync(
      path.join(root, '.maestro/design-refs/screens/stale.yaml'),
      '- runFlow:\n    file: ../../helpers/capture-design-ref.yaml\n    env:\n      READY: "renamed-screen-id"\n'
    );

    const result = runGuard(root);

    expect(result.code).toBe(1);
    expect(result.out).toContain('renamed-nav-id');
    expect(result.out).toContain('renamed-screen-id');
  });
});
