// The transport of the Node example: the certificate kept on disk, the relay that
// carries the offer and the answer, the WebRTC peer and the session that asks the
// phone questions. client.mjs is the flow that pairs and reads on top of it.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  Failure,
  Reassembler,
  directCredentials,
  directDescription,
  fingerprintOf,
  offeredFingerprint,
  rawMember,
  resultDigest,
} from './protocol.mjs';

export const RELAY = 'wss://auth.veloq.fit/link/';
export const STUN = 'stun:stun.cloudflare.com:3478';
const MAX_ADDRESS = 200;

const validRelay = (text) =>
  /^wss?:\/\/[\x21-\x7e]+\/$/.test(text) &&
  text.length <= MAX_ADDRESS &&
  !/^wss?:\/\/\//.test(text) &&
  !/[?#]/.test(text.replace(/^wss?:\/\//, ''));

function validStun(text) {
  const match = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/.exec(text);
  return Boolean(match) && text.length <= MAX_ADDRESS && Number(match[2]) > 0 && Number(match[2]) < 65536;
}

/**
 * The relay and STUN server `VELOQ_RELAY` and `VELOQ_STUN` name, in the fields an invitation
 * carries. Nothing is named while they are unset, and an address of the wrong shape throws.
 */
export function namedEndpoints(env = process.env) {
  const relay = env.VELOQ_RELAY?.trim();
  const stun = env.VELOQ_STUN?.trim();
  if (relay && !validRelay(relay))
    throw new Failure(`VELOQ_RELAY is not a ws:// or wss:// address ending in /: ${relay}`);
  if (stun && !validStun(stun)) throw new Failure(`VELOQ_STUN is not host:port: ${stun}`);
  return { ...(relay ? { relay } : {}), ...(stun ? { stun } : {}) };
}

/** The relay a room id is appended to. */
export const relayBase = (env = process.env) => namedEndpoints(env).relay ?? RELAY;

/** The STUN server the client asks for its public address. */
export const stunUrl = (env = process.env) => {
  const { stun } = namedEndpoints(env);
  return stun ? `stun:${stun}` : STUN;
};

/** The text the QR code carries, naming the relay and STUN server only when they are not Veloq's. */
export function invitation({ room, secret, fp, now }, env = process.env) {
  return JSON.stringify({
    v: 2,
    room,
    secret: secret.toString('base64url'),
    fp,
    exp: now + 120,
    kind: 'computer',
    scope: ['read'],
    ...namedEndpoints(env),
  });
}
export const TOOL = 'veloq-link-example';
export const TOOL_VERSION = 'node-example';
export const PAIR_MS = 120_000;
export const RECONNECT_MS = 20_000;
export const ASK_MS = 20_000;
const PROTOCOL = 4;
const MIN_PROTOCOL = 2;
const CHANNEL_MS = 15_000;
export const DIRECT_MS = 3_000;
const GATHER_MS = 3_000;
export const TIMED_OUT = 'the phone did not answer in time: open Veloq on it';
const LOST = 'the connection was lost: open Veloq on the phone';
export const FAREWELL = {
  background: 'Veloq left the front of the phone: open Veloq and try again.',
  switchedOff: 'The link is switched off in Veloq: switch it on and try again.',
  removed: 'This device was removed in Veloq: pair it again.',
  disconnected: 'The connection was ended on the phone: open Veloq and try again.',
  declined: 'The pairing was declined on the phone.',
  windowClosed: "The phone's time in the background ran out: ask again.",
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// The certificate and the pairing share one directory. The certificate is made
// once with openssl and kept as PEM, because node-datachannel reads it from files.
export const stateDir = () =>
  process.env.VELOQ_LINK_NODE_STATE ||
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'veloq-link-node');

export function identity(dir) {
  const certPath = join(dir, 'cert.pem');
  const keyPath = join(dir, 'key.pem');
  if (!existsSync(certPath)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const made = spawnSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-days',
        '36500',
        '-subj',
        '/CN=veloq-link-example',
        '-keyout',
        keyPath,
        '-out',
        certPath,
      ],
      { encoding: 'utf8' }
    );
    if (made.error?.code === 'ENOENT') {
      throw new Failure('openssl is not installed: it makes the certificate this client keeps');
    }
    if (made.status !== 0)
      throw new Failure(`openssl could not make the certificate: ${made.stderr}`);
    chmodSync(keyPath, 0o600);
  }
  const der = Buffer.from(
    readFileSync(certPath, 'utf8').replace(/-----[^-]+-----|\s/g, ''),
    'base64'
  );
  return { certPath, keyPath, fingerprint: fingerprintOf(der) };
}

/** Moves our offer to the phone waiting in `room`, and returns the phone's answer message. */
function exchange(room, offer, wait) {
  return new Promise((resolve, reject) => {
    const base = relayBase();
    const socket = new WebSocket(base + room);
    let offered = false;
    const done = (error, answer) => {
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else resolve(answer);
    };
    const timer = setTimeout(() => done(new Failure(TIMED_OUT)), wait);
    socket.onerror = () => done(new Failure(`could not reach the relay at ${base}`));
    socket.onmessage = ({ data }) => {
      const { type } = JSON.parse(data);
      if (type === 'peer' && !offered) {
        offered = true;
        socket.send(offer);
      } else if (type === 'answer') {
        done(null, data);
      } else if (type === 'bye') {
        done(new Failure(LOST));
      }
    };
  });
}

