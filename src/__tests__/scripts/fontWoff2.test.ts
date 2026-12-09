/**
 * Scenario: the connect page loads the app's Manrope faces as WOFF2, which the build encodes from
 * the TrueType files at build time.
 *
 * Expected behaviour: the encoder writes the spec's length and count forms as the spec gives them,
 * encodes a real face as a WOFF2 container of the same flavour and table count that is far smaller
 * than its source, and refuses a font with no glyph table, which its transform needs.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const MODULE = join(ROOT, 'scripts/lib/woff2.mjs');
const FACE = join(ROOT, 'assets/fonts/Manrope-Regular.ttf');

/** The module is an ES module, which Jest does not load, so each call runs in a node process. */
function inNode<T>(body: string): T {
  const program = `import { readFileSync } from 'node:fs';
import * as m from ${JSON.stringify(MODULE)};
const face = (path) => readFileSync(path);
process.stdout.write(JSON.stringify(${body}));`;
  return JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', program]).toString()
  );
}

describe('UIntBase128 lengths', () => {
  it.each([
    [0, [0x00]],
    [127, [0x7f]],
    [128, [0x81, 0x00]],
    [16384, [0x81, 0x80, 0x00]],
  ])('writes %d as the spec gives it', (value, bytes) => {
    expect(inNode<number[]>(`[...m.uintBase128(${value})]`)).toEqual(bytes);
  });
});

describe('255UInt16 counts', () => {
  it.each([
    [252, [252]],
    [253, [255, 0]],
    [505, [255, 252]],
    [506, [254, 0]],
    [761, [254, 255]],
    [762, [253, 2, 250]],
  ])('writes %d in the shortest form that holds it', (value, bytes) => {
    expect(inNode<number[]>(`[...m.pack255UInt16(${value})]`)).toEqual(bytes);
  });

  it('refuses a count past sixteen bits', () => {
    expect(
      inNode<string>(
        `(() => { try { m.pack255UInt16(65536); return 'none'; } catch (e) { return e.message; } })()`
      )
    ).toContain('255UInt16 holds 0 to 65535');
  });
});

describe('ttfToWoff2', () => {
  const source = readFileSync(FACE);
  const encoded = inNode<{
    signature: string;
    flavour: number;
    tables: number;
    length: number;
    bytes: number;
    padded: boolean;
  }>(
    `(() => { const w = m.ttfToWoff2(face(${JSON.stringify(FACE)})); return { signature: w.toString('latin1', 0, 4), flavour: w.readUInt32BE(4), tables: w.readUInt16BE(12), length: w.readUInt32BE(8), bytes: w.length, padded: w.length % 4 === 0 }; })()`
  );

  it('writes a WOFF2 container of the same flavour and table count, padded to four bytes', () => {
    expect(encoded.signature).toBe('wOF2');
    expect(encoded.flavour).toBe(source.readUInt32BE(0));
    expect(encoded.tables).toBe(source.readUInt16BE(4));
    expect(encoded.length).toBe(encoded.bytes);
    expect(encoded.padded).toBe(true);
  });

  it('is far smaller than the TrueType face it encodes', () => {
    expect(encoded.bytes).toBeLessThan(source.length * 0.4);
  });

  it('refuses a font with no glyph table, which the transform reads', () => {
    expect(
      inNode<string>(
        `(() => { const b = Buffer.from(face(${JSON.stringify(FACE)})); const n = b.readUInt16BE(4); for (let i = 0; i < n; i += 1) { const at = 12 + 16 * i; if (b.toString('latin1', at, at + 4) === 'glyf') b.write('gXXX', at, 'latin1'); } try { m.ttfToWoff2(b); return 'none'; } catch (e) { return e.message; } })()`
      )
    ).toContain('no glyf, loca, head or maxp table');
  });
});
