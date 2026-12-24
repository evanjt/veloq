import { codeChallengeFor, verifierMatches } from '../../../oauth-proxy/src/pkce';
import * as secrets from '../../../oauth-proxy/src/secrets';
import { secretsMatch } from '../../../oauth-proxy/src/secrets';
import { stateKey, dedupeKey } from '../../../oauth-proxy/src/keys';
import { oauthRecordsStub } from '../__shared__/oauthRecordsStub';

const worker = require('../../../oauth-proxy/src/worker').default as {
  fetch: (request: Request, env: unknown) => Promise<Response>;
};

const VERIFIER = 'v'.repeat(43);

const STATE = 's'.repeat(32);

const TOKEN = {
  token_type: 'Bearer',
  access_token: 'secret-bearer-token',
  scope: 'ACTIVITY:READ',
  athlete: { id: 'i42', name: 'Test Athlete' },
};

const BASE = 'https://auth.veloq.fit';

const originalFetch = global.fetch;

function memoryKv() {
  const entries = new Map<string, string>();
  return {
    entries,
    get: jest.fn(async (key: string) => entries.get(key) ?? null),
    put: jest.fn(async (key: string, value: string) => {
      entries.set(key, value);
    }),
    delete: jest.fn(async (key: string) => {
      entries.delete(key);
    }),
  };
}

/** A Rate Limiting binding stub that admits `max` requests per key in one run. */
function windowLimiter(max: number) {
  const counts = new Map<string, number>();
  return {
    limit: jest.fn(async ({ key }: { key: string }) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= max };
    }),
  };
}

function makeEnv() {
  return {
    INTERVALS_CLIENT_ID: 'client',
    INTERVALS_CLIENT_SECRET: 'client-secret',
    WEBHOOK_SECRET: 'webhook-secret-value',
    OAUTH_STATES: memoryKv(),
    OAUTH_RECORDS: oauthRecordsStub(),
    DEVICE_TOKENS: memoryKv(),
    STATE_LIMIT: windowLimiter(10),
    CALLBACK_LIMIT: windowLimiter(10),
    TOKEN_LIMIT: windowLimiter(10),
    REGISTER_LIMIT: windowLimiter(10),
    UNREGISTER_LIMIT: windowLimiter(10),
  };
}

const post = (path: string, body: unknown) =>
  new Request(`${BASE}${path}`, { method: 'POST', body: JSON.stringify(body) });

async function registerState(env: ReturnType<typeof makeEnv>, state = STATE, challenge?: string) {
  const response = await worker.fetch(
    post('/oauth/state', { state, code_challenge: challenge }),
    env
  );
  expect(response.status).toBe(200);
}

async function callback(env: ReturnType<typeof makeEnv>, state = STATE): Promise<URLSearchParams> {
  global.fetch = jest
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(TOKEN), { status: 200 })) as typeof fetch;
  const response = await worker.fetch(
    new Request(`${BASE}/oauth/callback?code=ic-code&state=${state}`),
    env
  );
  const html = await response.text();
  const link = /veloq:\/\/oauth\/callback\?([^"<]+)/.exec(html);
  expect(link).not.toBeNull();
  return new URLSearchParams(link![1].replace(/&amp;/g, '&'));
}

const redeem = (env: ReturnType<typeof makeEnv>, code: string, verifier: string) => {
  if (!jest.isMockFunction(global.fetch)) {
    global.fetch = jest
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(TOKEN), { status: 200 })) as typeof fetch;
  }
  return worker.fetch(post('/oauth/token', { code, code_verifier: verifier }), env);
};

async function signedInCode(env: ReturnType<typeof makeEnv>): Promise<string> {
  await registerState(env, STATE, await codeChallengeFor(VERIFIER));
  const params = await callback(env);
  return params.get('code')!;
}

const SECRET = 'a-long-random-webhook-secret-0123456789';

