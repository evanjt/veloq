/**
 * Builds the bytes the engine answers a chart series with when asked packed,
 * so a demo phone can answer in that shape. The encoding is pinned against the
 * engine's own encoder by `bindings/seriesCodecVectors.test.ts`.
 */
import { crc32 } from '../../../modules/veloqrs/src/series';

function varint(out: number[], value: number): void {
  let v = value;
  while (v > 0x7f) {
    out.push((v % 128) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
}

/** The series framed as the store holds it: a gap is a NaN or null sample. */
export function encodeSeries(values: readonly (number | null)[], scale: number): Uint8Array {
  const present = values.filter((v) => v !== null && Number.isFinite(v)).length;
  const body: number[] = [];
  varint(body, values.length);
  varint(body, scale);
  const mode = present === 0 ? 0 : present === values.length ? 1 : 2;
  body.push(mode);
  if (mode === 2) {
    const bitmap = new Array<number>(Math.ceil(values.length / 8)).fill(0);
    values.forEach((v, at) => {
      if (v !== null && Number.isFinite(v)) bitmap[at >> 3] |= 1 << (at & 7);
    });
    body.push(...bitmap);
  }
  let previous = 0;
  for (const v of values) {
    if (v === null || !Number.isFinite(v)) continue;
    const quantised = Math.round(v * scale);
    const delta = quantised - previous;
    varint(body, delta >= 0 ? delta * 2 : -delta * 2 - 1);
    previous = quantised;
  }
  const out = new Uint8Array(9 + body.length);
  out[0] = 0xc3;
  const view = new DataView(out.buffer);
  view.setUint32(1, body.length, true);
  out.set(body, 5);
  view.setUint32(5 + body.length, crc32(Uint8Array.from(body)), true);
  return out;
}

/** [`encodeSeries`] as the base64 text the link carries it in. */
export function packedSeries(values: readonly (number | null)[], scale: number): string {
  return Buffer.from(encodeSeries(values, scale)).toString('base64');
}
