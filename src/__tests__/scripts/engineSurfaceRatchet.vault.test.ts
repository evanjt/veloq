import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync as execFileSyncEngineSurfaceRatchet } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-render-engine-reads.mjs');

function runLint(root?: string, ...flags: string[]): { status: number; output: string } {
  const args = root ? [SCRIPT, '--root', root, ...flags] : [SCRIPT, ...flags];
  try {
    const output = execFileSync('node', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitFreeEnv(),
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const IMPORTS =
  "import { useEffect, useMemo, useState, useCallback } from 'react';\nimport { useQuery } from '@tanstack/react-query';\nimport { getEngine } from '@/shared/native/engine';\n";

const REPO = path.resolve(__dirname, '../../..');

const GUARD = path.join(REPO, 'scripts/lint-engine-surface.mjs');

interface Tree {
  [relativePath: string]: string;
}

function write(root: string, rel: string, body: string) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
}

function treeWith(files: Tree) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-engine-surface-'));
  for (const [rel, body] of Object.entries(files)) write(root, rel, body);
  return root;
}

function runGuard(root: string, storeCeiling?: number) {
  const flags = storeCeiling === undefined ? [] : ['--store-ceiling', String(storeCeiling)];
  const args = [GUARD, '--root', root, ...flags, '--list-call-sites'];
  try {
    return {
      code: 0,
      out: execFileSyncEngineSurfaceRatchet('node', args, { encoding: 'utf8', env: gitFreeEnv() }),
    };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

function callSites(out: string): string[] {
  return out
    .split('\n')
    .filter((line) => line.startsWith('  src/'))
    .map((line) => line.trim());
}

const IMPORTS_ENGINE = "import { getEngine } from '@/shared/native/engine';\n";

const REQUIRES_ENGINE = "const { getEngine } = require('@/shared/native/engine');\n";

const IMPORTS_VELOQRS_ENGINE = "import { FfiCallKind, engine } from 'veloqrs';\n";

const IMPORTS_VELOQRS_ENGINE_BLOCK =
  "import {\n  engine,\n  startFetchAndStore,\n} from 'veloqrs';\n";

const IMPORTS_VELOQRS_WITHOUT_ENGINE =
  "import { decodeCoords, type EngineEvent } from 'veloqrs';\n";

const REQUIRES_VELOQRS_ENGINE =
  "export function run() {\n  const { engine, decodeCoords } = require('veloqrs');\n  return engine.getStats();\n}\n";

const REQUIRES_VELOQRS_ENGINE_TYPED =
  "export function run() {\n  const { engine } = require('veloqrs') as typeof import('veloqrs');\n  return engine;\n}\n";

const TAKES_ENGINE_INSTANCE =
  "function getEngine() {\n  const mod = require('veloqrs');\n  return mod.EngineClient?.getInstance() ?? null;\n}\n";

const TAKES_ENGINE_INSTANCE_INLINE =
  "export const stats = () => require('veloqrs').EngineClient.getInstance().getStats();\n";

const READS_ENGINE_OFF_REQUIRE =
  "export const stats = () => require('veloqrs').engine.getStats();\n";

const READS_ENGINE_OFF_NAMESPACE =
  "import * as veloqrs from 'veloqrs';\n\nexport const stats = () => veloqrs.engine.getStats();\n";

const NAMESPACE_WITHOUT_ENGINE =
  "import * as veloqrs from 'veloqrs';\n\nexport const decode = veloqrs.decodeCoords;\n";

const REQUIRES_VELOQRS_WITHOUT_ENGINE =
  "export function tiles() {\n  const { basemapStore } = require('veloqrs');\n  return basemapStore;\n}\n";

const IMPORTS_BOUND_DELEGATE =
  "import { elevation as backfill } from 'veloqrs';\n\nexport const pause = () => backfill.pauseElevationBackfill();\n";

const READS_BOUND_DELEGATE_OFF_NAMESPACE =
  "import * as veloqrs from 'veloqrs';\n\nexport const pause = () => veloqrs.elevation.pauseElevationBackfill();\n";

const SETS_ENGINE_STATICS =
  "const { EngineClient } = require('veloqrs');\nEngineClient.setDebugEnabled(true);\n";

/**
 * Scenario: the render-time engine read lint runs in `npm run audit`.
 *
 * Expected behaviour: an engine call in a hook or component body fails, one
 * behind a deferring boundary passes, one inside useMemo or a lazy useState
 * initialiser is reported but passes, and a loop variable that happens to be
 * called `engine` is not a read. A clean checkout exits 0, or the gate costs
 * every commit a `--no-verify`.
 */

describe('render-time engine read lint', () => {
  const roots: string[] = [];

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  const withHook = (body: string, path = 'src/features/x/hooks/useThing.ts') => {
    const root = mkdtempSync(join(tmpdir(), 'render-reads-'));
    roots.push(root);
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, `${IMPORTS}${body}`);
    return root;
  };

  /** Two files: the hook, and the module it takes a helper from. */
  const withModules = (files: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), 'render-reads-'));
    roots.push(root);
    for (const [path, body] of Object.entries(files)) {
      const full = join(root, path);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, body);
    }
    return root;
  };

  it('fails a read in the hook body', () => {
    const root = withHook('export function useThing() {\n  return getEngine()?.getStats();\n}\n');
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useThing.ts:5  useThing  engine.getStats');
  });

  it('fails a read through a const bound to the engine', () => {
    const root = withHook(
      'export function useThing() {\n  const engine = getEngine();\n  const n = engine?.getActivityCount() ?? 0;\n  return n;\n}\n'
    );
    expect(runLint(root).status).toBe(1);
  });

  it('fails a read in a component, and one reached through a local helper', () => {
    const root = withHook(
      'function readCount() {\n  const engine = getEngine();\n  return engine ? engine.getActivityCount() : 0;\n}\nexport function Thing() {\n  const count = readCount();\n  return count;\n}\n',
      'src/features/x/components/Thing.tsx'
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('Thing.tsx:9  Thing  engine.getActivityCount  via readCount:6');
  });

  it('fails a bare engine argument to a hook, which is evaluated every render', () => {
    const root = withHook(
      'export function useThing() {\n  const [n] = useState(getEngine()?.getActivityCount() ?? 0);\n  return n;\n}\n'
    );
    expect(runLint(root).status).toBe(1);
  });

  it('passes a read inside a queryFn, a useEffect, a useCallback and an event handler', () => {
    const root = withHook(
      [
        'export function useThing(id: string) {',
        '  const [n, setN] = useState(0);',
        '  useEffect(() => { setN(getEngine()?.getActivityCount() ?? 0); }, []);',
        '  const refresh = useCallback(() => getEngine()?.getStats(), []);',
        '  const onPress = () => { const engine = getEngine(); engine?.triggerRefresh("activities"); };',
        '  useQuery({ queryKey: ["x", id], queryFn: () => getEngine()?.getActivityIntervals(id) ?? null });',
        '  return { n, refresh, onPress };',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root);
    expect(status).toBe(0);
    expect(output).toContain('render-time reads: 0');
  });

  it('reports a useMemo read and a lazy initialiser without failing', () => {
    const root = withHook(
      [
        'export function useThing(trigger: number) {',
        '  const [first] = useState(() => getEngine()?.getActivityCount() ?? 0);',
        '  const stats = useMemo(() => getEngine()?.getStats(), [trigger]);',
        '  return { first, stats };',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root, '--verbose');
    expect(status).toBe(0);
    expect(output).toContain('useThing.ts:6  useThing  engine.getStats  deps [trigger]');
    expect(output).toContain('useThing.ts:5  useThing  engine.getActivityCount');
    expect(output).toContain('memo reads: 1, unkeyed memo reads: 0, initialiser reads: 1');
  });

  it('fails a useMemo read keyed only on a bare useEngineSubscription trigger', () => {
    const root = withHook(
      [
        "import { useEngineSubscription } from '@/shared/native/useEngineSubscription';",
        'export function useThing() {',
        "  const trigger = useEngineSubscription(['activities']);",
        '  return useMemo(() => getEngine()?.getStats(), [trigger]);',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useThing.ts:7  useThing  engine.getStats  deps [trigger]');
    expect(output).toContain('useEngineRead');
  });

  it('fails a bare-trigger memo whose other deps are inputs, whatever the trigger is called', () => {
    const root = withHook(
      [
        "import { useEngineSubscription } from '@/shared/native/useEngineSubscription';",
        'export function useThing(id: string) {',
        "  const sectionsTick = useEngineSubscription(['sections']);",
        '  return useMemo(() => getEngine()?.getSectionById(id), [id, sectionsTick]);',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useEngineRead');
  });

  it('fails a bare-trigger memo whose other key is a precomputed fallback', () => {
    const root = withHook(
      [
        "import { useEngineSubscription } from '@/shared/native/useEngineSubscription';",
        'export function useThing(ids: string[], preComputedBundle?: number[]) {',
        "  const trigger = useEngineSubscription(['sections']);",
        '  return useMemo(',
        '    () => preComputedBundle ?? getEngine()?.getActivityHighlightsBundle(ids),',
        '    [ids, trigger, preComputedBundle]',
        '  );',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useEngineRead');
  });

  it('fails a bare-trigger memo that reaches the engine through a helper', () => {
    const root = withHook(
      [
        "import { useEngineSubscription } from '@/shared/native/useEngineSubscription';",
        'function readStats() {',
        '  return getEngine()?.getStats();',
        '}',
        'export function useThing() {',
        "  const trigger = useEngineSubscription(['activities']);",
        '  return useMemo(() => readStats(), [trigger]);',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useEngineRead');
  });

  it('passes a memo keyed on the reader useEngineRead hands back', () => {
    const root = withHook(
      [
        "import { useEngineRead } from '@/shared/native/useEngineSubscription';",
        'export function useThing(id: string) {',
        "  const readSections = useEngineRead(['sections']);",
        '  const direct = useMemo(() => {',
        '    void readSections;',
        '    return getEngine()?.getSectionById(id);',
        '  }, [id, readSections]);',
        '  const through = useMemo(',
        '    () => readSections((engine) => engine.getExcludedRouteActivityIds(id)),',
        '    [id, readSections]',
        '  );',
        '  return { direct, through };',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root, '--verbose');
    expect(status).toBe(0);
    expect(output).toContain('useThing.ts:9  useThing  engine.getSectionById');
  });

  it('leaves a caller key alone even when it shares a name with a trigger', () => {
    const root = withHook(
      [
        'export function useThing(refreshKey: number, tick: number) {',
        '  return useMemo(() => getEngine()?.getStats(), [refreshKey, tick]);',
        '}',
        '',
      ].join('\n')
    );
    expect(runLint(root).status).toBe(0);
  });

  it('fails a useMemo read keyed on its inputs alone, which nothing re-runs', () => {
    const root = withHook(
      [
        'export function useThing(id: string) {',
        '  return useMemo(() => getEngine()?.getSectionById(id), [id]);',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useThing.ts:5  useThing  engine.getSectionById  deps [id]');
  });

  it('fails a useMemo read with no dependency array at all', () => {
    const root = withHook(
      'export function useThing() {\n  return useMemo(() => getEngine()?.getStats());\n}\n'
    );
    expect(runLint(root).status).toBe(1);
  });

  it('fails a useMemo read keyed on an empty array', () => {
    const root = withHook(
      'export function useThing() {\n  return useMemo(() => getEngine()?.getRetiredSections(), []);\n}\n'
    );
    expect(runLint(root).status).toBe(1);
  });

  it('passes a useMemo read whose deps carry a precomputed value', () => {
    const root = withHook(
      [
        'export function useThing(preComputedActivityCount?: number) {',
        '  return useMemo(',
        '    () => preComputedActivityCount ?? getEngine()?.getActivityCount() ?? 0,',
        '    [preComputedActivityCount]',
        '  );',
        '}',
        '',
      ].join('\n')
    );
    expect(runLint(root).status).toBe(0);
  });

  it('passes a useMemo read keyed on a precomputed value hoisted out of its wrapper', () => {
    // Scenario: a screen bundle is hoisted into a local so the memo keys on the
    // bundle's own array rather than the wrapper literal the screen rebuilds.
    // Expected behaviour: the hoisted local is still a precomputed value.
    const root = withHook(
      [
        'export function useThing(preComputed?: { metrics: number[] }) {',
        '  const bundledMetrics = preComputed?.metrics;',
        '  return useMemo(',
        '    () => bundledMetrics ?? getEngine()?.getActivityMetrics() ?? [],',
        '    [bundledMetrics]',
        '  );',
        '}',
        '',
      ].join('\n')
    );
    expect(runLint(root).status).toBe(0);
  });

  it('ignores a loop variable or field that is merely called engine', () => {
    const root = withHook(
      [
        'export function useThing(engines: { id: string }[]) {',
        '  return useMemo(() => {',
        '    const out: string[] = [];',
        '    for (const engine of engines) out.push(engine.id.toUpperCase());',
        '    return out;',
        '  }, [engines]);',
        '}',
        'export function Plain() {',
        '  const ids: string[] = [];',
        '  for (const engine of [{ id: "a" }]) ids.push(engine.id.trim());',
        '  return ids;',
        '}',
        '',
      ].join('\n')
    );
    const { status, output } = runLint(root, '--verbose');
    expect(status).toBe(0);
    expect(output).toContain('memo reads: 0');
  });

  it('ignores a plain function that is neither a hook nor a component', () => {
    const root = withHook(
      'export function readCount() {\n  return getEngine()?.getActivityCount() ?? 0;\n}\n',
      'src/features/x/lib/read.ts'
    );
    expect(runLint(root).status).toBe(0);
  });

  it('fails a read reached through a helper imported by alias', () => {
    const root = withModules({
      'src/features/x/lib/read.ts':
        "import { getEngine } from '@/shared/native/engine';\n" +
        'export function readBody(id: string) {\n' +
        '  return getEngine()?.getActivityStreams(id) ?? null;\n' +
        '}\n',
      'src/features/x/hooks/useThing.ts':
        "import { readBody } from '@/features/x/lib/read';\n" +
        'export function useThing(id: string) {\n' +
        '  return readBody(id) !== null;\n' +
        '}\n',
    });
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useThing.ts:3  useThing  engine.getActivityStreams  via readBody:3');
  });

  it('follows a relative import and one through a barrel', () => {
    const root = withModules({
      'src/features/x/lib/read.ts':
        "import { getEngine } from '@/shared/native/engine';\n" +
        'export function readBody(id: string) {\n' +
        '  return getEngine()?.getActivityStreams(id) ?? null;\n' +
        '}\n',
      'src/features/x/lib/index.ts': "export { readBody } from './read';\n",
      'src/features/x/hooks/useNear.ts':
        "import { readBody } from '../lib/read';\n" +
        'export function useNear(id: string) {\n  return readBody(id);\n}\n',
      'src/features/x/hooks/useBarrel.ts':
        "import { readBody } from '@/features/x/lib';\n" +
        'export function useBarrel(id: string) {\n  return readBody(id);\n}\n',
    });
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useNear.ts:3  useNear  engine.getActivityStreams');
    expect(output).toContain('useBarrel.ts:3  useBarrel  engine.getActivityStreams');
  });

  it('passes an imported helper called from inside a queryFn', () => {
    const root = withModules({
      'src/features/x/lib/read.ts':
        "import { getEngine } from '@/shared/native/engine';\n" +
        'export function readBody(id: string) {\n' +
        '  return getEngine()?.getActivityStreams(id) ?? null;\n' +
        '}\n',
      'src/features/x/hooks/useThing.ts':
        "import { useQuery } from '@tanstack/react-query';\n" +
        "import { readBody } from '@/features/x/lib/read';\n" +
        'export function useThing(id: string) {\n' +
        '  return useQuery({ queryKey: ["x", id], queryFn: () => readBody(id) });\n' +
        '}\n',
    });
    const { status, output } = runLint(root);
    expect(status).toBe(0);
    expect(output).toContain('render-time reads: 0');
  });

  it('does not follow an imported helper whose own read is deferred', () => {
    const root = withModules({
      'src/features/x/lib/read.ts':
        "import { getEngine } from '@/shared/native/engine';\n" +
        'export function subscribe(fn: () => void) {\n' +
        '  setTimeout(() => { getEngine()?.getStats(); fn(); }, 0);\n' +
        '}\n',
      'src/features/x/hooks/useThing.ts':
        "import { subscribe } from '@/features/x/lib/read';\n" +
        'export function useThing() {\n  return subscribe(() => {});\n}\n',
    });
    expect(runLint(root).status).toBe(0);
  });

  it.each([
    ['imported from veloqrs', "import { engine } from 'veloqrs';\n", 'engine'],
    [
      'imported from veloqrs under another name',
      "import { engine as client } from 'veloqrs';\n",
      'client',
    ],
  ])('fails a read through the engine %s', (_form, imports, name) => {
    const root = withModules({
      'src/features/x/components/Stats.tsx': `${imports}export function Stats() {\n  const stats = ${name}.getStats();\n  return stats;\n}\n`,
    });
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('Stats.tsx:3  Stats  engine.getStats');
  });

  it.each([
    ['a namespace import', "import * as V from 'veloqrs';\n", 'V.engine.getStats()'],
    ['a variable holding the require', "const v = require('veloqrs');\n", 'v.engine.getStats()'],
    ['an inline require', '', "require('veloqrs').engine.getStats()"],
    [
      'a require destructure',
      "const { engine: client } = require('veloqrs');\n",
      'client.getStats()',
    ],
    [
      'the EngineClient instance',
      "import { EngineClient } from 'veloqrs';\n",
      'EngineClient.getInstance().getStats()',
    ],
    [
      'a handle bound from the EngineClient instance',
      "import { EngineClient } from 'veloqrs';\nconst held = EngineClient.getInstance();\n",
      'held.getStats()',
    ],
    [
      'the shared module imported by a relative path',
      "import { getEngine } from '../../../shared/native/engine';\n",
      'getEngine()?.getStats()',
    ],
  ])('fails a render read through %s', (_form, imports, call) => {
    const root = withModules({
      'src/features/x/components/Stats.tsx': `${imports}export function Stats() {\n  const stats = ${call};\n  return stats;\n}\n`,
    });
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('Stats.tsx');
  });

  it('passes the engine imported from veloqrs when it is read only inside an effect', () => {
    const root = withModules({
      'src/features/x/components/Stats.tsx':
        "import { useEffect } from 'react';\nimport { engine } from 'veloqrs';\nexport function Stats() {\n  useEffect(() => {\n    engine.getStats();\n  }, []);\n  return null;\n}\n",
    });
    expect(runLint(root).status).toBe(0);
  });

  it.each([
    ['a useMemo', 'const client = useMemo(() => getEngine(), []);'],
    [
      'a useMemo with a block body',
      'const client = useMemo(() => {\n    return getEngine();\n  }, []);',
    ],
    ['a useRef', 'const client = useRef(getEngine()).current;'],
    ['a useState initialiser', 'const [client] = useState(() => getEngine());'],
  ])('fails a render read through a handle held in %s', (_form, binding) => {
    const root = withHook(
      `import { useRef } from 'react';\nexport function useThing() {\n  ${binding}\n  return client?.getStats();\n}\n`
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useThing  engine.getStats');
  });

  it('fails a memo keyed on a handle held in a useMemo, which nothing re-runs after a sync', () => {
    const root = withHook(
      'export function useThing() {\n  const client = useMemo(() => getEngine(), []);\n  return useMemo(() => client?.sectionDetectionAwaiting() ?? null, [client]);\n}\n'
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('useMemo that nothing re-runs');
    expect(output).toContain('engine.sectionDetectionAwaiting');
  });

  it('does not take a memo holding a read for a handle', () => {
    const root = withHook(
      'export function useThing(refreshKey: number) {\n  const stats = useMemo(() => getEngine()?.getStats(), [refreshKey]);\n  return stats?.summary.toString();\n}\n'
    );
    const { status, output } = runLint(root, '--verbose');
    expect(status).toBe(0);
    expect(output).not.toContain('engine.toString');
  });

  it('fails on a stale allowlist entry so the list never outlives the debt', () => {
    // A file the real allowlist names, present but without the read it excuses.
    const root = withHook(
      'export function useThing() {\n  return 1;\n}\n',
      'src/features/settings/components/StreamHistoryRow.tsx'
    );
    const { status, output } = runLint(root);
    expect(status).toBe(1);
    expect(output).toContain('Stale ALLOWLIST');
  });
});

describe('engineSurfaceRatchet', () => {
  /**
   * Scenario: the count of stores may only fall, against a ceiling
   * config/suite-ceilings.json carries. The files reaching the engine directly are counted and listed but
   * carry no ceiling, so a feature may add one.
   *
   * Expected behaviour: the guard refuses a store count over or under its ceiling,
   * and lists the engine call sites it found without ever failing on how many.
   */

  /** The files the guard listed as reaching the engine. */

  describe('the engine call sites, which carry no ceiling', () => {
    it('passes with more engine-reaching files than any earlier tree had, and lists them all', () => {
      const files: Tree = {};
      for (let i = 0; i < 120; i++) files[`src/features/f${i}/use${i}.ts`] = IMPORTS_ENGINE;
      const root = treeWith(files);

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(callSites(out)).toHaveLength(120);
      expect(out).toContain('120 call sites');
    });

    it('lists the one new file beside the existing one', () => {
      const root = treeWith({
        'src/features/a/useA.ts': IMPORTS_ENGINE,
        'src/features/b/useB.ts': IMPORTS_ENGINE,
      });

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(callSites(out)).toEqual(['src/features/a/useA.ts', 'src/features/b/useB.ts']);
    });

    it('counts a require as a call site, since it reaches the same module', () => {
      const root = treeWith({ 'src/features/a/RouteSettingsStore.ts': REQUIRES_ENGINE });

      expect(callSites(runGuard(root, 1).out)).toEqual(['src/features/a/RouteSettingsStore.ts']);
    });

    it('counts the engine binding imported from veloqrs, which reaches the same engine', () => {
      const root = treeWith({ 'src/features/a/tilePass.ts': IMPORTS_VELOQRS_ENGINE });

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(out).toContain('src/features/a/tilePass.ts');
    });

    it('counts the engine binding inside a multi-line veloqrs import block', () => {
      const root = treeWith({ 'src/features/a/useFetcher.ts': IMPORTS_VELOQRS_ENGINE_BLOCK });

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(out).toContain('src/features/a/useFetcher.ts');
    });

    it('counts a bound delegate imported from veloqrs, which reaches the same engine', () => {
      const root = treeWith({
        'src/features/a/pauseButton.ts': IMPORTS_BOUND_DELEGATE,
        'src/features/a/pauseLink.ts': READS_BOUND_DELEGATE_OFF_NAMESPACE,
      });

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(out).toContain('src/features/a/pauseButton.ts');
      expect(out).toContain('src/features/a/pauseLink.ts');
    });

    it('does not count a veloqrs import that takes no engine binding', () => {
      const root = treeWith({ 'src/features/a/decode.ts': IMPORTS_VELOQRS_WITHOUT_ENGINE });

      expect(callSites(runGuard(root, 0).out)).toEqual([]);
    });

    it.each([
      ['a require destructure that takes the engine', REQUIRES_VELOQRS_ENGINE],
      ['a typed require destructure that takes the engine', REQUIRES_VELOQRS_ENGINE_TYPED],
      ['an EngineClient instance taken through a module binding', TAKES_ENGINE_INSTANCE],
      ['an EngineClient instance taken inline from the require', TAKES_ENGINE_INSTANCE_INLINE],
      ['the engine read off the require', READS_ENGINE_OFF_REQUIRE],
      ['the engine read off a namespace import', READS_ENGINE_OFF_NAMESPACE],
    ])('counts %s, which reaches the same engine', (_form, body) => {
      const root = treeWith({ 'src/features/a/task.ts': body });

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(out).toContain('src/features/a/task.ts');
    });

    it.each([
      [
        'the module held in a variable',
        "const v = require('veloqrs');\nexport const stats = () => v.engine.getStats();\n",
      ],
      [
        'the shared engine module by a relative path',
        "import { getEngine } from '../../shared/native/engine';\nexport const n = () => getEngine();\n",
      ],
      [
        'the shared engine module by a dynamic import',
        "export const load = async () => (await import('@/shared/native/engine')).getEngine();\n",
      ],
      [
        'the engine read off a dynamic import of veloqrs',
        "export const load = async () => (await import('veloqrs')).engine;\n",
      ],
    ])('counts %s', (_form, body) => {
      const root = treeWith({ 'src/features/a/task.ts': body });

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(out).toContain('src/features/a/task.ts');
    });

    it('does not count a relative import of a module that only shares the name', () => {
      const root = treeWith({
        'src/features/a/task.ts': "import { run } from './engine';\nexport const x = run;\n",
      });

      expect(callSites(runGuard(root, 0).out)).toEqual([]);
    });

    it.each([
      ['a require that takes no engine binding', REQUIRES_VELOQRS_WITHOUT_ENGINE],
      ['the EngineClient statics, which hold no instance', SETS_ENGINE_STATICS],
      ['a namespace import that reads no engine', NAMESPACE_WITHOUT_ENGINE],
    ])('does not count %s', (_form, body) => {
      const root = treeWith({ 'src/features/a/task.ts': body });

      expect(callSites(runGuard(root, 0).out)).toEqual([]);
    });

    it('counts a file once when it reaches the engine both ways', () => {
      const root = treeWith({
        'src/features/a/useBoth.ts': IMPORTS_ENGINE + IMPORTS_VELOQRS_ENGINE_BLOCK,
      });

      expect(callSites(runGuard(root, 0).out)).toEqual(['src/features/a/useBoth.ts']);
    });

    it('spares the shared engine layer, which is where the module belongs', () => {
      const root = treeWith({ 'src/shared/native/useEngineReady.ts': IMPORTS_ENGINE });

      expect(callSites(runGuard(root, 0).out)).toEqual([]);
    });

    it('spares the tests, which mock the module rather than reaching it', () => {
      const root = treeWith({ 'src/__tests__/hooks/a.test.ts': IMPORTS_ENGINE });

      expect(callSites(runGuard(root, 0).out)).toEqual([]);
    });
  });

  describe('the store ceiling', () => {
    it('counts every file whose name ends in Store.ts, wherever it sits', () => {
      const root = treeWith({
        'src/shared/app/AuthStore.ts': 'export const a = 1;\n',
        'src/features/insights/lib/fingerprintStore.ts': 'export const b = 2;\n',
      });

      expect(runGuard(root, 2).code).toBe(0);
      const { code, out } = runGuard(root, 1);
      expect(code).toBe(1);
      expect(out).toContain('fingerprintStore.ts');
    });

    it('does not count a store under the tests', () => {
      const root = treeWith({ 'src/__tests__/providers/FakeStore.ts': 'export const a = 1;\n' });

      expect(runGuard(root, 0).code).toBe(0);
    });

    it('reads the ceiling from config/suite-ceilings.json when no flag is given', () => {
      const root = treeWith({
        'config/suite-ceilings.json': JSON.stringify({ storeCeiling: 2 }),
        'src/shared/app/AuthStore.ts': 'export const a = 1;\n',
        'src/features/insights/lib/fingerprintStore.ts': 'export const b = 2;\n',
      });

      expect(runGuard(root).code).toBe(0);
    });

    it('refuses a store count over the json ceiling, with no flag', () => {
      const root = treeWith({
        'config/suite-ceilings.json': JSON.stringify({ storeCeiling: 1 }),
        'src/shared/app/AuthStore.ts': 'export const a = 1;\n',
        'src/features/insights/lib/fingerprintStore.ts': 'export const b = 2;\n',
      });

      const { code, out } = runGuard(root);
      expect(code).toBe(1);
      expect(out).toContain('ceiling 1');
    });

    it('names the json file when the store count falls under its ceiling', () => {
      const root = treeWith({
        'config/suite-ceilings.json': JSON.stringify({ storeCeiling: 3 }),
        'src/shared/app/AuthStore.ts': 'export const a = 1;\n',
        'src/features/insights/lib/fingerprintStore.ts': 'export const b = 2;\n',
      });

      const { code, out } = runGuard(root);
      expect(code).toBe(1);
      expect(out).toContain('config/suite-ceilings.json');
    });

    it('refuses a tree whose json holds no store ceiling, rather than a ceiling of zero', () => {
      const root = treeWith({ 'src/shared/app/AuthStore.ts': 'export const a = 1;\n' });

      const { code, out } = runGuard(root);
      expect(code).toBe(1);
      expect(out).toContain('config/suite-ceilings.json');
    });
  });

  describe('a checkout, where the index is the tree being committed', () => {
    function checkoutWith(files: Tree) {
      const root = treeWith(files);
      // `runGit`, never a bare `execFileSync`: git exports `GIT_DIR`,
      // `GIT_INDEX_FILE` and `GIT_WORK_TREE` to everything a hook runs and they
      // beat `cwd`, so the `git add -A` below wrote the repository's own index
      // when the suite ran from `pre-merge-commit`.
      const git = (...args: string[]) => runGit(args, root);
      git('init', '-q');
      git('config', 'user.email', 'guard@test');
      git('config', 'user.name', 'Guard');
      git('add', '-A');
      return { root, git };
    }

    it('counts the staged call site and not the one only on disk', () => {
      const { root } = checkoutWith({ 'src/features/a/useA.ts': IMPORTS_ENGINE });
      // Another session's unsaved file must not fail a merge that never touched
      // it, which is what a whole-tree total does.
      write(root, 'src/features/b/useB.ts', IMPORTS_ENGINE);

      expect(callSites(runGuard(root, 0).out)).toEqual(['src/features/a/useA.ts']);
    });

    it('counts a store the index holds and not an untracked one beside it', () => {
      const { root } = checkoutWith({ 'src/shared/app/AuthStore.ts': 'export const a = 1;\n' });
      write(root, 'src/shared/app/DraftStore.ts', 'export const b = 2;\n');

      expect(runGuard(root, 1).code).toBe(0);
    });

    it('counts a staged multi-line veloqrs engine import', () => {
      const { root } = checkoutWith({
        'src/features/a/useA.ts': IMPORTS_ENGINE,
        'src/features/b/useFetcher.ts': IMPORTS_VELOQRS_ENGINE_BLOCK,
      });

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(out).toContain('src/features/b/useFetcher.ts');
    });

    it.each([
      ['require destructure', REQUIRES_VELOQRS_ENGINE],
      ['EngineClient instance', TAKES_ENGINE_INSTANCE],
    ])('counts a staged %s', (_form, body) => {
      const { root } = checkoutWith({
        'src/features/a/useA.ts': IMPORTS_ENGINE,
        'src/features/b/task.ts': body,
      });

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(out).toContain('src/features/b/task.ts');
    });

    it('reads the staged veloqrs import, not the edit on disk that dropped the engine', () => {
      const { root } = checkoutWith({ 'src/features/b/tilePass.ts': IMPORTS_VELOQRS_ENGINE });
      write(root, 'src/features/b/tilePass.ts', IMPORTS_VELOQRS_WITHOUT_ENGINE);

      expect(callSites(runGuard(root, 0).out)).toEqual(['src/features/b/tilePass.ts']);
    });

    it('lists a call site staged after the first', () => {
      const { root, git } = checkoutWith({ 'src/features/a/useA.ts': IMPORTS_ENGINE });
      write(root, 'src/features/b/useB.ts', IMPORTS_ENGINE);
      git('add', '-A');

      const { code, out } = runGuard(root, 0);
      expect(code).toBe(0);
      expect(out).toContain('src/features/b/useB.ts');
    });
  });

  /**
   * Scenario: git hands `GIT_DIR`, `GIT_INDEX_FILE` and `GIT_WORK_TREE` to
   * everything a hook runs and those beat `cwd`, and `npm run audit` runs this
   * guard from `pre-commit` and from `merge-gates.sh`.
   *
   * Expected behaviour: the guard answers about the root it was given. Reading
   * another tree's index, it counted nothing and then told the reader to lower
   * both ceilings to zero, which hands back every file a sweep had taken.
   */

  describe('a run under the environment a hook inherits', () => {
    /** A checkout whose index this guard has nothing to do with. */
    function foreignCheckout(): string {
      const root = treeWith({ 'README.md': 'x\n' });
      runGit(['init', '-q'], root);
      runGit(['add', '-A'], root);
      return root;
    }

    function runGuardWithEnv(root: string, env: NodeJS.ProcessEnv) {
      const args = [GUARD, '--root', root, '--store-ceiling', '0', '--list-call-sites'];
      try {
        // inherits-git-env: deliberate. `env` is a parameter here because one case
        // asks what the guard reports under a `GIT_DIR` pointing elsewhere.
        return {
          code: 0,
          out: execFileSyncEngineSurfaceRatchet('node', args, { encoding: 'utf8', env }),
        };
      } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    }

    it('counts the root it was given, not the tree its environment names', () => {
      const root = treeWith({ 'src/features/a/useA.ts': IMPORTS_ENGINE });
      runGit(['init', '-q'], root);
      runGit(['add', '-A'], root);
      const foreign = foreignCheckout();

      const { code, out } = runGuardWithEnv(root, {
        ...process.env,
        GIT_DIR: path.join(foreign, '.git'),
        GIT_WORK_TREE: foreign,
      });

      expect(callSites(out)).toEqual(['src/features/a/useA.ts']);
      expect(code).toBe(0);
    });

    it('refuses a tree it read nothing from, rather than counting it as zero', () => {
      const root = treeWith({ 'README.md': 'x\n' });
      runGit(['init', '-q'], root);
      runGit(['add', '-A'], root);

      const { code, out } = runGuard(root, 0);

      expect(code).toBe(1);
      expect(out).toContain('read nothing');
      expect(out).not.toContain('Lower the ceiling');
    });
  });

  /**
   * Scenario: a worktree's index named a blob its object store no longer held.
   * `git grep --cached` printed "unable to read" for the file and exited 1, the
   * same code as "nothing matched", and the guard took it as no match. It printed
   * one call site fewer and asked for the ceiling to fall, which was followed, and
   * main went red on the next full read.
   *
   * Expected behaviour: a blob the guard cannot read fails it and names the path,
   * whether `git grep` or `git show` is the one that could not read it, and it
   * never advises a lower ceiling on a count it did not finish.
   */

  describe('an index entry whose blob cannot be read', () => {
    function checkoutWith(files: Tree) {
      const root = treeWith(files);
      runGit(['init', '-q'], root);
      runGit(['add', '-A'], root);
      return root;
    }

    /** Delete the object the index names for `rel`, as a pruned mirror did. */
    function dropBlob(root: string, rel: string) {
      const sha = runGit(['rev-parse', `:${rel}`], root).trim();
      fs.rmSync(path.join(root, '.git', 'objects', sha.slice(0, 2), sha.slice(2)));
    }

    /** A `git` first on the PATH that fails every `show`, the second read. */
    function gitFailingShow(): string {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-git-shim-'));
      const real = execFileSyncEngineSurfaceRatchet('sh', ['-c', 'command -v git'], {
        encoding: 'utf8',
        env: gitFreeEnv(),
      }).trim();
      const shim = path.join(dir, 'git');
      fs.writeFileSync(
        shim,
        `#!/bin/sh\nif [ "$1" = show ]; then echo "fatal: bad object $2" >&2; exit 128; fi\nexec ${JSON.stringify(real)} "$@"\n`
      );
      fs.chmodSync(shim, 0o755);
      return dir;
    }

    function runGuardOnPath(root: string, pathPrefix: string) {
      const args = [GUARD, '--root', root, '--store-ceiling', '0', '--list-call-sites'];
      try {
        const out = execFileSyncEngineSurfaceRatchet('node', args, {
          encoding: 'utf8',
          env: { ...gitFreeEnv(), PATH: `${pathPrefix}${path.delimiter}${process.env.PATH}` },
        });
        return { code: 0, out };
      } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    }

    it('fails on an unreadable call site rather than asking for the ceiling to fall', () => {
      const root = checkoutWith({
        'src/features/a/useA.ts': IMPORTS_ENGINE,
        'src/features/b/plain.ts': 'export const b = 1;\n',
      });
      dropBlob(root, 'src/features/a/useA.ts');

      const { code, out } = runGuard(root, 0);

      expect(code).not.toBe(0);
      expect(out).toContain('src/features/a/useA.ts');
      expect(out).not.toContain('Lower the ceiling');
    });

    it('fails on an unreadable file even when the count it did finish sits on the ceiling', () => {
      const root = checkoutWith({
        'src/features/a/useA.ts': IMPORTS_ENGINE,
        'src/features/b/task.ts': REQUIRES_VELOQRS_ENGINE,
      });
      dropBlob(root, 'src/features/b/task.ts');

      const { code, out } = runGuard(root, 0);

      expect(code).not.toBe(0);
      expect(out).toContain('src/features/b/task.ts');
    });

    it('still reads a tree where nothing matches one of the patterns as no match', () => {
      const root = checkoutWith({ 'src/features/a/plain.ts': 'export const a = 1;\n' });

      const { code, out } = runGuard(root, 0);

      expect(out).not.toContain('could not read');
      expect(code).toBe(0);
    });

    it('fails when git show cannot read a candidate, rather than counting it out', () => {
      const root = checkoutWith({ 'src/features/b/decode.ts': IMPORTS_VELOQRS_WITHOUT_ENGINE });

      const { code, out } = runGuardOnPath(root, gitFailingShow());

      expect(code).not.toBe(0);
      expect(out).toContain('src/features/b/decode.ts');
    });

    it('fails when git show cannot read the only call site, and asks for no lower ceiling', () => {
      const root = checkoutWith({ 'src/features/b/tilePass.ts': IMPORTS_VELOQRS_ENGINE });

      const { code, out } = runGuardOnPath(root, gitFailingShow());

      expect(code).not.toBe(0);
      expect(out).toContain('src/features/b/tilePass.ts');
      expect(out).not.toContain('Lower the ceiling');
    });
  });
});
