import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import {
  callsIn,
  clientCallRows,
  clientMethodExports,
  clientMethods,
  clientMethodReach,
  clientReachProblems,
  namespaceImports,
  namespaceMethodExports,
  OWNED_ELSEWHERE,
  type Call,
  type Reach,
  callIsAttributed,
  exportedKeys,
  exportedNames,
  isCallerFile,
  isDelegateFile,
  keyOf,
  ownedElsewhereProblems,
  reachOf,
  resolveCall,
  exportNameOf,
  standaloneCallsIn,
  typeBindings,
  assignedBindings,
} from '../../../scripts/lib/ffiUsage';
import { ffiManifest } from '../../../scripts/lib/ffiExports';
import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

describe('engine client reach', () => {
  // Scenario: `ffi:unused` counts callers per Rust export, so a client method
  // nothing calls is invisible whenever its export is reached by another name.
  // Five such methods were found by hand for exactly that reason.
  //
  // Expected behaviour: the same count is available per `EngineClient` method,
  // so the next one is found by running the report rather than by reading the
  // class.

  const CLASS = `
export class EngineClient {
  private engine!: VeloqEngine;

  getSections = (): FfiSection[] => sectionDelegates.getSections(this);

  getSectionById = (id: string): FfiSection | null =>
    sectionDelegates.getSectionById(this, id);

  /** A comment naming getSections() is not a call. */
  getGroupSummaries = () => routeDelegates.getGroupSummaries(this);
}
`;

  describe('the EngineClient method report', () => {
    it('reads every method the class declares', () => {
      expect(clientMethods(CLASS)).toEqual(['getSections', 'getSectionById', 'getGroupSummaries']);
    });

    it('counts a screen calling the method through the engine handle', () => {
      const reach = clientMethodReach(CLASS, [
        { file: 'src/features/routes/useSections.ts', source: 'engine.getSectionById(id);' },
      ]);

      expect(reach.get('getSectionById')).toBe(1);
      expect(reach.get('getSections')).toBe(0);
    });

    it('does not count the class defining the method as a caller of it', () => {
      const reach = clientMethodReach(CLASS, [
        { file: 'modules/veloqrs/src/EngineClient.ts', source: CLASS },
      ]);

      expect(reach.get('getSections')).toBe(0);
    });

    it('does not count the delegate the method forwards to', () => {
      const reach = clientMethodReach(CLASS, [
        {
          file: 'modules/veloqrs/src/delegates/sections/queries.ts',
          source: 'export function getSections(host) { return host.engine.sections().getAll(); }',
        },
      ]);

      expect(reach.get('getSections')).toBe(0);
    });

    it('does not count a test or a mock as a caller', () => {
      const reach = clientMethodReach(CLASS, [
        { file: 'src/__tests__/hooks/useSections.test.ts', source: 'engine.getSections();' },
        { file: 'src/__mocks__/engine.ts', source: 'engine.getSections();' },
      ]);

      expect(reach.get('getSections')).toBe(0);
    });

    it('does not count a mention inside a comment', () => {
      const reach = clientMethodReach(CLASS, [
        {
          file: 'src/features/activity/useHighlights.ts',
          source: '// indicators come from getSections()\nconst x = 1;',
        },
      ]);

      expect(reach.get('getSections')).toBe(0);
    });

    it('counts a method called through an optional call', () => {
      const reach = clientMethodReach(CLASS, [
        {
          file: 'src/shared/app/GlobalDataSync.tsx',
          source: 'const s = engine.getSections?.() ?? [];',
        },
      ]);

      expect(reach.get('getSections')).toBe(1);
    });

    it('reads a member declared with method syntax, and skips what no caller can name', () => {
      const source = `
export class EngineClient {
  private constructor() {}

  static getInstance(): EngineClient {
    return instance;
  }

  get ready(): boolean {
    return true;
  }

  set handle(value: Handle | null) {
    this.inner = value;
  }

  private ensureOpen(): boolean {
    return true;
  }

  async runWipe(): Promise<void> {
    await wipe(this);
  }

  timed<T>(name: string, fn: () => T): T {
    return fn();
  }

  clearOrchards(): void {
    if (!this.ready) return;
  }

  getHarvests = (): Harvest[] => harvestDelegates.getHarvests(this);
}
`;

      expect(clientMethods(source)).toEqual([
        'getInstance',
        'runWipe',
        'timed',
        'clearOrchards',
        'getHarvests',
      ]);
    });
  });

  describe('the EngineClient reach check', () => {
    const reach = new Map([
      ['getOrchards', 2],
      ['getHarvests', 0],
      ['getPruning', 0],
    ]);

    it('passes when every unreached method is listed with a reason', () => {
      expect(clientReachProblems(reach, { getHarvests: 'why', getPruning: 'why' })).toEqual({
        unlisted: [],
        stale: [],
      });
    });

    it('names an unreached method the list does not hold', () => {
      expect(clientReachProblems(reach, { getHarvests: 'why' })).toEqual({
        unlisted: ['getPruning'],
        stale: [],
      });
    });

    it('names a listed method that a caller now reaches, or that the class no longer declares', () => {
      expect(
        clientReachProblems(reach, {
          getHarvests: 'why',
          getPruning: 'why',
          getOrchards: 'why',
          getGrafts: 'why',
        })
      ).toEqual({ unlisted: [], stale: ['getOrchards', 'getGrafts'] });
    });
  });

  describe('the EngineClient export reach', () => {
    const CLIENT = `
import * as orchard from './delegates/orchard';

export class EngineClient {
  pickPears = () => orchard.pickPears(this);

  searchPears = (term: string) => orchard.searchPears(this, term);
}
`;
    const KEYS = [
      { key: 'OrchardManager.getPears', object: 'OrchardManager', camelName: 'getPears' },
    ];
    const LOCAL = { orchard: 'OrchardManager' };

    const HELPER = `
function readPears(host) {
  return host.engine.orchard().getPears();
}
`;
    const EXPORTS = `
export function pickPears(host) {
  return readPears(host);
}

export function searchPears(host, term) {
  return readPears(host).filter((pear) => pear.name.includes(term));
}
`;

    const rowsFor = (delegate: string) =>
      clientMethodExports(
        CLIENT,
        new Map([['modules/veloqrs/src/delegates/orchard.ts', delegate]]),
        KEYS,
        LOCAL
      );

    it('follows an unexported helper declared after the exports into both callers', () => {
      const rows = rowsFor(EXPORTS + HELPER);

      expect(rows.get('pickPears')).toEqual(['OrchardManager.getPears']);
      expect(rows.get('searchPears')).toEqual(['OrchardManager.getPears']);
    });

    it('follows an unexported helper declared before the exports into both callers', () => {
      const rows = rowsFor(HELPER + EXPORTS);

      expect(rows.get('pickPears')).toEqual(['OrchardManager.getPears']);
      expect(rows.get('searchPears')).toEqual(['OrchardManager.getPears']);
    });
  });

  describe('the bound namespace export reach', () => {
    const BARREL = `
import { bindDelegates } from './delegates/bind';
import * as orchardDelegates from './delegates/orchard';

export const engine = EngineClient.getInstance();
export const orchard = bindDelegates(engine, orchardDelegates);
`;
    const KEYS = [
      { key: 'OrchardManager.getPears', object: 'OrchardManager', camelName: 'getPears' },
    ];
    const LOCAL = { orchard: 'OrchardManager' };
    const DELEGATE = `
export function pickPears(host) {
  return host.engine.orchard().getPears();
}
`;
    const rows = namespaceMethodExports(
      BARREL,
      new Map([['modules/veloqrs/src/delegates/orchard.ts', DELEGATE]]),
      KEYS,
      LOCAL
    );
    const rowsOf = (caller: string) => {
      const imported = namespaceImports(caller, new Set(rows.keys()));
      return callsIn(caller).flatMap((call) => clientCallRows(call, new Map(), {}, rows, imported));
    };

    it('reaches the export a namespace function forwards to', () => {
      expect(rows.get('orchard')?.get('pickPears')).toEqual(['OrchardManager.getPears']);
    });

    it('attributes a call on a namespace imported from the module, under an alias too', () => {
      expect(rowsOf("import { orchard } from 'veloqrs';\norchard.pickPears();")).toEqual([
        'OrchardManager.getPears',
      ]);
      expect(rowsOf("import { orchard as trees } from 'veloqrs';\ntrees.pickPears();")).toEqual([
        'OrchardManager.getPears',
      ]);
    });

    it('leaves a local of the same name and a type-only import alone', () => {
      expect(rowsOf('const orchard = { pickPears() {} };\norchard.pickPears();')).toEqual([]);
      expect(rowsOf("import type { orchard } from 'veloqrs';\norchard.pickPears();")).toEqual([]);
    });
  });
});

