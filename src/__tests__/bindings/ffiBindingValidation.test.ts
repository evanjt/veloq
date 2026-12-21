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

const { FFI_EXPORTS, RUST_TO_TS_NAME, UNIFFI_OBJECTS } = ffiManifest();

const VELOQRS_SRC_DIR = path.resolve(__dirname, '../../../modules/veloqrs/src');

const METHOD_EXPORTS = FFI_EXPORTS.filter((e) => e.object);

describe('FFI Binding Validation', () => {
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
  });
});