describe('oauthProxyFlow', () => {
  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: sign-in goes through the proxy worker. The app registers a state
   * and a PKCE challenge, intervals.icu redirects back with a code, the worker
   * parks that code under a one-time code, and the app redeems it with the
   * verifier, which is when the worker exchanges it for the token. The webhook route is public and guarded by a shared secret.
   *
   * Expected behaviour: the redirect carries a code and never the token; a code
   * is spent by its first use; a refusal never says which half was wrong; no
   * client-supplied state can name another kind of key; the webhook refuses a
   * wrong secret.
   */

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe('the redirect back to the app', () => {
    it('carries a one-time code and not the access token when a challenge was registered', async () => {
      const env = makeEnv();
      await registerState(env, STATE, await codeChallengeFor(VERIFIER));

      const params = await callback(env);

      expect(params.get('code')).toBeTruthy();
      expect(params.get('state')).toBe(STATE);
      expect(params.has('access_token')).toBe(false);
      expect([...params.values()].join(' ')).not.toContain(TOKEN.access_token);
    });

    it('carries the token only for a build that registered no challenge', async () => {
      const env = makeEnv();
      await registerState(env);

      const params = await callback(env);

      expect(params.get('access_token')).toBe(TOKEN.access_token);
      expect(params.has('code')).toBe(false);
    });
  });

  describe('what the worker holds between the callback and the redemption', () => {
    it("is intervals.icu's code and never the token, and makes no upstream call", async () => {
      const env = makeEnv();
      await registerState(env, STATE, await codeChallengeFor(VERIFIER));

      await callback(env);

      expect(global.fetch).not.toHaveBeenCalled();
      const held = [...env.OAUTH_RECORDS.entries.values()].join(' ');
      expect(held).not.toContain(TOKEN.access_token);
      expect(held).not.toContain(TOKEN.athlete.name);
      expect(held).toContain('ic-code');
    });
  });

  describe('redeeming the code', () => {
    it("exchanges intervals.icu's code once, only after the verifier matched", async () => {
      const env = makeEnv();
      const code = await signedInCode(env);
      global.fetch = jest
        .fn()
        .mockResolvedValue(new Response(JSON.stringify(TOKEN), { status: 200 })) as typeof fetch;

      expect((await redeem(env, code, VERIFIER)).status).toBe(200);

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(url).toBe('https://intervals.icu/api/oauth/token');
      expect(new URLSearchParams(init.body).get('code')).toBe('ic-code');
    });

    it('makes no upstream call for a wrong verifier', async () => {
      const env = makeEnv();
      const code = await signedInCode(env);
      global.fetch = jest.fn() as typeof fetch;

      expect((await redeem(env, code, 'w'.repeat(43))).status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it.each([
      ['the request rejects', () => jest.fn().mockRejectedValue(new Error('down'))],
      [
        'the answer is not ok',
        () => jest.fn().mockResolvedValue(new Response('nope', { status: 500 })),
      ],
      [
        'the body is not JSON',
        () => jest.fn().mockResolvedValue(new Response('<html>', { status: 200 })),
      ],
      [
        'the athlete id is missing',
        () =>
          jest
            .fn()
            .mockResolvedValue(
              new Response(JSON.stringify({ access_token: 'leaky-token' }), { status: 200 })
            ),
      ],
    ])('answers 502 without a token and spends the code when %s', async (_case, upstream) => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const env = makeEnv();
      const code = await signedInCode(env);
      global.fetch = upstream() as typeof fetch;

      const failed = await redeem(env, code, VERIFIER);

      expect(failed.status).toBe(502);
      expect(failed.headers.get('Cache-Control')).toBe('no-store');
      const text = await failed.text();
      expect(text).not.toContain('leaky-token');
      expect(JSON.parse(text)).toEqual({ error: 'token_exchange_failed' });
      expect((await redeem(env, code, VERIFIER)).status).toBe(400);
    });

    it('hands the token back to the holder of the verifier, uncached', async () => {
      const env = makeEnv();
      const code = await signedInCode(env);

      const response = await redeem(env, code, VERIFIER);

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.json()).toMatchObject({
        success: true,
        access_token: TOKEN.access_token,
        athlete_id: 'i42',
      });
    });

    it('works once', async () => {
      const env = makeEnv();
      const code = await signedInCode(env);

      expect((await redeem(env, code, VERIFIER)).status).toBe(200);
      expect((await redeem(env, code, VERIFIER)).status).toBe(400);
    });

    it('spends the code on a wrong verifier, so a guess cannot be retried', async () => {
      const env = makeEnv();
      const code = await signedInCode(env);

      expect((await redeem(env, code, 'w'.repeat(43))).status).toBe(400);
      expect((await redeem(env, code, VERIFIER)).status).toBe(400);
    });

    it('answers a wrong verifier, an unknown code and a malformed request without a token', async () => {
      const env = makeEnv();
      const code = await signedInCode(env);

      const wrongVerifier = await redeem(env, code, 'w'.repeat(43));
      const unknownCode = await redeem(env, 'no-such-code', VERIFIER);
      const badVerifier = await redeem(env, 'no-such-code', 'short');

      for (const refusal of [wrongVerifier, unknownCode, badVerifier]) {
        expect(refusal.status).toBe(400);
        expect(refusal.headers.get('Cache-Control')).toBe('no-store');
        expect(JSON.stringify(await refusal.clone().json())).not.toContain(TOKEN.access_token);
      }
      expect(await wrongVerifier.json()).toEqual(await unknownCode.json());
    });

    it('refuses a body that is not JSON', async () => {
      const response = await worker.fetch(
        new Request(`${BASE}/oauth/token`, { method: 'POST', body: 'not json' }),
        makeEnv()
      );
      expect(response.status).toBe(400);
    });
  });

  describe('what a state registration may carry', () => {
    // Scenario: a client registers a state and a challenge of any size, and the
    // worker stores what it was sent under its own key.
    //
    // Expected behaviour: a challenge that no verifier can match and a state
    // outside the shape the app sends are refused before any write, while the
    // shapes the app does send still complete a sign-in.

    it('refuses a code challenge of a megabyte with no write', async () => {
      const env = makeEnv();

      const response = await worker.fetch(
        post('/oauth/state', { state: STATE, code_challenge: 'c'.repeat(1_048_576) }),
        env
      );

      expect(response.status).toBe(400);
      expect(env.OAUTH_RECORDS.object.put).not.toHaveBeenCalled();
    });

    vaultIt('refuses a state longer than 128 characters with no write', async () => {
      const env = makeEnv();

      const response = await worker.fetch(post('/oauth/state', { state: 's'.repeat(129) }), env);

      expect(response.status).toBe(400);
      expect(env.OAUTH_RECORDS.object.put).not.toHaveBeenCalled();
    });

    it('answers 503 and reports a fault when the sign-in records refuse the write', async () => {
      const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      errors.mockClear();
      const env = makeEnv();
      env.OAUTH_RECORDS.object.put.mockRejectedValueOnce(new Error('storage limit reached'));

      const response = await worker.fetch(post('/oauth/state', { state: STATE }), env);

      expect(response.status).toBe(503);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(errors.mock.calls[0][0]))).toEqual({
        kind: 'upstream_failed',
        upstream: 'kv',
        name: 'Error',
      });
    });

    it('completes a sign-in with a 64-character hex state and a 43-character challenge', async () => {
      const env = makeEnv();
      const hexState = 'a1b2c3d4e5f60718'.repeat(4);
      const challenge = await codeChallengeFor(VERIFIER);
      expect(challenge).toHaveLength(43);

      await registerState(env, hexState, challenge);
      const params = await callback(env, hexState);
      const response = await redeem(env, params.get('code')!, VERIFIER);

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        success: true,
        access_token: TOKEN.access_token,
      });
    });

    it('gives a build with no challenge the older redirect for a 64-character hex state', async () => {
      const env = makeEnv();
      const hexState = 'a1b2c3d4e5f60718'.repeat(4);
      await registerState(env, hexState);

      const params = await callback(env, hexState);

      expect(params.get('access_token')).toBe(TOKEN.access_token);
      expect(params.has('code')).toBe(false);
    });
  });

  describe('the rate limit', () => {
    const failingLimiter = () => ({
      limit: jest.fn(async (_options: { key: string }): Promise<{ success: boolean }> => {
        throw new Error('limiter unavailable');
      }),
    });

    const refusingLimiter = () => ({
      limit: jest.fn(async (_options: { key: string }) => ({ success: false })),
    });

    it('lets a valid redemption through when the limiter fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const env = makeEnv();
      const code = await signedInCode(env);
      env.TOKEN_LIMIT = failingLimiter();

      const response = await redeem(env, code, VERIFIER);

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ access_token: TOKEN.access_token });
    });

    it('registers a state when the limiter fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const env = makeEnv();
      env.STATE_LIMIT = failingLimiter();

      const response = await worker.fetch(post('/oauth/state', { state: STATE }), env);

      expect(response.status).toBe(200);
      expect(env.OAUTH_RECORDS.entries.get(`state:${STATE}`)).toBe('valid');
    });

    it('refuses a state the limiter rejects, with no counter read or write', async () => {
      const env = makeEnv();
      env.STATE_LIMIT = refusingLimiter();

      const response = await worker.fetch(post('/oauth/state', { state: STATE }), env);

      expect(response.status).toBe(429);
      expect(env.OAUTH_STATES.get).not.toHaveBeenCalled();
      expect(env.OAUTH_STATES.put).not.toHaveBeenCalled();
    });

    it('keeps a separate budget for redemption, so registering states cannot spend it', async () => {
      const env = makeEnv();
      const code = await signedInCode(env);
      for (let i = 1; i < 10; i++) await registerState(env, `${'r'.repeat(31)}${i}`);

      const eleventh = await worker.fetch(post('/oauth/state', { state: 'q'.repeat(32) }), env);
      const redemption = await redeem(env, code, VERIFIER);

      expect(eleventh.status).toBe(429);
      expect(redemption.status).toBe(200);
    });

    it('refuses the eleventh redemption in a window', async () => {
      const env = makeEnv();
      for (let i = 0; i < 10; i++) await redeem(env, `unknown-${i}`, VERIFIER);

      expect((await redeem(env, 'unknown-10', VERIFIER)).status).toBe(429);
    });
  });

  describe('sign-in records and the key-value write allowance', () => {
    /** A namespace whose writes and deletes fail once `allowance` have been counted. */
    function exhaustibleKv(allowance: number) {
      const kv = memoryKv();
      let spent = 0;
      const spend = () => {
        if (spent >= allowance) throw new Error('KV limit exceeded for the day.');
        spent += 1;
      };
      const put = kv.put.getMockImplementation()!;
      const del = kv.delete.getMockImplementation()!;
      kv.put.mockImplementation(async (key: string, value: string) => {
        spend();
        return put(key, value);
      });
      kv.delete.mockImplementation(async (key: string) => {
        spend();
        return del(key);
      });
      return kv;
    }

    async function junkSignIn(env: ReturnType<typeof makeEnv>, n: number) {
      const state = `junk-${n}-`.padEnd(40, 'j');
      await registerState(env, state, 'c'.repeat(43));
      await callback(env, state);
    }

    it('lets a sign-in finish after a thousand junk sign-ins, touching no key-value write', async () => {
      const env = makeEnv();
      env.OAUTH_STATES = exhaustibleKv(1000);
      env.STATE_LIMIT = windowLimiter(Infinity);
      env.CALLBACK_LIMIT = windowLimiter(Infinity);
      for (let n = 0; n < 1000; n++) await junkSignIn(env, n);

      const code = await signedInCode(env);
      const response = await redeem(env, code, VERIFIER);

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ access_token: TOKEN.access_token });
      expect(env.OAUTH_STATES.put).not.toHaveBeenCalled();
      expect(env.OAUTH_STATES.delete).not.toHaveBeenCalled();
    });

    it('redeems a record an earlier deploy wrote to the key-value namespace', async () => {
      const env = makeEnv();
      env.OAUTH_STATES.entries.set(
        'exchange:old-code',
        JSON.stringify({ challenge: await codeChallengeFor(VERIFIER), code: 'ic-code' })
      );
      env.OAUTH_STATES.entries.set(`state:${STATE}`, 'valid');

      expect((await redeem(env, 'old-code', VERIFIER)).status).toBe(200);
      expect((await redeem(env, 'old-code', VERIFIER)).status).toBe(400);
      expect((await callback(env)).get('access_token')).toBe(TOKEN.access_token);
    });

    it('refuses the eleventh callback in a window from one address', async () => {
      const env = makeEnv();
      env.STATE_LIMIT = windowLimiter(Infinity);
      for (let n = 0; n < 10; n++) await junkSignIn(env, n);

      const response = await worker.fetch(
        new Request(`${BASE}/oauth/callback?code=c&state=${STATE}`),
        env
      );

      expect(response.status).toBe(429);
    });

    it('refuses a state or challenge past its length cap', async () => {
      const env = makeEnv();

      const longState = await worker.fetch(post('/oauth/state', { state: 's'.repeat(257) }), env);
      const longChallenge = await worker.fetch(
        post('/oauth/state', { state: STATE, code_challenge: 'c'.repeat(129) }),
        env
      );

      expect(longState.status).toBe(400);
      expect(longChallenge.status).toBe(400);
      expect(env.OAUTH_RECORDS.entries.size).toBe(0);
    });
  });

  describe('the keys one namespace holds', () => {
    it('gives every key a prefix naming its kind, whatever state the client chooses', async () => {
      const env = makeEnv();
      const hostile = ['dedup.i1.ACTIVITY-UPLOADED.9', 'exchange.xyz'].map(
        (prefix) => `${prefix}${'z'.repeat(32)}`
      );

      for (const state of hostile) await registerState(env, state);

      const keys = [...env.OAUTH_RECORDS.entries.keys()];
      expect(keys).toHaveLength(hostile.length);
      for (const key of keys) expect(key).toMatch(/^state:/);
      for (const state of hostile) expect(env.OAUTH_RECORDS.entries.has(state)).toBe(false);
    });

    it('refuses a state carrying a key separator, with no write', async () => {
      const env = makeEnv();
      const separated = ['dedup:i1:ACTIVITY_UPLOADED:9', 'exchange:xyz'].map(
        (prefix) => `${prefix}${'z'.repeat(32)}`
      );

      for (const state of separated) {
        const response = await worker.fetch(post('/oauth/state', { state }), env);
        expect(response.status).toBe(400);
      }
      expect(env.OAUTH_RECORDS.object.put).not.toHaveBeenCalled();
    });

    it('cannot be used to read a parked exchange as a state', async () => {
      const env = makeEnv();
      const code = await signedInCode(env);

      const params = await callback(env, `exchange:${code}`);

      expect(params.get('error')).toBe('invalid_state');
    });
  });

  describe('a malformed token response', () => {
    it('is logged by its shape, never by its contents', async () => {
      const env = makeEnv();
      await registerState(env);
      const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ access_token: 'leaky-token' }), { status: 200 })
        ) as typeof fetch;

      await worker.fetch(new Request(`${BASE}/oauth/callback?code=c&state=${STATE}`), env);

      expect(JSON.stringify(logged.mock.calls)).not.toContain('leaky-token');
    });
  });

  describe('the webhook', () => {
    const webhook = (env: ReturnType<typeof makeEnv>, secret: unknown) =>
      worker.fetch(post('/webhook/intervals', { secret, events: [] }), env);

    it('accepts its shared secret', async () => {
      expect((await webhook(makeEnv(), 'webhook-secret-value')).status).toBe(200);
    });

    it.each([
      ['a wrong secret of the same length', 'webhook-secret-valuX'],
      ['a secret sharing only its opening', 'webhook-'],
      ['an empty string', ''],
      ['no secret', undefined],
      ['a non-string', { length: 20 }],
    ])('refuses %s', async (_case, secret) => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      expect((await webhook(makeEnv(), secret)).status).toBe(401);
    });

    it('decides through the constant-time comparison, whose verdict it obeys', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const compare = jest.spyOn(secrets, 'secretsMatch').mockResolvedValue(false);

      const refused = await webhook(makeEnv(), 'webhook-secret-value');

      expect(compare).toHaveBeenCalledWith('webhook-secret-value', 'webhook-secret-value');
      expect(refused.status).toBe(401);
    });
  });

  describe('oauth code exchange', () => {
    // Scenario: sign-in redirected back to the app as
    // `veloq://oauth/callback?access_token=...`. Android's `singleTask` launch mode
    // hands that URL to any installed app that registers the `veloq` scheme, so a
    // second app on the device read the intervals.icu bearer token on every
    // sign-in.
    //
    // Expected behaviour: the redirect carries a one-time code and nothing else
    // worth having, and the code is redeemed over HTTPS by whoever can produce the
    // verifier its challenge was made from. A stolen code is useless on its own.

    const VERIFIER = 'a'.repeat(43);

    describe('the code challenge', () => {
      it('is the value RFC 7636 gives for its own worked example', async () => {
        await expect(codeChallengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).resolves.toBe(
          'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
        );
      });
    });

    describe('redeeming a code', () => {
      it('accepts the verifier the challenge was made from', async () => {
        await expect(verifierMatches(VERIFIER, await codeChallengeFor(VERIFIER))).resolves.toBe(
          true
        );
      });

      it('refuses any other verifier, which is what a stolen code is left with', async () => {
        await expect(
          verifierMatches('b'.repeat(43), await codeChallengeFor(VERIFIER))
        ).resolves.toBe(false);
      });

      it('refuses what is not a string, which an absent field parses to', async () => {
        const challenge = await codeChallengeFor(VERIFIER);
        await expect(verifierMatches(undefined, challenge)).resolves.toBe(false);
        await expect(verifierMatches(null, challenge)).resolves.toBe(false);
        await expect(verifierMatches({ length: 43 }, challenge)).resolves.toBe(false);
      });

      it('refuses an absent or empty challenge rather than hashing against one', async () => {
        await expect(verifierMatches(VERIFIER, undefined)).resolves.toBe(false);
        await expect(verifierMatches(VERIFIER, '')).resolves.toBe(false);
      });
    });
  });
});