/** A peer with its data channel made, and its offer once the candidates are gathered. */
export async function offerFrom(id, stun) {
  const { PeerConnection } = await import('node-datachannel');
  const pc = new PeerConnection('veloq-link', {
    iceServers: stun ? [stun] : [],
    certificatePemFile: id.certPath,
    keyPemFile: id.keyPath,
  });
  const gathered = new Promise((done) =>
    pc.onGatheringStateChange((state) => state === 'complete' && done())
  );
  const dc = pc.createDataChannel('veloq');
  await Promise.race([gathered, sleep(GATHER_MS)]);
  const local = pc.localDescription();
  if (!local) throw new Failure('no offer could be made');
  return { pc, dc, offer: JSON.stringify({ type: 'offer', sdp: local.sdp }) };
}

/** Takes the phone's answer and returns its fingerprint, refusing a phone other than `expected`. */
export function acceptAnswer(pc, answer, expected) {
  const { sdp } = JSON.parse(answer);
  const phone = offeredFingerprint(sdp);
  if (!phone) throw new Failure("the phone's answer names no fingerprint");
  if (expected && expected !== phone) throw new Failure('another phone answered');
  pc.setRemoteDescription(sdp, 'answer');
  return phone;
}

/** The key a read is held under: its method and arguments. */
const holdKey = (method, params) => `${method} ${JSON.stringify(params)}`;

/** One open connection. Asks go out as text; replies come back as text or as frames. */
export function session(pc, dc) {
  const answers = new Map();
  const holds = new Map();
  const reader = new Reassembler();
  let nextId = 0;
  let protocol = PROTOCOL;
  let ended = null;
  let refused = null;
  let opened = false;
  let closed = false;
  let wire = 0;
  const take = (text, framedId) => {
    const message = JSON.parse(text);
    if (message.event === 'farewell') ended = message.reason ?? '';
    else if (message.error === 'version') refused = message;
    else if (message.id !== undefined) {
      if ('result' in message) message.digest = resultDigest(rawMember(text, 'result'));
      answers.set(framedId ?? message.id, message);
    }
  };
  dc.onOpen(() => {
    opened = true;
  });
  dc.onClosed(() => {
    closed = true;
  });
  dc.onMessage((message) => {
    wire += Buffer.byteLength(message);
    if (typeof message === 'string') return take(message, null);
    const whole = reader.push(message);
    if (whole) take(whole.text, whole.id);
  });

  const failing = () => {
    if (refused) {
      return new Failure(
        `the phone speaks versions ${refused.minProtocol} to ${refused.maxProtocol} of the link, ` +
          'this client does not: update Veloq or this client'
      );
    }
    if (ended !== null) return new Failure(FAREWELL[ended] ?? LOST);
    if (closed) return new Failure(LOST);
    return null;
  };
  const until = async (done, wait) => {
    const end = Date.now() + wait;
    while (!done()) {
      const failure = failing();
      if (failure) throw failure;
      if (Date.now() >= end) throw new Failure(TIMED_OUT);
      await sleep(10);
    }
  };
  const send = async (method, params, wait, versioned, have) => {
    const id = ++nextId;
    const request = versioned ? { id, method, params, protocol } : { id, method, params };
    if (have !== undefined) request.have = have;
    dc.sendMessage(JSON.stringify(request));
    await until(() => answers.has(id) || refused, wait);
    const reply = answers.get(id);
    if (!reply) throw failing();
    answers.delete(id);
    if (reply.same === true || reply.error === undefined) return reply;
    throw new Failure(
      reply.error === 'busy'
        ? 'the phone has too many reads in flight: ask again'
        : `the phone refused the read: ${reply.error}`
    );
  };
  const ask = async (method, params, wait, versioned = true) =>
    (await send(method, params, wait, versioned)).result;
  /** A read the session keeps: asked again, it carries the digest of the result held and takes `same` as that result. */
  const read = async (method, params, wait) => {
    const key = holdKey(method, params);
    const held = holds.get(key);
    const reply = await send(method, params, wait, true, held?.digest);
    if (reply.same === true) {
      if (!held) throw new Failure(`${method}: the phone answered same with nothing held`);
      return held.result;
    }
    holds.set(key, { digest: reply.digest, result: reply.result });
    return reply.result;
  };
  return {
    ask,
    read,
    wire: () => wire,
    opened: (wait) => until(() => opened, wait),
    close: () => pc.close(),
    async hello(wait) {
      const client = { kind: 'tool', userAgent: null, tool: TOOL, toolVersion: TOOL_VERSION };
      const params = { protocol: PROTOCOL, minProtocol: MIN_PROTOCOL, page: TOOL, client };
      const result = await ask('link.hello', params, wait, false);
      protocol = result.protocol ?? PROTOCOL;
      return result;
    },
  };
}

/** Opens a connection to the phone in `room`, checking its certificate against `expected` if given. */
export async function connect(id, stun, room, expected, wait) {
  const { pc, dc, offer } = await offerFrom(id, stun);
  const phone = acceptAnswer(pc, await exchange(room, offer, wait), expected);
  const s = session(pc, dc);
  await s.opened(CHANNEL_MS);
  return { s, phone };
}

/**
 * Opens a connection to the phone at `address` with no relay and no ICE server: the phone's
 * description is written here from the pairing secret and set as the answer. Rejects when the
 * channel is not open within `wait`.
 */
export async function connectDirect(id, secret, phone, address, wait = DIRECT_MS) {
  const { pc, dc, offer } = await offerFrom(id, null);
  try {
    const { sdp } = JSON.parse(offer);
    const mid = /^a=mid:(\S+)/m.exec(sdp)?.[1] ?? '0';
    const credentials = directCredentials(secret, id.fingerprint, phone);
    pc.setRemoteDescription(
      directDescription(credentials, phone, address.address, address.port, mid),
      'answer'
    );
    const s = session(pc, dc);
    await s.opened(wait);
    return s;
  } catch (error) {
    pc.close();
    throw error;
  }
}
