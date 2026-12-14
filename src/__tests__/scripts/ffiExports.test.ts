import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  GENERATED_BINDINGS,
  RUST_SRC_DIR,
  bindingDocs,
  docDrift,
  extractFfiExports,
  ffiManifest,
} from '../../../scripts/lib/ffiExports';

const RUST_FILE = path.join(RUST_SRC_DIR, 'ffi.rs');

const ANCHOR = '/// Ask the stream backfill to stop. It ends at its next batch boundary, so the';

const bindings = (): string => fs.readFileSync(GENERATED_BINDINGS, 'utf8');

/**
 * Scenario: `uniffi` hashes each export's whole metadata buffer, and that
 * buffer carries the docstring. So a doc comment is part of the ABI: editing
 * one moves the checksum the generated bindings assert at startup, and a build
 * from unregenerated bindings refuses to start with an `ApiChecksumMismatch`.
 *
 * Expected behaviour: every export's Rust docstring equals the one the
 * generated bindings carry, so a comment edited without `npm run ffi:generate`
 * fails here.
 *
 * The failing case edits a copy of the Rust tree, never the checked-in one: a
 * Jest worker killed mid-test would otherwise leak the edit into `ffi.rs`.
 */

describe('the FFI docstring matches the generated bindings', () => {
  vaultIt('records a docstring for an exported function that has one', () => {
    const documented = ffiManifest().FFI_EXPORTS.filter((e) => e.docs.length > 0);

    expect(documented.length).toBeGreaterThan(0);
  });

  it('finds every export in the generated bindings', () => {
    const exports = extractFfiExports();

    expect(bindingDocs(exports, bindings()).size).toBe(exports.length);
  });

  it('keeps a doc block above a plain comment and an attribute', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ffi-src-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'lib.rs'),
        [
          '#[uniffi::export]',
          'impl Widget {',
          '    /// Counts the ticks',
          '    /// since the last reset.',
          '    // Takes each field as its own argument.',
          '    #[allow(clippy::too_many_arguments)]',
          '    fn tick_count(&self) -> u32 {',
          '        0',
          '    }',
          '}',
          '',
        ].join('\n')
      );

      expect(extractFfiExports(dir).map((e) => e.docs)).toEqual([
        'Counts the ticks since the last reset.',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('finds an export whose visibility is restricted to its module tree', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ffi-src-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'lib.rs'),
        [
          '#[uniffi::export]',
          'impl Widget {',
          '    #[uniffi::constructor]',
          '    pub(super) fn new() -> Arc<Self> {',
          '        Arc::new(Self {})',
          '    }',
          '    pub(crate) async fn tick_count(&self) -> u32 {',
          '        0',
          '    }',
          '    pub(in crate::objects) fn reset(&self) {}',
          '}',
          '',
          '#[uniffi::export]',
          'pub(crate) fn widget_version() -> u32 {',
          '    1',
          '}',
          '',
        ].join('\n')
      );

      expect(extractFfiExports(dir).map((e) => `${e.object ?? ''}.${e.name}`)).toEqual([
        'Widget.new',
        'Widget.tick_count',
        'Widget.reset',
        '.widget_version',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the same docstrings the Rust source carries', () => {
    const drift = docDrift(extractFfiExports(), bindings());
    if (drift.length > 0) {
      console.error('Doc comments differ from the bindings. Run `npm run ffi:generate`:');
      drift.forEach((key) => console.error(`  ${key}`));
    }

    expect(drift).toEqual([]);
  });

  vaultIt('fails when a doc comment changes and the bindings have not been regenerated', () => {
    expect(fs.readFileSync(RUST_FILE, 'utf8')).toContain(ANCHOR);

    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ffi-src-'));
    try {
      fs.cpSync(RUST_SRC_DIR, copy, { recursive: true });
      const copied = path.join(copy, 'ffi.rs');
      fs.writeFileSync(
        copied,
        fs
          .readFileSync(copied, 'utf8')
          .replace(ANCHOR, `${ANCHOR}\n/// A line the checksum will notice.`)
      );

      expect(docDrift(extractFfiExports(copy), bindings())).toEqual([
        '<standalone>::stop_stream_backfill',
      ]);
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });

  vaultIt('fails when a doc comment is added to an export that had none', () => {
    const bare = extractFfiExports().find((e) => e.object === 'RouteManager' && !e.docs);
    expect(bare).toBeDefined();

    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ffi-src-'));
    try {
      fs.cpSync(RUST_SRC_DIR, copy, { recursive: true });
      const copied = path.join(copy, bare!.file);
      const lines = fs.readFileSync(copied, 'utf8').split('\n');
      lines.splice(bare!.line - 1, 0, '    /// A comment the bindings never saw.');
      fs.writeFileSync(copied, lines.join('\n'));

      expect(docDrift(extractFfiExports(copy), bindings())).toEqual([
        `RouteManager::${bare!.name}`,
      ]);
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });

  vaultIt('fails when a doc block detached from its export by a blank line changes', () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ffi-src-'));
    try {
      fs.cpSync(RUST_SRC_DIR, copy, { recursive: true });
      const copied = path.join(copy, 'ffi.rs');
      fs.writeFileSync(
        copied,
        fs
          .readFileSync(copied, 'utf8')
          .replace(ANCHOR, `/// A detached block the checksum will notice.\n\n${ANCHOR}`)
      );

      expect(docDrift(extractFfiExports(copy), bindings())).toEqual([
        '<standalone>::stop_stream_backfill',
      ]);
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });

  vaultIt('leaves the checked-in tree exactly as it found it', () => {
    expect(fs.readFileSync(RUST_FILE, 'utf8')).not.toContain('the checksum will notice');
  });
});

vaultDescribe('ffiManifestPosition', () => {
  /**
   * Scenario: the manifest records a `file:line` for every export, and any edit
   * above an export moves it.
   *
   * Expected behaviour: the computed manifest names the line that declares each
   * export in the tree it read, and follows an edit without a regeneration step.
   */

  describe('the FFI manifest records where an export sits', () => {
    it('records a line for every export', () => {
      const manifest = ffiManifest().FFI_EXPORTS;

      expect(manifest.length).toBeGreaterThan(0);
      expect(manifest.every((e) => e.line > 0)).toBe(true);
    });

    it('points every entry at the line declaring its function', () => {
      const sources = new Map<string, string[]>();
      const misplaced = ffiManifest().FFI_EXPORTS.filter((e) => {
        if (!sources.has(e.file)) {
          sources.set(e.file, fs.readFileSync(path.join(RUST_SRC_DIR, e.file), 'utf8').split('\n'));
        }
        const declared = sources.get(e.file)![e.line - 1] ?? '';
        return !new RegExp(`\\bfn\\s+${e.name}\\b`).test(declared);
      });

      expect(misplaced.map((e) => `${e.file}:${e.line} ${e.name}`)).toEqual([]);
    });

    it('follows a line added above every export in a file', () => {
      const before = extractFfiExports().filter((e) => e.file === 'ffi.rs');
      expect(before.length).toBeGreaterThan(0);

      const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ffi-pos-'));
      try {
        fs.cpSync(RUST_SRC_DIR, copy, { recursive: true });
        const copied = path.join(copy, 'ffi.rs');
        fs.writeFileSync(
          copied,
          `// A line nothing else notices.\n${fs.readFileSync(copied, 'utf8')}`
        );

        const after = extractFfiExports(copy).filter((e) => e.file === 'ffi.rs');

        expect(after.map((e) => e.line)).toEqual(before.map((e) => e.line + 1));
      } finally {
        fs.rmSync(copy, { recursive: true, force: true });
      }
    });

    it('leaves the checked-in tree exactly as it found it', () => {
      expect(fs.readFileSync(RUST_FILE, 'utf8')).not.toContain('A line nothing else notices.');
    });
  });
});
