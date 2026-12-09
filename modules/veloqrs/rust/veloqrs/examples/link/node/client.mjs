#!/usr/bin/env node
// Node example client for the Veloq link. It pairs once, by the QR code the phone
// scans, keeps its certificate and the pairing, reconnects with no QR and reads
// the library. `--self-check [vectors.json]` checks protocol.mjs against the vectors.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ASK_MS,
  FAREWELL,
  PAIR_MS,
  RECONNECT_MS,
  invitation as invitationText,
  TIMED_OUT,
  TOOL,
  DIRECT_MS,
  connect,
  connectDirect,
  identity,
  stateDir,
  stunUrl,
} from './link.mjs';
import { Failure, helloAddress, parseAddress, proof, roomFor, selfCheck } from './protocol.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** pair.prove, then pair.status until the athlete has accepted on the phone. */
async function prove(s, secret, id, phone) {
  const name = `${TOOL} on ${hostname()}`;
  const mine = proof(secret, 'browser', id.fingerprint, phone);
  const reply = await s.ask(
    'pair.prove',
    { proof: mine.toString('base64url'), name },
    ASK_MS,
    false
  );
  const expected = proof(secret, 'phone', id.fingerprint, phone);
  const given = Buffer.from(String(reply.phoneProof ?? ''), 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new Failure('the phone could not prove the secret');
  }
  const end = Date.now() + PAIR_MS;
  for (;;) {
    const status = await s.ask('pair.status', null, ASK_MS, false);
    if (status === 'confirmed') return;
    if (status === 'declined' || status === 'refused') throw new Failure(FAREWELL.declined);
    if (Date.now() > end) throw new Failure(TIMED_OUT);
    await sleep(500);
  }
}

// Dates are windowed in wall-clock seconds: the local date and time read as if UTC.
const utcNow = () => Math.floor(Date.now() / 1000);
const wallNow = () => utcNow() - new Date().getTimezoneOffset() * 60;
const dayOf = (wall) => new Date(wall * 1000).toISOString().slice(0, 10);
const startOfDay = (wall) => Math.floor(wall / DAY) * DAY;
const endOfDay = (wall) => startOfDay(wall) + DAY - 1;

/** The page of recent activities, the newest activity's record and the fitness screen, timed. */
async function readLibrary(s, now) {
  const timed = async (method, params) => {
    const before = s.wire();
    const started = performance.now();
    const result = await s.read(method, params, ASK_MS);
    const bytes = s.wire() - before;
    console.error(`${method.padEnd(16)} ${bytes} B  ${Math.round(performance.now() - started)} ms`);
    return result;
  };
  const page = await timed('feed.page', {
    limit: 5,
    oldestTs: startOfDay(now - 29 * DAY),
    newestTs: endOfDay(now),
  });
  const newest = page.cards?.[0]?.id;
  const activity = newest === undefined ? null : await timed('activity.record', { id: newest });
  const fitness = await timed('fitness.screen', {
    spanDays: [42, 90, 180, 365],
    windows: {
      heatmapFirstDay: dayOf(now - 364 * DAY),
      heatmapLastDay: dayOf(now),
      months: {
        startTs: Date.UTC(new Date(now * 1000).getUTCFullYear() - 1, 0, 1) / 1000,
        endTs: endOfDay(now),
      },
      nowWallSeconds: now,
    },
  });
  return { activities: page.cards, newestActivity: activity, fitness };
}

/**
 * Reaches a paired phone: at an address first with no relay (`VELOQ_LINK_PHONE`, else the one a
 * hello kept), then through the relay unless `VELOQ_LINK_DIRECT_ONLY=1`.
 */
async function reconnect(id, stun, secret, saved) {
  const given = process.env.VELOQ_LINK_PHONE;
  const address = given ? parseAddress(given) : helloAddress({ direct: saved.phoneAddress });
  const directOnly = process.env.VELOQ_LINK_DIRECT_ONLY === '1';
  if (address) {
    try {
      const s = await connectDirect(id, secret, saved.phone, address, DIRECT_MS);
      return { s, hello: await s.hello(DIRECT_MS) };
    } catch (error) {
      if (directOnly) {
        throw new Failure(
          `the phone did not answer at ${address.address}:${address.port}: open Veloq on it, ` +
            'on the same network, with direct connections switched on'
        );
      }
    }
  } else if (directOnly) {
    throw new Failure(
      'direct connection only, and no phone address is known: set VELOQ_LINK_PHONE ' +
        'or connect once through the relay'
    );
  }
  const room = roomFor(secret, id.fingerprint, saved.phone);
  const { s } = await connect(id, stun, room, saved.phone, RECONNECT_MS);
  return { s, hello: await s.hello(ASK_MS) };
}

async function pair(id, stun, secret) {
  const { default: qrcode } = await import('qrcode-terminal');
  const room = randomBytes(16).toString('base64url');
  const invitation = invitationText({
    room,
    secret,
    fp: id.fingerprint,
    now: utcNow(),
  });
  console.error('Scan this in Veloq, Linked devices, within two minutes:\n');
  qrcode.generate(invitation, { small: true }, (drawn) => console.error(drawn));
  const { s, phone } = await connect(id, stun, room, null, PAIR_MS);
  await prove(s, secret, id, phone);
  return { s, phone, hello: await s.hello(ASK_MS) };
}

async function run(argv) {
  const dir = stateDir();
  const stun = argv.includes('--no-stun') ? null : stunUrl();
  const id = identity(dir);
  const pairingPath = join(dir, 'pairing.json');
  const saved = existsSync(pairingPath) ? JSON.parse(readFileSync(pairingPath, 'utf8')) : null;
  const secret = saved ? Buffer.from(saved.secret, 'base64url') : randomBytes(32);
  const { s, hello, phone } = saved
    ? { ...(await reconnect(id, stun, secret, saved)), phone: saved.phone }
    : await pair(id, stun, secret);
  console.error(`Connected to ${hello.device ?? 'the phone'} (Veloq ${hello.app}).`);
  const named = helloAddress(hello);
  const kept = helloAddress({ direct: saved?.phoneAddress });
  if (!saved || (named && JSON.stringify(named) !== JSON.stringify(kept))) {
    const keep = { secret: secret.toString('base64url'), phone, phoneAddress: named ?? undefined };
    writeFileSync(pairingPath, `${JSON.stringify(keep)}\n`, { mode: 0o600 });
  }
  console.log(JSON.stringify(await readLibrary(s, wallNow()), null, 2));
  s.close();
}

async function main(argv) {
  try {
    if (argv[0] === '--self-check') {
      return selfCheck(argv[1] ?? join(HERE, '..', 'vectors.json')) ? 0 : 1;
    }
    await run(argv);
    return 0;
  } catch (error) {
    console.error(error instanceof Failure ? error.message : error);
    return 1;
  }
}

process.exit(await main(process.argv.slice(2)));