describe('oauthProxyKeys', () => {
  describe('oauth state key namespace', () => {
    // Scenario: one KV namespace holds three kinds of key. The rate limiter writes
    // `rate:<ip>`, the webhook dedupe writes `dedup:<athlete>:<type>:<id>` and the
    // PKCE exchange writes `exchange:<code>`, but the OAuth `state` was stored
    // under the raw client-supplied string. A client choosing its own state can
    // therefore write or read either of the other two.
    //
    // Expected behaviour: every key in the namespace carries a prefix that says
    // what it is, the state included, so no client-supplied value can name
    // another kind of key.

    describe('the OAuth state key', () => {
      it('carries a prefix of its own', () => {
        expect(stateKey('abc')).toBe('state:abc');
      });

      it('cannot be made to name a rate-limit, dedupe or exchange key', () => {
        expect(stateKey('rate:1.2.3.4')).toBe('state:rate:1.2.3.4');
        expect(stateKey('dedup:i1:ACTIVITY:9')).toBe('state:dedup:i1:ACTIVITY:9');
        expect(stateKey('exchange:xyz')).toBe('state:exchange:xyz');
      });
    });
  });

  describe('webhook dedupe timestamp', () => {
    // Scenario: wellness, fitness and sport-settings events carry no activity, so
    // a key built from athlete, type and activity alone is the same for every such
    // event in the dedupe window. A weight entry at 07:00 and an HRV entry at
    // 07:03 then read as one event delivered twice, and the second sends no push.
    //
    // Expected behaviour: the event timestamp is part of the key, so two distinct
    // events differ while a re-delivery of one event still matches itself.

    describe('the webhook dedupe key', () => {
      it('separates two events of one type with no activity', () => {
        const weight = dedupeKey('i123', 'WELLNESS_UPDATED', undefined, '2026-10-10T07:00:00Z');
        const hrv = dedupeKey('i123', 'WELLNESS_UPDATED', undefined, '2026-10-10T07:03:00Z');
        expect(weight).not.toBe(hrv);
      });

      it('separates two analyses of one activity', () => {
        const first = dedupeKey('i123', 'ACTIVITY_ANALYZED', '9001', '2026-10-10T07:00:00Z');
        const second = dedupeKey('i123', 'ACTIVITY_ANALYZED', '9001', '2026-10-10T07:02:00Z');
        expect(first).not.toBe(second);
      });

      it('matches a re-delivery of the same event', () => {
        const delivered = dedupeKey('i123', 'ACTIVITY_UPLOADED', '9001', '2026-10-10T07:00:00Z');
        const redelivered = dedupeKey('i123', 'ACTIVITY_UPLOADED', '9001', '2026-10-10T07:00:00Z');
        expect(redelivered).toBe(delivered);
      });
    });
  });
});

