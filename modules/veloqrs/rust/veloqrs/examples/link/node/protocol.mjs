// The link's derivations, as veloq_link::pairing and frames define them, and the
// self-check that holds them to the engine's vectors. Only Node's own modules are
// used here, so the self-check runs on a machine with nothing installed.
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

/** A failure to show the athlete, in words. */
export class Failure extends Error {}

// A field is its four-byte big-endian length, then its bytes.
const prefixed = (part) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(part.length);
  return [length, part];
};
const utf8 = (text) => Buffer.from(text, 'utf8');
const hmac = (key, parts) => {
  const mac = createHmac('sha256', key);
  for (const part of parts) mac.update(part);
  return mac.digest();
};

export const proof = (secret, role, browser, phone) =>
  hmac(secret, [...prefixed(utf8(role)), ...prefixed(utf8(browser)), ...prefixed(utf8(phone))]);

export const roomFor = (secret, browser, phone) =>
  hmac(secret, [
    utf8('veloq link room'),
    ...prefixed(utf8(browser)),
    ...prefixed(utf8(phone)),
  ]).toString('base64url');

export const fingerprintOf = (der) =>
  `sha-256 ${createHash('sha256').update(der).digest('hex').toUpperCase().match(/../g).join(':')}`;

/** The fingerprint an SDP announces, in the spelling pins are kept under. */
export const offeredFingerprint = (sdp) => {
  const found = /^a=fingerprint:(\S+) (\S+)/m.exec(sdp);
  return found && `${found[1].toLowerCase()} ${found[2].toUpperCase()}`;
};

const FRAME_HEADER = 10;
const FLAG_GZIP = 1;
const FLAG_LAST = 2;
const FLAG_RAW = 4;
const MAX_REPLY = 256 * 1024 * 1024;

/** Joins the frames of replies in flight into text: null until a reply's last frame. */
export class Reassembler {
  #partial = new Map();

  push(message) {
    if (message.length < FRAME_HEADER || message[0] !== 1) {
      throw new Failure('a frame the phone sent is malformed');
    }
    const id = message.readUInt32BE(2);
    const seq = message.readUInt32BE(6);
    const held = this.#partial.get(id) ?? { flags: 0, next: 0, chunks: [] };
    if (seq !== held.next) {
      this.#partial.delete(id);
      throw new Failure('a frame the phone sent is out of its place');
    }
    held.next += 1;
    held.flags |= message[1] & (FLAG_GZIP | FLAG_RAW);
    held.chunks.push(message.subarray(FRAME_HEADER));
    if (!(message[1] & FLAG_LAST)) {
      this.#partial.set(id, held);
      return null;
    }
    this.#partial.delete(id);
    if (held.flags & FLAG_RAW)
      throw new Failure('the phone sent file bytes that were not asked for');
    const joined = Buffer.concat(held.chunks);
    const body =
      held.flags & FLAG_GZIP ? gunzipSync(joined, { maxOutputLength: MAX_REPLY }) : joined;
    return { id, text: body.toString('utf8') };
  }
}

/** Recomputes a vectors file's outputs from its inputs. True when every one matches. */
export function selfCheck(vectorsPath) {
  const { inputs, outputs } = JSON.parse(readFileSync(vectorsPath, 'utf8'));
  const secret = Buffer.from(inputs.secretHex, 'hex');
  const { browserFingerprint: browser, phoneFingerprint: phone } = inputs;
  const derived = {
    room: roomFor(secret, browser, phone),
    fingerprint: fingerprintOf(Buffer.from(inputs.certificateHex, 'hex')),
    browserProof: proof(secret, 'browser', browser, phone).toString('hex'),
    phoneProof: proof(secret, 'phone', browser, phone).toString('hex'),
  };
  const results = Object.entries(derived).map(([name, value]) => ({
    name,
    same: value === outputs[name],
    detail: `expected ${outputs[name]}, derived ${value}`,
  }));
  for (const [name, reply] of [
    ['shortFrames', inputs.shortReply],
    ['longFrames', inputs.longReply],
  ]) {
    const reader = new Reassembler();
    let whole = null;
    for (const hex of outputs[name]) whole = reader.push(Buffer.from(hex, 'hex')) ?? whole;
    results.push({
      name,
      same: whole?.text === reply && whole.id === JSON.parse(reply).id,
      detail: 'does not reassemble to the reply it was cut from',
    });
  }
  for (const { name, same, detail } of results) {
    console.log(same ? `ok    ${name}` : `FAIL  ${name} ${detail}`);
  }
  return results.every((result) => result.same);
}
