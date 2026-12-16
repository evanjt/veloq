/**
 * FFI Binding Validation Tests
 *
 * Static analysis tests that validate TypeScript bindings match Rust FFI exports.
 * These tests don't require building the native module - they parse source files directly.
 *
 * Run: npm test -- --testPathPatterns=ffiBindingValidation
 *
 * The manifest is computed from the Rust source when the suite loads.
 */

import * as fs from 'fs';
import * as path from 'path';
import { ffiManifest } from '../../../scripts/lib/ffiExports';

const { FFI_EXPORTS, EXPECTED_TS_FUNCTIONS, RUST_TO_TS_NAME, UNIFFI_OBJECTS } = ffiManifest();

const VELOQRS_SRC_DIR = path.resolve(__dirname, '../../../modules/veloqrs/src');
const VELOQRS_INDEX_PATH = path.join(VELOQRS_SRC_DIR, 'index.ts');
const RUST_OBJECTS_DIR = path.resolve(
  __dirname,
  '../../../modules/veloqrs/rust/veloqrs/src/objects'
);

/**
 * Extract all imports from the generated veloqrs module across all wrapper files.
 * Looks for: import { fn1, fn2, ... } from './generated/veloqrs'
 */
function extractGeneratedImports(): Set<string> {
  const files = ['index.ts', 'EngineClient.ts'];
  const imports = new Set<string>();

  for (const file of files) {
    const filePath = path.join(VELOQRS_SRC_DIR, file);
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, 'utf-8');
    extractImportsFromContent(content, imports);
  }

  return imports;
}

