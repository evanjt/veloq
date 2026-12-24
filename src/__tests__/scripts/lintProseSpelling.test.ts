/**
 * Scenario: the spelling guard reads the veloqrs crate, and the names the crate takes off the png
 * decoder and off the wire are not ours to spell. A bare colour word in the same crate still fails,
 * so the exemptions stay narrow.
 */
import { join } from 'node:path';
import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const script = join(__dirname, '../../../scripts/lint-prose.mjs');
const CRATE = 'modules/veloqrs/rust/veloqrs/src';

function spelling(files: Record<string, string>) {
  const root = writeTree(files, { prefix: 'au-spelling-' });
  return runScript(script, ['--rule', 'au-spelling', '--root', root]);
}

afterAll(removeTrees);

describe('Australian spelling guard', () => {
  // Scenario: the png crate's transformation and its frame's colour type, and the webhook's
  // ACTIVITY_ANALYZED event type, are names the crate reads rather than spells.
  it('leaves the png crate names and the webhook event type alone', () => {
    const { status, output } = spelling({
      [`${CRATE}/terrain_pose/grid.rs`]:
        'decoder.set_transformations(png::Transformations::normalize_to_color8());\n' +
        'let channels = match frame.color_type {\n',
      [`${CRATE}/push/sealed.rs`]:
        'const ACTIVITY_EVENTS: [&str; 2] = ["ACTIVITY_UPLOADED", "ACTIVITY_ANALYZED"];\n',
    });
    expect(output).not.toMatch(/grid\.rs|sealed\.rs/);
    expect(status).toBe(0);
  });

  // Scenario: a TypeScript test fixture that names the Android library's BottomSheetBehavior class
  // is not a spelling, since the class is the library's own name.
  it('leaves the Android library class name in a TypeScript fixture alone', () => {
    const { status, output } = spelling({
      'src/__tests__/scripts/sheetFixture.test.ts':
        'const java = `public class BottomSheetBehavior<V> {}`;\n',
    });
    expect(output).not.toMatch(/sheetFixture/);
    expect(status).toBe(0);
  });

  // Scenario: a bare American colour word in the crate is still a spelling, and is named.
  it('still names a bare American colour word in the crate', () => {
    const { status, output } = spelling({
      [`${CRATE}/render.rs`]: 'let color = 1;\n',
    });
    expect(status).toBe(1);
    expect(output).toMatch(/render\.rs:1/);
  });
});
