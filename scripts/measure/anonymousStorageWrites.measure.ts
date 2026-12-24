/**
 * Counts the storage writes and deletes the auth worker makes for requests
 * that carry no proof of an account, against a store that refuses writes once
 * a daily allowance is spent, and reports what still works afterwards.
 *
 * Run from the repository root:
 *   npx jest --config scripts/measure/jest.measure.config.js
 */
import { codeChallengeFor } from '../../oauth-proxy/src/pkce';

const worker = require('../../oauth-proxy/src/worker').default as {
  fetch: (request: Request, env: unknown) => Promise<Response>;
};

const BASE = 'https://auth.example';
const DAILY_WRITES = 1000;
const SECRET = 'a-long-random-webhook-secret-0123456789';

/** One account-wide write allowance shared by every namespace, as the plan counts it. */
function budget(limit: number) {
  return { limit, writes: 0, deletes: 0, refused: 0, bytes: 0 };
}

function meteredKv(meter: ReturnType<typeof budget>) {
  const entries = new Map<string, string>();
  return {
    entries,
    get: async (key: string, type?: string) => {
      const value = entries.get(key) ?? null;
      return value !== null && type === 'json' ? JSON.parse(value) : value;
    },
    put: async (key: string, value: string) => {
      if (meter.writes >= meter.limit) {
        meter.refused += 1;
        throw new Error('KV put() limit exceeded for the day.');
      }
      meter.writes += 1;
      meter.bytes += value.length;
      entries.set(key, value);
    },
    delete: async (key: string) => {
      meter.deletes += 1;
      entries.delete(key);
    },
    list: async () => ({ keys: [], list_complete: true }),
  };
}

/** The webhook's ledger object: it writes no key-value row, so it spends none of the allowance. */
function ledger() {
  const events = new Set<string>();
  const object = {
    claim: async (key: string) => !events.has(key) && !!events.add(key),
    release: async (key: string) => void events.delete(key),
    keep: async () => undefined,
    waiting: async () => [],
    drop: async () => undefined,
  };
  return { idFromName: (name: string) => name, get: () => object };
}

const admitAll = { limit: async () => ({ success: true }) };

function makeEnv(meter: ReturnType<typeof budget>) {
  return {
    INTERVALS_CLIENT_ID: 'client',
    INTERVALS_CLIENT_SECRET: 'client-secret',
    WEBHOOK_SECRET: SECRET,
    OAUTH_STATES: meteredKv(meter),
    DEVICE_TOKENS: meteredKv(meter),
    PUSH_LEDGER: ledger(),
    STATE_LIMIT: admitAll,
    TOKEN_LIMIT: admitAll,
    REGISTER_LIMIT: admitAll,
    UNREGISTER_LIMIT: admitAll,
  };
}

const post = (path: string, body: unknown) =>
  new Request(`${BASE}${path}`, { method: 'POST', body: JSON.stringify(body) });

const junkState = (n: number) => `junk-${String(n).padStart(40, '0')}`;

const lines: string[] = [];
const report = (line: string) => lines.push(line);

afterAll(() => {
  process.stdout.write(`\n${lines.join('\n')}\n\n`);
});