function extractImportsFromContent(content: string, imports: Set<string>): void {
  const importRegex = /import\s*\{([^}]+)\}\s*from\s*['"]\.\/generated\/veloqrs['"]/gs;

  let match;
  while ((match = importRegex.exec(content)) !== null) {
    let importBlock = match[1];
    importBlock = importBlock.replace(/\/\/[^\n]*/g, '');
    importBlock = importBlock.replace(/\/\*[\s\S]*?\*\//g, '');

    const importItems = importBlock.split(',').map((item) => item.trim());

    for (const item of importItems) {
      if (!item) continue;
      if (item.startsWith('type ')) continue;

      const parts = item.split(/\s+as\s+/);
      const originalName = parts[0].trim();
      if (!originalName || !/^[a-zA-Z]/.test(originalName)) continue;

      imports.add(originalName);
    }
  }
}

function hasWildcardReexport(): boolean {
  const content = fs.readFileSync(VELOQRS_INDEX_PATH, 'utf-8');
  return /export \* from ['"]\.\/generated\/veloqrs['"]/.test(content);
}

// Object name -> source file mapping (not a simple PascalCase→snake_case
// because of historical naming, e.g. HeatmapManager lives in `tiles.rs`).
const OBJECT_SOURCE_FILES: Record<string, string> = {
  VeloqEngine: 'engine.rs',
  SectionManager: 'sections.rs',
  ActivityManager: 'activities.rs',
  RouteManager: 'routes.rs',
  RouteFollower: 'routes.rs',
  MapManager: 'maps.rs',
  FitnessManager: 'fitness.rs',
  SettingsManager: 'settings.rs',
  DetectionManager: 'detection.rs',
  StrengthManager: 'strength.rs',
  HeatmapManager: 'tiles.rs',
  CacheSizeRun: 'tiles.rs',
  BasemapManager: 'basemap.rs',
  SyncManager: '../net/sync/manager.rs',
  RecordingManager: 'recordings.rs',
  RecordingWindow: 'recordings.rs',
  RemoteManager: 'remote.rs',
  RouteGroupingPreview: 'preview.rs',
  SectionPreview: 'preview.rs',
};

const STANDALONE_EXPORTS = FFI_EXPORTS.filter((e) => !e.object);
const METHOD_EXPORTS = FFI_EXPORTS.filter((e) => e.object);

describe('FFI Binding Validation', () => {
  describe('Standalone flat exports', () => {
    vaultIt('should include the known standalone FFI functions', () => {
      const names = new Set(STANDALONE_EXPORTS.map((e) => e.name));
      expect(names.has('get_download_progress')).toBe(false);
      // Read by the Rust tests that probe a backup file and by nothing in
      // TypeScript, so it is a plain function and not an export.
      expect(names.has('validate_backup_database')).toBe(false);
      // Conversion opens a picked database copy before the live engine exists.
      expect(names.has('convert_legacy_database_to_record_backup')).toBe(true);
      expect(names.has('start_gps_pass')).toBe(true);
      expect(names.has('take_fetch_and_store_result')).toBe(true);
      // A fetch that could not be called off stranded the progress flag and
      // spun the reader at 10 Hz for the rest of the session.
      expect(names.has('cancel_fetch_and_store')).toBe(true);
      // Standalone with the rest of the fetch lifecycle it belongs to: it
      // flips a process-wide flag in `http` and never touches the engine, so
      // an engine method would be the wrong home and would queue behind the
      // lock the cancel exists to stop taking.
      expect(names.has('cancel_fetch_and_store')).toBe(true);
      // The push handlers reach the Rust function through JNI and C symbols; a
      // UniFFI export would put a blocking network fetch one import away from
      // the JS thread.
      expect(names.has('fetch_and_index_activity')).toBe(false);
      // A caller queued behind a 500-activity sync used to poll the global
      // flag and watch someone else's numbers long after its own had landed.
      expect(names.has('get_fetch_run_progress')).toBe(true);
      // The merge scan builds one index per query line; a single-shot call
      // across the boundary had no caller.
      expect(names.has('compute_polyline_overlap')).toBe(false);
      // Deleted with the synthetic detection illustration, its only caller.
      // Named here so a re-add has to answer for itself rather than ride in
      // on a bumped count.
      expect(names.has('detect_sections_standalone')).toBe(false);
      expect(names.has('pause_elevation_backfill')).toBe(true);
      // A pause with no inverse held detection for the rest of the process,
      // with a force-quit as the only exit. This is that inverse.
      expect(names.has('resume_elevation_backfill')).toBe(true);
      // The routes status read carries the count, so a second read of it is a
      // second poller of one fact.
      expect(names.has('get_elevation_backfill_remaining')).toBe(false);
      // Tens of megabytes on the athlete's own connection, so unlike the
      // elevation pass nothing starts this at launch and the stop is the
      // control that matters.
      expect(names.has('stop_stream_backfill')).toBe(true);
      expect(names.has('is_cutover_held')).toBe(true);
      // A cut that could not be stopped left a force-quit as the only lever,
      // and the in-flight token undid that on the next launch. The one
      // run-scoped cancel is the lever, shared with the exports.
      expect(names.has('cancel_run')).toBe(true);
      expect(names.has('cancel_detector_cutover')).toBe(false);
      expect(names.has('get_cutover_diff')).toBe(true);
      expect(names.has('take_quarantine_report')).toBe(true);
      expect(names.has('set_network_online')).toBe(true);
      expect(names.has('set_engine_log_level')).toBe(true);
      // The routes status read carries these figures. A second read of any of
      // them is a second poller of one fact.
      expect(names.has('is_elevation_backfill_paused')).toBe(false);
      expect(names.has('get_elevation_backfill_progress')).toBe(false);
      expect(names.has('get_stream_backfill_progress')).toBe(false);
      expect(names.has('get_stream_backfill_remaining')).toBe(false);
      expect(names.has('get_cutover_progress')).toBe(false);
      expect(names.has('get_network_push')).toBe(false);
      // A whole-catalogue rollback is not offered: the detector keeps moving,
      // so restoring is per section.
      expect(names.has('restore_from_cutover_archive')).toBe(false);
      // A cut is a cold detect, so it must never be callable inline.
      expect(names.has('run_detector_cutover')).toBe(false);
    });

    vaultIt('should have exports sourced from ffi.rs and objects/quarantine.rs', () => {
      const files = new Set(STANDALONE_EXPORTS.map((e) => e.file));
      expect(files.has('ffi.rs')).toBe(true);
      expect(files.has('objects/quarantine.rs')).toBe(true);
    });

    vaultIt('should have correct snake_case to camelCase conversion', () => {
      expect(RUST_TO_TS_NAME['get_fetch_run_progress']).toBe('getFetchRunProgress');
      expect(RUST_TO_TS_NAME['get_cutover_diff']).toBe('getCutoverDiff');
    });
  });

  describe('Methods with no TypeScript caller', () => {
    vaultIt('are not exported, so a re-add has to answer for itself', () => {
      const methods = new Set(METHOD_EXPORTS.map((e) => `${e.object}.${e.name}`));
      const removed = [
        'SectionManager.get_retired',
        'BasemapManager.put_tile',
        'BasemapManager.get_tile',
        'BasemapManager.clear_source_tiles',
        'StrengthManager.bulk_insert_exercise_sets',
        'StrengthManager.get_strength_session_fit',
        'SettingsManager.stream_retention_days',
        'SettingsManager.stream_store_bytes',
      ];
      expect(removed.filter((key) => methods.has(key))).toEqual([]);
    });
  });

  describe('UniFFI Objects', () => {
    vaultIt('should discover all domain objects from Rust source', () => {
      // Detected by scanning `#[uniffi::export] impl Foo` blocks. The exact
      // count is whatever the generator found - assert a sensible lower bound
      // and that every discovered object has a file mapping in this test.
      expect(UNIFFI_OBJECTS.length).toBeGreaterThanOrEqual(8);
    });

    vaultIt('should have Rust source files for each object', () => {
      const missing: string[] = [];
      for (const obj of UNIFFI_OBJECTS) {
        const fileName = OBJECT_SOURCE_FILES[obj];
        if (!fileName) {
          missing.push(`${obj} -> no mapping (add to OBJECT_SOURCE_FILES)`);
          continue;
        }
        const filePath = path.join(RUST_OBJECTS_DIR, fileName);
        if (!fs.existsSync(filePath)) {
          missing.push(`${obj} -> ${fileName}`);
        }
      }
      expect(missing).toEqual([]);
    });

    vaultIt('should have #[uniffi::export] impl blocks in each object file', () => {
      const missingExport: string[] = [];
      for (const obj of UNIFFI_OBJECTS) {
        const fileName = OBJECT_SOURCE_FILES[obj];
        if (!fileName) continue;
        const filePath = path.join(RUST_OBJECTS_DIR, fileName);
        if (!fs.existsSync(filePath)) continue;
        const content = fs.readFileSync(filePath, 'utf-8');
        if (!content.includes('#[uniffi::export]')) {
          missingExport.push(obj);
        }
      }
      expect(missingExport).toEqual([]);
    });

    vaultIt('every impl-method export should reference a known UniFFI Object', () => {
      const knownObjects = new Set(UNIFFI_OBJECTS);
      const orphans = METHOD_EXPORTS.filter((e) => !knownObjects.has(e.object ?? ''));
      expect(orphans.map((e) => `${e.object}::${e.name}`)).toEqual([]);
    });
  });

  describe('TypeScript index.ts structure', () => {
    vaultIt('should have wildcard re-export from generated module', () => {
      expect(hasWildcardReexport()).toBe(true);
    });

    vaultIt('should import standalone functions in index.ts', () => {
      const imports = extractGeneratedImports();
      expect(imports.size).toBeGreaterThan(0);
    });
  });

  describe('FFI function coverage', () => {
    let tsImports: Set<string>;

    beforeAll(() => {
      tsImports = extractGeneratedImports();
    });

    vaultIt('should import the generated values used in index.ts', () => {
      const standaloneFunctions = ['BasemapManager'];

      const missing: string[] = [];
      for (const fn of standaloneFunctions) {
        if (!tsImports.has(fn)) {
          missing.push(fn);
        }
      }

      expect(missing).toEqual([]);
    });
  });

  describe('Binding alignment validation', () => {
    vaultIt('should not have function imports that do not exist in Rust exports', () => {
      const tsImports = extractGeneratedImports();
      const orphanImports: string[] = [];

      for (const importName of tsImports) {
        // Skip types (PascalCase starting with capital)
        if (/^[A-Z]/.test(importName)) continue;

        if (!EXPECTED_TS_FUNCTIONS.has(importName)) {
          orphanImports.push(importName);
        }
      }

      if (orphanImports.length > 0) {
        console.error('\nOrphan function imports (not in Rust exports):');
        orphanImports.forEach((name) => console.error(`  - ${name}`));
      }

      expect(orphanImports).toEqual([]);
    });
  });

  // The manifest is extracted from Rust source and the bindings are generated
  // from a compiled library, so the two can disagree and nothing noticed. An
  // export whose signature the generator refuses leaves the manifest naming a
  // function the bindings do not have: it is callable from no TypeScript, the
  // app still starts because a uniffi checksum is per item, and the suite passed.
  describe('Generated bindings cover the manifest', () => {
    const GENERATED_PATH = path.join(VELOQRS_SRC_DIR, 'generated', 'veloqrs.ts');

    /** Every function the generated module exports, by name. */
    function generatedFunctions(): Set<string> {
      const source = fs.readFileSync(GENERATED_PATH, 'utf-8');
      const names = new Set<string>();
      for (const m of source.matchAll(/^export (?:async )?function (\w+)/gm)) {
        names.add(m[1]);
      }
      return names;
    }

    // Only standalone exports. A method lives on a generated class and is not a
    // module-level function, so the manifest's own `object` field is what
    // separates the two rather than a guess from the name.
    const standalone = FFI_EXPORTS.filter((exp) => !exp.object);

    it('generates a function for every standalone export in the manifest', () => {
      const generated = generatedFunctions();
      const missing = standalone
        .filter((exp) => !generated.has(exp.camelName))
        .map((exp) => `${exp.camelName} (${exp.file}:${exp.line})`);

      if (missing.length > 0) {
        console.error(
          'In the manifest and absent from the generated bindings. Run `npm run ffi:generate`; ' +
            'if it fails, the export signature is what it refuses:'
        );
        missing.forEach((name) => console.error(`  - ${name}`));
      }

      expect(missing).toEqual([]);
    });

    vaultIt('generates no standalone function the manifest does not name', () => {
      const named = new Set(standalone.map((exp) => exp.camelName));
      // The generated module also exports its own helpers and converters, which
      // are not FFI functions. Only names the manifest has ever used are
      // compared, so a deleted export is caught and a helper is not reported.
      const rustNames = new Set(Object.values(RUST_TO_TS_NAME));
      const orphans = [...generatedFunctions()].filter(
        (name) => rustNames.has(name) && !named.has(name)
      );

      expect(orphans).toEqual([]);
    });
  });

  // A method lives on a generated class, so the class body is what is read.
  describe('Generated bindings cover the manifest methods', () => {
    const GENERATED_PATH = path.join(VELOQRS_SRC_DIR, 'generated', 'veloqrs.ts');
    const generatedSource = fs.readFileSync(GENERATED_PATH, 'utf-8');

    /** The method names declared inside `export class <object>`, or null if absent. */
    function classMethods(source: string, object: string): Set<string> | null {
      const start = source.search(new RegExp(`^export class ${object}\\b`, 'm'));
      if (start < 0) return null;
      const rest = source.slice(start);
      const end = rest.slice(1).search(/^\}/m);
      const body = end < 0 ? rest : rest.slice(0, end + 2);
      const names = new Set<string>();
      for (const m of body.matchAll(/^ {2}(?:static )?(?:async )?(\w+)\s*\(/gm)) {
        names.add(m[1]);
      }
      return names;
    }

    /** Both directions of drift between the manifest's methods and the generated classes. */
    function methodDrift(source: string) {
      const missing: string[] = [];
      const orphans: string[] = [];
      const rustNames = new Set(Object.values(RUST_TO_TS_NAME));
      for (const object of UNIFFI_OBJECTS) {
        const methods = classMethods(source, object);
        const named = new Set(
          METHOD_EXPORTS.filter((e) => e.object === object).map((e) => e.camelName)
        );
        if (methods === null) {
          missing.push(`${object} (no generated class)`);
          continue;
        }
        for (const name of named) {
          // `new` is a constructor, and a reserved word gets a trailing underscore.
          if (name === 'new') continue;
          if (!methods.has(name) && !methods.has(`${name}_`)) missing.push(`${object}.${name}`);
        }
        for (const name of methods) {
          if (rustNames.has(name) && !named.has(name)) orphans.push(`${object}.${name}`);
        }
      }
      return { missing, orphans };
    }

    it('generates a class method for every manifest method', () => {
      expect(methodDrift(generatedSource).missing).toEqual([]);
    });

    vaultIt('generates no class method the manifest has dropped', () => {
      expect(methodDrift(generatedSource).orphans).toEqual([]);
    });

    vaultIt('reports a manifest method deleted from the generated class', () => {
      const target = METHOD_EXPORTS.find(
        (e) => e.object === 'SettingsManager' && e.camelName === 'deleteSetting'
      );
      expect(target).toBeDefined();
      const name = target!.camelName;
      const stripped = generatedSource
        .split('\n')
        .filter((line) => !new RegExp(`^ {2}(?:async )?${name}\\s*\\(`).test(line))
        .join('\n');
      expect(stripped).not.toEqual(generatedSource);
      expect(methodDrift(stripped).missing).toContain(`SettingsManager.${name}`);
    });
  });

  describe('Signature manifest', () => {
    vaultIt('records arity and return type for every export', () => {
      for (const exp of FFI_EXPORTS) {
        expect(typeof exp.paramCount).toBe('number');
        expect(exp.paramCount).toBeGreaterThanOrEqual(0);
        expect(typeof exp.returnType).toBe('string');
        expect(exp.returnType.length).toBeGreaterThan(0);
      }
    });
  });
});