/**
 * Scenario: the webhook endpoint is a public route and it compared the shared
 * secret with `!==`, which returns as soon as two characters differ. How long
 * the comparison takes then says how much of a guess was right.
 *
 * Expected behaviour: the comparison takes the same path whatever the input,
 * and refuses anything that is not a matching string. A timing measurement is
 * not the test here: it would measure the machine rather than the code.
 */

describe('comparing the webhook secret', () => {
  it('accepts the secret itself', async () => {
    await expect(secretsMatch(SECRET, SECRET)).resolves.toBe(true);
  });

  it('refuses a wrong secret of the same length', async () => {
    const wrong = `${SECRET.slice(0, -1)}X`;
    expect(wrong).toHaveLength(SECRET.length);
    await expect(secretsMatch(wrong, SECRET)).resolves.toBe(false);
  });

  it('refuses an empty string, which an absent field parses to', async () => {
    await expect(secretsMatch('', SECRET)).resolves.toBe(false);
  });

  it('refuses what is not a string at all', async () => {
    await expect(secretsMatch(undefined, SECRET)).resolves.toBe(false);
    await expect(secretsMatch(null, SECRET)).resolves.toBe(false);
    await expect(secretsMatch({ length: 38 }, SECRET)).resolves.toBe(false);
  });
});