describe('ffi usage report', () => {
  // Scenario: `npm run ffi:unused` is how an unreachable FFI export is meant to
  // be found. It printed "0 functions are exported from Rust but not used",
  // which reads as a clean bill of health and was really a parse that matched
  // nothing: the manifest is Prettier-formatted to single quotes and the regex
  // looked for double.
  //
  // Expected behaviour: the report reads every export the manifest declares, and
  // counts a caller only where a caller would actually be, so a zero is a
  // finding rather than the default.
  //
  // The counting was wrong twice more. It matched a bare identifier, so `current`
  // scored 1,198 callers off `ref.current` and `new` scored 603 off the keyword,
  // and it keyed rows by camel name, which twenty-two exports share, `new` by
  // twelve. A count that cannot name which export it belongs to answers nothing.

  const { FFI_EXPORTS } = ffiManifest();

  /** The calls, without the offsets, so an expectation reads as the source does. */
  function calls(text: string): { receiver: string; method: string }[] {
    return callsIn(text).map(({ receiver, method }) => ({ receiver, method }));
  }

  function call(receiver: string, method: string): Call {
    return { receiver, method, index: 0 };
  }

  describe('the FFI usage report', () => {
    it('reads every export the manifest declares', () => {
      expect(exportedNames()).toHaveLength(FFI_EXPORTS.length);
      expect(exportedNames().length).toBeGreaterThan(200);
    });

    it('reads the names themselves, not a subset that happened to match', () => {
      expect(exportedNames()).toEqual(FFI_EXPORTS.map((e) => e.camelName));
    });

    describe('what counts as a caller', () => {
      it.each([
        'src/features/routes/hooks/useSectionRescan.ts',
        'src/app/(tabs)/index.tsx',
        'src/shared/native/engine.ts',
      ])('counts %s', (file) => {
        expect(isCallerFile(file)).toBe(true);
      });

      it.each([
        // The delegate layer forwards every export by name, so counting it
        // scores a delegated-and-never-called export as used. That is the
        // second reason this report under-reported.
        'modules/veloqrs/src/delegates/routes.ts',
        'modules/veloqrs/src/generated/veloqrs.ts',
        'src/shared/native/sportTaxonomy.generated.ts',
        'src/__tests__/hooks/useSectionRescan.test.ts',
      ])('does not count %s', (file) => {
        expect(isCallerFile(file)).toBe(false);
      });

      it('tells the delegate layer apart from the rest', () => {
        expect(isDelegateFile('modules/veloqrs/src/delegates/routes.ts')).toBe(true);
        expect(isDelegateFile('modules/veloqrs/src/generated/veloqrs.ts')).toBe(false);
        expect(isDelegateFile('src/features/routes/hooks/useSectionRescan.ts')).toBe(false);
      });
    });

    describe('how far an export reaches', () => {
      it('is called when the app names it', () => {
        expect(reachOf(3, 1)).toBe('called');
      });

      it('is delegated when only the forwarding layer names it', () => {
        // Not the same as used: the delegate renames as it forwards, so this is
        // an export whose screen, if it has one, calls it by another name.
        expect(reachOf(0, 2)).toBe('delegated');
      });

      it('is unreachable when nothing names it at all', () => {
        expect(reachOf(0, 0)).toBe('unreachable');
      });
    });

    it('allowlists only exports that still exist, so the list cannot rot', () => {
      const declared = new Set(exportedKeys().map((k) => k.key));
      for (const key of Object.keys(OWNED_ELSEWHERE)) {
        expect(declared.has(key)).toBe(true);
      }
    });

    it('names a reason for every allowlisted export', () => {
      expect(Object.keys(OWNED_ELSEWHERE).length).toBeGreaterThan(0);
      for (const reason of Object.values(OWNED_ELSEWHERE)) {
        expect(reason).toMatch(/\S/);
      }
    });

    describe('what counts as a call', () => {
      it('ignores a bare identifier that is not a call', () => {
        expect(calls('const node = ref.current;')).toEqual([]);
        expect(calls('const { sections } = props;')).toEqual([]);
      });

      it('reads the receiver and the method of a real call', () => {
        expect(calls('const rows = routeManager.getAll();')).toEqual([
          { receiver: 'routeManager', method: 'getAll' },
        ]);
      });

      it('reads every call on one line, chained ones included', () => {
        // `getAll.concat` is what a chain looks like read left to right, and
        // `concat` is not an export, so it resolves to nothing.
        expect(calls('a.getAll().concat(b.getById(id))')).toEqual([
          { receiver: 'a', method: 'getAll' },
          { receiver: 'getAll', method: 'concat' },
          { receiver: 'b', method: 'getById' },
        ]);
      });

      it('allows the whitespace a formatter leaves', () => {
        expect(calls('engine.getProgress ()')).toEqual([
          { receiver: 'engine', method: 'getProgress' },
        ]);
      });

      it('does not read an optional chain as nothing', () => {
        expect(calls('engine?.getProgress()')).toEqual([
          { receiver: 'engine', method: 'getProgress' },
        ]);
      });
    });

    describe('which export a call belongs to', () => {
      const keys = exportedKeys();

      it('keys a method by the object that owns it', () => {
        expect(keyOf({ object: 'RouteManager', camelName: 'getAll' })).toBe('RouteManager.getAll');
        expect(keyOf({ camelName: 'getFetchRunProgress' })).toBe('getFetchRunProgress');
      });

      it('gives every manifest entry its own row', () => {
        expect(new Set(keys.map((k) => k.key)).size).toBe(keys.length);
      });

      it('keeps two objects sharing a method name apart', () => {
        const shared = keys.filter((k) => k.camelName === 'getDetailData');
        expect(shared.length).toBeGreaterThan(1);
        expect(new Set(shared.map((k) => k.key)).size).toBe(shared.length);
      });

      it('attributes an unshared name without needing the receiver', () => {
        expect(resolveCall(call('anything', 'getFetchRunProgress'), keys)).toEqual([
          'getFetchRunProgress',
        ]);
      });

      it('uses the receiver to pick between exports sharing a name', () => {
        const resolved = resolveCall(call('routeManager', 'getDetailData'), keys);
        expect(resolved).toEqual(['RouteManager.getDetailData']);
      });

      it('follows the engine accessor the delegates reach an object through', () => {
        // `host.engine.routes().getAll()`: the receiver is the accessor, and the
        // generated bindings declare what it returns.
        expect(resolveCall(call('routes', 'getDetailData'), keys)).toEqual([
          'RouteManager.getDetailData',
        ]);
        expect(resolveCall(call('sections', 'getDetailData'), keys)).toEqual([
          'SectionManager.getDetailData',
        ]);
      });

      it('reports a shared name it cannot place against every candidate', () => {
        const resolved = resolveCall(call('client', 'getDetailData'), keys);
        expect(resolved.length).toBeGreaterThan(1);
        expect(resolved.every((k) => k.endsWith('.getDetailData'))).toBe(true);
      });

      it('resolves nothing for a method no export declares', () => {
        expect(resolveCall(call('x', 'notAnExport'), keys)).toEqual([]);
      });

      it('counts a placed call and refuses to count one it could not place', () => {
        expect(callIsAttributed(call('routes', 'getDetailData'), keys)).toBe(true);
        // `StyleSheet.create` was 338 of the 341 calls the report gave
        // `VeloqEngine.create`, and gave `SectionManager.create` as well.
        expect(callIsAttributed(call('StyleSheet', 'create'), keys)).toBe(false);
      });

      it('needs a receiver for a method however few exports share the name', () => {
        // `setObserver` is one export's name and still needs placing: letting an
        // unshared name through on its own put `Set.delete`, `String.trim` and
        // `Set.clear` back on the report as 32, 23 and 22 calls to three managers.
        expect(callIsAttributed(call('anything', 'setObserver'), keys)).toBe(false);
        expect(
          callIsAttributed(call('engine', 'setObserver'), keys, { engine: 'VeloqEngine' })
        ).toBe(true);
      });

      it('needs no receiver for a standalone export, which has no object', () => {
        expect(callIsAttributed(call('', 'getFetchRunProgress'), keys)).toBe(true);
      });
    });

    describe('the shapes the real tree calls through', () => {
      const keys = exportedKeys();

      it('reads a chain a formatter wrapped across lines', () => {
        // `routes.ts` and `maps.ts` both call `.getScreenData(` on a line of its
        // own. Reading line by line found no receiver and dropped the call, so
        // two live exports read as named by nothing.
        const source =
          'return host.engine.routes()\n        .getScreenData(\n          groupId\n        );';
        expect(calls(source)).toEqual([
          { receiver: 'engine', method: 'routes' },
          { receiver: 'routes', method: 'getScreenData' },
        ]);
      });

      it('follows a handle the file declares the type of', () => {
        // `SectionPreview` has no engine accessor: the delegate keeps its own.
        const source =
          'function previewObj(): SectionPreviewLike { return o; }\npreviewObj().centres(5);';
        const local = typeBindings(source);
        expect(local.previewObj).toBe('SectionPreview');
        expect(resolveCall(call('previewObj', 'centres'), keys, local)).toEqual([
          'SectionPreview.centres',
        ]);
      });

      it('follows a local bound to an accessor call, and the calls made on it', () => {
        // The basemap store is held as `const store = basemapStoreOrNull()` and
        // its methods are called on `store`, so the local has to take the
        // accessor's object or those calls are placed nowhere.
        const accessor =
          'export function basemapStore(): BasemapManagerLike | null { return null; }';
        const source = 'const store = basemapStore();\nawait store.setBudget(1);';
        const declared = typeBindings(accessor);
        expect(declared.basemapStore).toBe('BasemapManager');
        const local = { ...declared, ...assignedBindings(source, declared) };
        expect(local.store).toBe('BasemapManager');
        expect(resolveCall(call('store', 'setBudget'), keys, local)).toEqual([
          'BasemapManager.setBudget',
        ]);
      });

      it('binds nothing to a local whose call the accessors do not declare', () => {
        const source = 'const store = makeThing();\nstore.setBudget(1);';
        expect(assignedBindings(source, { basemapStore: 'BasemapManager' })).toEqual({});
      });

      it('reads a constructor, which UniFFI names `new` and the bindings spell `new Thing()`', () => {
        expect(calls('const p = new SectionPreview();')).toEqual([
          { receiver: 'SectionPreview', method: 'new' },
        ]);
      });

      it('counts a standalone export called bare, which has no receiver to require', () => {
        const standalone = new Set(keys.filter((k) => !k.object).map((k) => k.camelName));
        expect(standalone.has('takeFetchAndStoreResult')).toBe(true);
        const found = standaloneCallsIn('const r = takeFetchAndStoreResult();', standalone);
        expect(found.map((c) => c.method)).toEqual(['takeFetchAndStoreResult']);
      });

      it('does not read a standalone name off a receiver as a bare call', () => {
        const standalone = new Set(['setNetworkOnline']);
        expect(standaloneCallsIn('engine.setNetworkOnline(true);', standalone)).toEqual([]);
      });
    });

    describe('the names the bindings change on the way out', () => {
      const keys = exportedKeys();
      const declared = new Set(keys.map((k) => k.camelName));

      it('reads a keyword the bindings escaped with a trailing underscore', () => {
        // `sections().delete_()` is the export the manifest names `delete`.
        expect(exportNameOf('delete_', declared)).toBe('delete');
        expect(resolveCall(call('sections', 'delete_'), keys)).toEqual(['SectionManager.delete']);
      });

      it('leaves a name the manifest declares alone', () => {
        expect(exportNameOf('getAll', declared)).toBe('getAll');
      });

      it('leaves a name nothing declares alone, underscore or not', () => {
        expect(exportNameOf('somethingElse_', declared)).toBe('somethingElse_');
      });

      it('follows an alias to the handle it stands for', () => {
        // `type EngineHandle = VeloqEngineLike` in host.ts, then
        // `readonly engine: EngineHandle` is how every delegate holds it.
        const source =
          'type EngineHandle = VeloqEngineLike;\ninterface H { readonly engine: EngineHandle }';
        expect(typeBindings(source).engine).toBe('VeloqEngine');
      });
    });

    it('accounts for every export with no placed call', () => {
      // The gate only means something if its list is empty for a reason. Each of
      // these carries the reason it has no caller here.
      for (const [key, reason] of Object.entries(OWNED_ELSEWHERE)) {
        expect(reason).toMatch(/\S/);
        expect(key).toMatch(/^[A-Za-z]/);
      }
    });
  });

  describe('the owned-elsewhere staleness check', () => {
    const reach = new Map<string, Reach>([
      ['Kiln.fire', 'unreachable'],
      ['Kiln.glaze', 'called'],
      ['Kiln.cool', 'delegated'],
    ]);

    it('passes when every listed export is still unreachable', () => {
      expect(ownedElsewhereProblems(reach, { 'Kiln.fire': 'why' })).toEqual([]);
    });

    it('names a listed export a caller or a delegate now reaches', () => {
      expect(
        ownedElsewhereProblems(reach, {
          'Kiln.fire': 'why',
          'Kiln.glaze': 'why',
          'Kiln.cool': 'why',
        })
      ).toEqual(['Kiln.glaze', 'Kiln.cool']);
    });

    it('names a listed export the Rust source no longer declares', () => {
      expect(ownedElsewhereProblems(reach, { 'Kiln.vent': 'why' })).toEqual(['Kiln.vent']);
    });

    it('holds the real list to the same rule', () => {
      const live = new Map(exportedKeys().map((k) => [k.key, 'unreachable' as Reach]));
      expect(ownedElsewhereProblems(live, OWNED_ELSEWHERE)).toEqual([]);
    });
  });

  // Scenario: the gate runs in a build's own tree before its change is committed.
  // The exports are read off the disk, so callers read off the index name every
  // export the change adds as unreachable.
  //
  // Expected behaviour: that tree's callers come off the disk with its exports. Every
  // other check reads the index, and a build whose export has no caller still fails.
  describe('the tree the check reads its callers from', () => {
    const CHECKOUT = resolve(__dirname, '../../..');
    const DELEGATE = 'modules/veloqrs/src/delegates/basemap.ts';
    let root: string;

    beforeAll(() => {
      root = mkdtempSync(join(tmpdir(), 'ffi-reach-'));
      const write = (file: string, text: string) => {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), text);
      };
      write('src/app.ts', 'export {};\n');
      write('modules/veloqrs/src/EngineClient.ts', 'export class EngineClient {}\n');
      write('modules/veloqrs/rust/veloqrs/src/lib.rs', '');
      write('scripts/engine-orphan-allowlist.json', '{"testOnly":{},"noCallers":{}}');
      initFixtureRepo(root);
      write(
        DELEGATE,
        'declare function basemapStore(): BasemapManagerLike;\nbasemapStore().setBudget(1);\n'
      );
    });

    afterAll(() => rmSync(root, { recursive: true, force: true }));

    function refused(jobGate: string): string {
      const run = spawnSync(
        join(CHECKOUT, 'node_modules/.bin/tsx'),
        [join(CHECKOUT, 'scripts/ffi-usage-report.ts'), '--check', '--root', root],
        { cwd: CHECKOUT, encoding: 'utf8', env: { ...gitFreeEnv(), VELOQ_JOB_GATE: jobGate } }
      );
      expect(run.status).toBe(1);
      return run.stdout + run.stderr;
    }

    it('reads an uncommitted caller in a build tree, and still names an export with none', () => {
      const text = refused('1');
      expect(text).not.toContain('- BasemapManager.setBudget\n');
      expect(text).toContain('- SettingsManager.accountScreenData\n');
    });

    it("reads the index everywhere else, where an uncommitted file is another session's", () => {
      expect(refused('')).toContain('- BasemapManager.setBudget\n');
    });
  });
});
