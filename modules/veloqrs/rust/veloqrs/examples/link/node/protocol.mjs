// The link's derivations, as veloq_link::pairing and frames define them, and the
// self-check that holds them to the engine's vectors. Only Node's own modules are
// used here, so the self-check runs on a machine with nothing installed.
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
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

/** The `have` a read carries: the lower-case hex SHA-256 of the UTF-8 text of its result. */
export const resultDigest = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

const skipSpace = (text, at) => {
  let next = at;
  while (next < text.length && ' \t\r\n'.includes(text[next])) next += 1;
  return next;
};

// The index just past the JSON string that opens at `at`.
const stringEnd = (text, at) => {
  for (let next = at + 1; next < text.length; next += 1) {
    if (text[next] === '\\') next += 1;
    else if (text[next] === '"') return next + 1;
  }
  throw new Failure('the phone sent a reply that is cut short');
};

// The index just past the JSON value that starts at `at`.
const valueEnd = (text, at) => {
  if (text[at] === '"') return stringEnd(text, at);
  if (text[at] === '{' || text[at] === '[') {
    let depth = 0;
    for (let next = at; next < text.length; next += 1) {
      if (text[next] === '"') next = stringEnd(text, next) - 1;
      else if (text[next] === '{' || text[next] === '[') depth += 1;
      else if (text[next] === '}' || text[next] === ']') {
        depth -= 1;
        if (depth === 0) return next + 1;
      }
    }
    throw new Failure('the phone sent a reply that is cut short');
  }
  let next = at;
  while (next < text.length && !',}] \t\r\n'.includes(text[next])) next += 1;
  return next;
};

/** The source text of one top-level member of a reply, exactly as the phone sent it. */
export function rawMember(text, name) {
  let at = skipSpace(text, 0);
  if (text[at] !== '{') throw new Failure('the phone sent a reply that is not an object');
  at = skipSpace(text, at + 1);
  while (text[at] !== '}') {
    const keyEnd = stringEnd(text, at);
    const key = JSON.parse(text.slice(at, keyEnd));
    at = skipSpace(text, keyEnd);
    if (text[at] !== ':') throw new Failure('the phone sent a reply that is not an object');
    const start = skipSpace(text, at + 1);
    const end = valueEnd(text, start);
    if (key === name) return text.slice(start, end);
    at = skipSpace(text, end);
    if (text[at] === ',') at = skipSpace(text, at + 1);
  }
  throw new Failure(`the reply carries no ${name}`);
}

export const roomFor = (secret, browser, phone) =>
  hmac(secret, [
    utf8('veloq link room'),
    ...prefixed(utf8(browser)),
    ...prefixed(utf8(phone)),
  ]).toString('base64url');

// The label of each direct derivation, then both fingerprints behind their lengths.
const directMac = (secret, label, browser, phone) =>
  hmac(secret, [utf8(label), ...prefixed(utf8(browser)), ...prefixed(utf8(phone))]);

/** The ICE username fragment and password a direct link checks connectivity under. */
export const directCredentials = (secret, browser, phone) => ({
  ufrag: directMac(secret, 'veloq link direct ufrag', browser, phone)
    .subarray(0, 8)
    .toString('hex'),
  pwd: directMac(secret, 'veloq link direct pwd', browser, phone).toString('hex'),
});

/**
 * The answer a client sets for a direct link: the phone as an ICE-lite agent at `address`,
 * sending the first DTLS message. `mid` is the one the client's offer names.
 */
export const directDescription = (credentials, phoneFingerprint, address, port, mid = '0') =>
  [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=ice-lite',
    `a=group:BUNDLE ${mid}`,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    `c=IN ${isIP(address) === 6 ? 'IP6' : 'IP4'} ${address}`,
    `a=mid:${mid}`,
    `a=ice-ufrag:${credentials.ufrag}`,
    `a=ice-pwd:${credentials.pwd}`,
    `a=fingerprint:${phoneFingerprint}`,
    'a=setup:active',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    `a=candidate:1 1 udp 2130706431 ${address} ${port} typ host`,
    'a=end-of-candidates',
    '',
  ].join('\r\n');

/** The address and port a hello names for the phone's direct listener, or null. */
export const helloAddress = (hello) => {
  const { address, port } = hello?.direct ?? {};
  const valid = typeof address === 'string' && isIP(address) !== 0;
  return valid && Number.isInteger(port) && port > 0 && port < 65536 ? { address, port } : null;
};

/** `address:port` or `[address]:port`, as VELOQ_LINK_PHONE writes it. */
export const parseAddress = (text) => {
  const at = text.trim().lastIndexOf(':');
  const found = helloAddress({
    direct: {
      address: text
        .trim()
        .slice(0, at)
        .replace(/^\[|\]$/g, ''),
      port: Number(text.trim().slice(at + 1)),
    },
  });
  if (!found) throw new Failure(`VELOQ_LINK_PHONE is not an address and port: ${text}`);
  return found;
};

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
  const direct = directCredentials(secret, browser, phone);
  const description = directDescription(direct, phone, '192.0.2.10', 29170);
  for (const [name, value, expected] of [
    ['direct ufrag', direct.ufrag, outputs.direct.ufrag],
    ['direct pwd', direct.pwd, outputs.direct.pwd],
    ['direct description', description, outputs.direct.description],
    ['result digest', resultDigest(inputs.resultText), outputs.resultDigest],
  ]) {
    derived[name] = value;
    outputs[name] = expected;
  }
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