test('writes spent by one request with no account behind it', async () => {
  const meter = budget(Number.MAX_SAFE_INTEGER);
  const env = makeEnv(meter);

  let before = { ...meter };
  const spent = () => {
    const delta = { writes: meter.writes - before.writes, deletes: meter.deletes - before.deletes };
    before = { ...meter };
    return delta;
  };

  const state = await worker.fetch(post('/oauth/state', { state: junkState(1) }), env);
  report(`POST /oauth/state, junk state: ${state.status}, ${JSON.stringify(spent())}`);

  const withChallenge = await worker.fetch(
    post('/oauth/state', { state: junkState(2), code_challenge: 'c'.repeat(43) }),
    env
  );
  report(
    `POST /oauth/state, junk state and challenge: ${withChallenge.status}, ${JSON.stringify(spent())}`
  );

  const callback = await worker.fetch(
    new Request(`${BASE}/oauth/callback?code=junk&state=${junkState(2)}`),
    env
  );
  report(
    `GET /oauth/callback for that state, junk code: ${callback.status}, ${JSON.stringify(spent())}`
  );

  const register = await worker.fetch(
    post('/devices/register', {
      athleteId: 'i0000001',
      token: 'made-up-token-1',
      platform: 'android',
    }),
    env
  );
  report(`POST /devices/register, no credential: ${register.status}, ${JSON.stringify(spent())}`);

  const again = await worker.fetch(
    post('/devices/register', {
      athleteId: 'i0000001',
      token: 'made-up-token-1',
      platform: 'android',
    }),
    env
  );
  report(`the same registration again: ${again.status}, ${JSON.stringify(spent())}`);

  const big = 'x'.repeat(1024 * 1024);
  const bytesBefore = meter.bytes;
  const bigChallenge = await worker.fetch(
    post('/oauth/state', { state: junkState(3), code_challenge: big }),
    env
  );
  report(
    `POST /oauth/state, 1 MB challenge: ${bigChallenge.status}, ${JSON.stringify(spent())}, ${meter.bytes - bytesBefore} bytes stored`
  );

  const bigState = await worker.fetch(post('/oauth/state', { state: 's'.repeat(100_000) }), env);
  report(
    `POST /oauth/state, 100,000-character state: ${bigState.status}, ${JSON.stringify(spent())}`
  );

  const bigToken = await worker.fetch(
    post('/devices/register', { athleteId: 'i0000002', token: big, platform: 'ios' }),
    env
  );
  report(
    `POST /devices/register, 1 MB token, no credential: ${bigToken.status}, ${JSON.stringify(spent())}`
  );
});

test('what answers once the day’s writes are spent', async () => {
  const meter = budget(DAILY_WRITES);
  const env = makeEnv(meter);

  // An athlete with a live verified device, registered before the junk starts.
  env.DEVICE_TOKENS.entries.set(
    'athlete:i42',
    JSON.stringify([
      {
        token: 'ExponentPushToken[live]',
        platform: 'ios',
        registeredAt: new Date().toISOString(),
        legacy: false,
      },
    ])
  );

  let requests = 0;
  for (let n = 0; meter.refused === 0; n += 1) {
    await worker.fetch(
      post('/oauth/state', { state: junkState(n), code_challenge: 'c'.repeat(43) }),
      env
    );
    await worker.fetch(new Request(`${BASE}/oauth/callback?code=junk&state=${junkState(n)}`), env);
    await worker.fetch(
      post('/devices/register', {
        athleteId: `i9${n}`,
        token: `made-up-${n}`,
        platform: 'android',
      }),
      env
    );
    requests += 3;
  }
  report(
    `allowance of ${DAILY_WRITES} spent after ${requests} junk requests (${meter.writes} writes)`
  );
  report(
    `at 10 state, 10 register a minute and one callback per state: ${Math.ceil(requests / 3 / 10)} minutes from one address`
  );

  const signIn = await worker.fetch(
    post('/oauth/state', {
      state: 'a'.repeat(64),
      code_challenge: await codeChallengeFor('v'.repeat(43)),
    }),
    env
  );
  report(`a real sign-in's POST /oauth/state afterwards: ${signIn.status} ${await signIn.text()}`);

  const pushes: unknown[] = [];
  const originalFetch = global.fetch;
  global.fetch = (async (url: unknown, init?: { body?: string }) => {
    pushes.push(url);
    void init;
    return new Response(JSON.stringify({ data: [{ status: 'ok', id: 'ticket' }] }), {
      status: 200,
    });
  }) as typeof fetch;
  try {
    const webhook = await worker.fetch(
      post('/webhook/intervals', {
        secret: SECRET,
        events: [
          {
            athlete_id: 'i42',
            type: 'ACTIVITY_UPLOADED',
            timestamp: '2026-01-01T00:00:00Z',
            activity: { id: 'i1' },
          },
        ],
      }),
      env
    );
    report(
      `a webhook event for an athlete with a live device afterwards: ${webhook.status}, ${pushes.length} pushes sent`
    );
  } finally {
    global.fetch = originalFetch;
  }

  const register = await worker.fetch(
    post('/devices/register', {
      athleteId: 'i42',
      token: 'ExponentPushToken[new]',
      platform: 'ios',
    }),
    env
  );
  report(`a legacy registration afterwards: ${register.status}`);
});
