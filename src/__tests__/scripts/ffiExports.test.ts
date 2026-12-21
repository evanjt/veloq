import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  GENERATED_BINDINGS,
  bindingDocs,
  docDrift,
  extractFfiExports,
} from '../../../scripts/lib/ffiExports';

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
});
