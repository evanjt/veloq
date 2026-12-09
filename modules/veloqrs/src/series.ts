/**
 * Decode the engine's quantised scalar series, `codec::encode_series` in
 * veloqrs, as it crosses the link: a frame around the payload, either tag 0xC3
 * with the payload length as a little-endian u32 and a trailing CRC-32 of the
 * payload (checked here), or the older tag 0xC1 with the length alone. The
 * payload is
 *   - sample count as varint
 *   - counts per unit as varint
 *   - presence mode byte: 0 every sample a gap, 1 every sample present, 2 some
 *     present, followed by a bitmap of ceil(count/8) bytes, LSB first
 *   - per present sample: the zigzag varint delta of its quantised value
 *
 * A gap decodes to NaN, as it does in the float answer. A series that is
 * truncated, malformed or claims more samples than its bytes could hold
 * decodes to null, as the engine's own decoder refuses it.
 * `tests/fixtures/series_codec_vectors.json` in veloqrs pins the bytes both
 * sides read.
 */

const TAG = 0xc1;
const CHECKED_TAG = 0xc3;
const NONE = 0;
const ALL = 1;
const MIXED = 2;
/** The most samples an all-gap series may claim, as the engine's decoder allows. */
const NONE_MAX_SAMPLES = 1 << 20;

function varintAt(bytes: Uint8Array, pos: number): [number, number] | null {
  let result = 0;
  let scale = 1;
  while (pos < bytes.length) {
    const byte = bytes[pos++] ?? 0;
    result += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) return [result, pos];
    scale *= 128;
  }
  return null;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** The payload of either frame, or null when the frame is torn or fails its check. */
function payloadOf(bytes: Uint8Array): Uint8Array | null {
  const checked = bytes[0] === CHECKED_TAG;
  const head = checked ? 9 : 5;
  if (bytes.length < head || (bytes[0] !== TAG && !checked)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length - head !== view.getUint32(1, true)) return null;
  if (!checked) return bytes.subarray(5);
  const payload = bytes.subarray(5, bytes.length - 4);
  return crc32(payload) === view.getUint32(bytes.length - 4, true) ? payload : null;
}

function unzigzag(v: number): number {
  return v % 2 === 0 ? v / 2 : -(v + 1) / 2;
}

export function decodeSeries(bytes: Uint8Array): number[] | null {
  const body = payloadOf(bytes);
  if (body === null) return null;

  const head = varintAt(body, 0);
  if (head === null) return null;
  const [count, afterCount] = head;
  const unit = varintAt(body, afterCount);
  if (unit === null || unit[0] <= 0) return null;
  const scale = unit[0];
  let pos = unit[1];
  if (pos >= body.length) return null;
  const mode = body[pos++];

  if (mode === NONE) {
    if (count > NONE_MAX_SAMPLES || pos !== body.length) return null;
    return new Array<number>(count).fill(NaN);
  }
  if (mode !== ALL && mode !== MIXED) return null;
  if (count > (body.length - pos) * 8) return null;
  let bitmap: Uint8Array | null = null;
  if (mode === MIXED) {
    const size = Math.ceil(count / 8);
    if (pos + size > body.length) return null;
    bitmap = body.subarray(pos, pos + size);
    pos += size;
  }

  const out = new Array<number>(count);
  let previous = 0;
  for (let at = 0; at < count; at++) {
    if (bitmap !== null && ((bitmap[at >> 3] ?? 0) & (1 << (at & 7))) === 0) {
      out[at] = NaN;
      continue;
    }
    const step = varintAt(body, pos);
    if (step === null) return null;
    pos = step[1];
    previous += unzigzag(step[0]);
    out[at] = previous / scale;
  }
  return out;
}
