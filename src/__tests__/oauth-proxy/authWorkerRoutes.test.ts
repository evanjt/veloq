import { buildPushMessages } from '../../../oauth-proxy/src/pushMessages';
import { stateKey } from '../../../oauth-proxy/src/keys';

const workerModule = require('../../../oauth-proxy/src/worker');

const worker: { fetch(request: Request, env: unknown): Promise<Response> } = workerModule.default;

const BASE = 'https://auth.veloq.fit';

const ROOM = 'Zm9vYmFyYmF6cXV4cXV1eHh5';

const WAKE = 'd2FrZWlkZm9yYWxpbmtvbmVz';

const ADDRESS = '203.0.113.7';

const PAGE = 'https://veloq.fit';

function env() {
  const rooms: string[] = [];
  const wakes: string[] = [];
  const unused = {
    get: async () => null,
    put: async () => undefined,
    delete: async () => undefined,
  };
  return {
    rooms,
    wakes,
    INTERVALS_CLIENT_ID: 'client',
    INTERVALS_CLIENT_SECRET: 'secret',
    OAUTH_STATES: unused,
    DEVICE_TOKENS: unused,
    LINK_LIMIT: { limit: async () => ({ success: true }) },
    STATE_LIMIT: { limit: async () => ({ success: true }) },
    TOKEN_LIMIT: { limit: async () => ({ success: true }) },
    REGISTER_LIMIT: { limit: async () => ({ success: true }) },
    UNREGISTER_LIMIT: { limit: async () => ({ success: true }) },
    ROOMS: {
      idFromName: (name: string) => name,
      get: (id: string) => ({
        fetch: async () => {
          rooms.push(id);
          return new Response('room');
        },
      }),
    },
    WAKES: {
      idFromName: (name: string) => name,
      get: (id: string) => ({
        fetch: async () => {
          wakes.push(id);
          return new Response(null, { status: 204 });
        },
      }),
    },
  };
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`${BASE}${path}`, {
    ...init,
    headers: { 'CF-Connecting-IP': ADDRESS, ...(init.headers as Record<string, string>) },
  });
}

const workerGeocoderConfig = require('../../../oauth-proxy/src/worker').default as {
  fetch: (request: Request, env: unknown) => Promise<Response>;
};

const requestGeocoderConfig = new Request('https://auth.example/geocoder');

describe('authWorkerRoutes', () => {
  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: one worker answers the whole auth host, the sign-in and push
   * routes and the link's room and wake routes under `/link/`.
   *
   * Expected behaviour: a link path reaches the link handler before the
   * worker's refusal of every `OPTIONS`, so the connect page's wake preflight is
   * answered for its own origin and a room request reaches its room; every other
   * path is routed as before. The worker imports `cloudflare:workers`, which the
   * Jest config maps to a stand-in.
   */

  describe('authWorkerRoutes', () => {
    describe('auth worker routes', () => {
      it('passes an admitted room request to its room', async () => {
        const bindings = env();
        const response = await worker.fetch(request(`/link/${ROOM}`), bindings);
        expect(response.status).toBe(200);
        expect(bindings.rooms).toEqual([ROOM]);
      });

      it("answers the page's wake preflight for the page's origin", async () => {
        const response = await worker.fetch(
          request(`/link/wake/${WAKE}`, {
            method: 'OPTIONS',
            headers: { Origin: PAGE, 'Access-Control-Request-Method': 'POST' },
          }),
          env()
        );
        expect(response.status).toBe(204);
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe(PAGE);
        expect(response.headers.get('Access-Control-Allow-Methods')).toBe('POST');
      });

      it("passes a wake to the link's wake record", async () => {
        const bindings = env();
        const response = await worker.fetch(
          request(`/link/wake/${WAKE}`, { method: 'POST', headers: { Origin: PAGE }, body: '{}' }),
          bindings
        );
        expect(response.status).toBe(204);
        expect(bindings.wakes).toEqual([WAKE]);
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe(PAGE);
      });

      it('still refuses an OPTIONS request outside the link routes', async () => {
        const response = await worker.fetch(request('/oauth/state', { method: 'OPTIONS' }), env());
        expect(response.status).toBe(405);
      });

      it('still answers the health check', async () => {
        const response = await worker.fetch(request('/health'), env());
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('OK');
      });

      it('answers an unknown link path as not found without reaching a room', async () => {
        const bindings = env();
        const response = await worker.fetch(request('/link/short'), bindings);
        expect(response.status).toBe(404);
        expect(bindings.rooms).toEqual([]);
      });
    });

    describe('auth worker faults', () => {
      const worker = require('../../../oauth-proxy/src/worker').default as {
        fetch: (request: Request, env: unknown) => Promise<Response>;
      };

      /**
       * Scenario: the auth worker reports a push refusal and a refused OAuth
       * callback while its requests carry an athlete id, a push token and an OAuth
       * state.
       * Expected behaviour: each fault is one JSON line naming its kind and code,
       * and no line holds Expo's free text, an id, a token or any part of a state.
       */

      const ATHLETE = 'i48213';
      const TOKEN = 'ExponentPushToken[abc]';
      const STATE = 'Zq7Lm2Xv9RkP4TnW';

      const store = (initial: Record<string, string> = {}) => {
        const values = new Map(Object.entries(initial));
        return {
          values,
          get: jest.fn(async (key: string, type?: string) => {
            const value = values.get(key);
            if (value === undefined) return null;
            return type === 'json' ? JSON.parse(value) : value;
          }),
          put: jest.fn(async (key: string, value: string) => {
            values.set(key, value);
          }),
          delete: jest.fn(async (key: string) => {
            values.delete(key);
          }),
          list: jest.fn(async () => ({ keys: [], list_complete: true })),
        };
      };

      function written(spies: jest.SpyInstance[]): string[] {
        return spies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));
      }

      describe('auth worker faults', () => {
        const originalFetch = global.fetch;
        let spies: jest.SpyInstance[];

        beforeEach(() => {
          spies = (['error', 'log', 'warn', 'info', 'debug'] as const).map((method) =>
            jest
              .spyOn(console, method)
              .mockImplementation(() => {})
              .mockClear()
          );
        });

        afterEach(() => {
          global.fetch = originalFetch;
          jest.restoreAllMocks();
        });

        it('reports a refused ticket as one line of kind and code with no user data', async () => {
          global.fetch = jest.fn(
            async () =>
              new Response(
                JSON.stringify({
                  data: {
                    status: 'error',
                    message: `${TOKEN} in athlete ${ATHLETE} refused`,
                    details: { error: 'InvalidCredentials' },
                  },
                })
              )
          ) as typeof fetch;
          const env = {
            WEBHOOK_SECRET: 'test-secret',
            OAUTH_STATES: store(),
            DEVICE_TOKENS: store({
              [`athlete:${ATHLETE}`]: JSON.stringify([
                { token: TOKEN, platform: 'android', registeredAt: '2026-09-01', legacy: false },
              ]),
            }),
          };

          const response = await worker.fetch(
            new Request('https://auth.veloq.fit/webhook/intervals', {
              method: 'POST',
              body: JSON.stringify({
                secret: 'test-secret',
                events: [
                  { athlete_id: ATHLETE, type: 'ACTIVITY_UPLOADED', activity: { id: 'ride-9' } },
                ],
              }),
            }),
            env
          );

          expect(response.status).toBe(200);
          const lines = written(spies);
          expect(lines).toHaveLength(1);
          expect(JSON.parse(lines[0])).toMatchObject({
            kind: 'push_refused',
            code: 'InvalidCredentials',
          });
          for (const secret of ['ExponentPushToken', 'abc', 'i123', ATHLETE]) {
            expect(lines[0]).not.toContain(secret);
          }
        });

        it('reports an unknown state without any character of it', async () => {
          const env = { OAUTH_STATES: store(), DEVICE_TOKENS: store() };

          await worker.fetch(
            new Request(`https://auth.veloq.fit/oauth/callback?code=c0de&state=${STATE}`),
            env
          );

          const lines = written(spies);
          expect(lines).toHaveLength(1);
          expect(JSON.parse(lines[0])).toMatchObject({
            kind: 'oauth_refused',
            code: 'unknown_state',
          });
          expect(lines[0]).not.toContain(STATE.slice(0, 2));
        });

        it('reports a failed upstream exchange without the body it answered with', async () => {
          const env = {
            OAUTH_STATES: store({ [`state:${STATE}`]: 'valid' }),
            DEVICE_TOKENS: store(),
          };
          global.fetch = jest.fn(
            async () => new Response('secret-detail-from-upstream', { status: 400 })
          ) as typeof fetch;

          await worker.fetch(
            new Request(`https://auth.veloq.fit/oauth/callback?code=c0de&state=${STATE}`),
            env
          );

          const lines = written(spies);
          expect(lines.join('\n')).not.toContain('secret-detail');
          for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
        });
      });
    });

    describe('device token ownership', () => {
      const worker = require('../../../oauth-proxy/src/worker').default as {
        fetch: (request: Request, env: unknown) => Promise<Response>;
      };

      const PUSH_TOKEN = 'ExponentPushToken[shared-phone]';
      const originalFetch = global.fetch;

      function memoryKv() {
        const entries = new Map<string, string>();
        const expiries = new Map<string, number>();
        return {
          entries,
          get: jest.fn(async (key: string, format?: string) => {
            if ((expiries.get(key) ?? Infinity) <= Date.now()) {
              entries.delete(key);
              expiries.delete(key);
            }
            const value = entries.get(key) ?? null;
            return format === 'json' && value ? JSON.parse(value) : value;
          }),
          put: jest.fn(async (key: string, value: string, options?: { expirationTtl?: number }) => {
            entries.set(key, value);
            if (options?.expirationTtl)
              expiries.set(key, Date.now() + options.expirationTtl * 1000);
            else expiries.delete(key);
          }),
          delete: jest.fn(async (key: string) => {
            entries.delete(key);
          }),
        };
      }

      function makeEnv() {
        const tokens = memoryKv();
        global.fetch = jest.fn(async (_url, init) => {
          const authorization = (init?.headers as { Authorization: string }).Authorization;
          return new Response(JSON.stringify({ id: authorization.slice('Bearer '.length) }));
        }) as typeof fetch;
        const allow = { limit: async () => ({ success: true }) };
        return {
          DEVICE_TOKENS: tokens,
          OAUTH_STATES: {},
          REGISTER_LIMIT: allow,
          UNREGISTER_LIMIT: allow,
        };
      }

      function deviceRequest(athleteId: string, method: 'POST' | 'DELETE', token = PUSH_TOKEN) {
        const path = method === 'POST' ? 'register' : 'unregister';
        return new Request(`https://auth.veloq.fit/devices/${path}`, {
          method,
          headers: { Authorization: `Bearer ${athleteId}` },
          body: JSON.stringify({ athleteId, token, platform: 'android' }),
        });
      }

      describe('device token ownership', () => {
        afterEach(() => {
          global.fetch = originalFetch;
          jest.restoreAllMocks();
        });

        it('moves a shared token to the athlete who registers it next', async () => {
          const env = makeEnv();
          const tokens = env.DEVICE_TOKENS;
          expect((await worker.fetch(deviceRequest('i101', 'POST'), env)).status).toBe(200);
          expect((await worker.fetch(deviceRequest('i202', 'POST'), env)).status).toBe(200);
          expect(JSON.parse(tokens.entries.get('athlete:i101') ?? '[]')).toEqual([]);
          expect(JSON.parse(tokens.entries.get('athlete:i202') ?? '[]')).toEqual([
            expect.objectContaining({ token: PUSH_TOKEN }),
          ]);
          expect(tokens.entries.get(`token:${PUSH_TOKEN}`)).toBe('i202');
        });

        it('keeps the new owner when the previous athlete unregisters late', async () => {
          const env = makeEnv();
          const tokens = env.DEVICE_TOKENS;
          await worker.fetch(deviceRequest('i101', 'POST'), env);
          await worker.fetch(deviceRequest('i202', 'POST'), env);

          expect((await worker.fetch(deviceRequest('i101', 'DELETE'), env)).status).toBe(200);
          expect(tokens.entries.get(`token:${PUSH_TOKEN}`)).toBe('i202');
          expect(JSON.parse(tokens.entries.get('athlete:i202') ?? '[]')).toEqual([
            expect.objectContaining({ token: PUSH_TOKEN }),
          ]);
        });

        it('clears the owner index when the owning athlete unregisters', async () => {
          const env = makeEnv();
          const tokens = env.DEVICE_TOKENS;
          await worker.fetch(deviceRequest('i101', 'POST'), env);

          expect((await worker.fetch(deviceRequest('i101', 'DELETE'), env)).status).toBe(200);
          expect(tokens.entries.has(`token:${PUSH_TOKEN}`)).toBe(false);
          expect(tokens.entries.has('athlete:i101')).toBe(false);
        });

        it('clears the owner index when the athlete token cap drops a device', async () => {
          const env = makeEnv();
          const tokens = env.DEVICE_TOKENS;
          for (let index = 0; index < 11; index++) {
            const token = `ExponentPushToken[phone-${index}]`;
            expect((await worker.fetch(deviceRequest('i101', 'POST', token), env)).status).toBe(
              200
            );
          }

          expect(tokens.entries.has('token:ExponentPushToken[phone-0]')).toBe(false);
          expect(JSON.parse(tokens.entries.get('athlete:i101') ?? '[]')).toHaveLength(10);
        });
      });

      describe('device token age', () => {
        const DAY_MS = 24 * 60 * 60 * 1000;
        const START = Date.UTC(2026, 0, 1);
        const NEWER_TOKEN = 'ExponentPushToken[second-phone]';

        beforeEach(() => {
          jest.useFakeTimers({ now: START });
        });

        afterEach(() => {
          jest.useRealTimers();
          global.fetch = originalFetch;
          jest.restoreAllMocks();
        });

        function atDay(day: number) {
          jest.setSystemTime(START + day * DAY_MS);
        }

        function uploadEvent(athleteId: string) {
          return new Request('https://auth.veloq.fit/webhook/intervals', {
            method: 'POST',
            body: JSON.stringify({
              secret: 'hook-secret',
              skip_dedupe: true,
              events: [
                { athlete_id: athleteId, type: 'ACTIVITY_UPLOADED', activity: { id: 'a1' } },
              ],
            }),
          });
        }

        async function pushedTokens(env: ReturnType<typeof makeEnv>, athleteId: string) {
          const sent: string[] = [];
          const deviceFetch = global.fetch;
          global.fetch = jest.fn(async (url, init) => {
            if (String(url).includes('exp.host')) {
              const messages = [JSON.parse(String(init?.body))].flat() as { to: string }[];
              for (const message of messages) sent.push(message.to);
              return new Response(JSON.stringify({ data: { status: 'ok' } }));
            }
            return deviceFetch(url, init);
          }) as typeof fetch;
          const response = await worker.fetch(uploadEvent(athleteId), {
            ...env,
            WEBHOOK_SECRET: 'hook-secret',
          });
          expect(response.status).toBe(200);
          return new Set(sent);
        }

        it('sends nothing to a token whose registration is older than the lifetime', async () => {
          const env = makeEnv();
          await worker.fetch(deviceRequest('i101', 'POST'), env);
          atDay(25);
          await worker.fetch(deviceRequest('i101', 'POST', NEWER_TOKEN), env);
          atDay(31);

          expect(await pushedTokens(env, 'i101')).toEqual(new Set([NEWER_TOKEN]));
        });

        it('drops a lapsed token from its row when another athlete registers it', async () => {
          const env = makeEnv();
          const tokens = env.DEVICE_TOKENS;
          await worker.fetch(deviceRequest('i101', 'POST'), env);
          atDay(25);
          await worker.fetch(deviceRequest('i101', 'POST', NEWER_TOKEN), env);
          atDay(31);
          await worker.fetch(deviceRequest('i202', 'POST'), env);

          expect(await pushedTokens(env, 'i101')).toEqual(new Set([NEWER_TOKEN]));
          expect(await pushedTokens(env, 'i202')).toEqual(new Set([PUSH_TOKEN]));

          atDay(32);
          await worker.fetch(deviceRequest('i101', 'POST', NEWER_TOKEN), env);
          const row = JSON.parse(tokens.entries.get('athlete:i101') ?? '[]') as { token: string }[];
          expect(row.map((entry) => entry.token)).toEqual([NEWER_TOKEN]);
        });

        it('keeps a token registered within the lifetime', async () => {
          const env = makeEnv();
          await worker.fetch(deviceRequest('i101', 'POST'), env);
          atDay(29);

          expect(await pushedTokens(env, 'i101')).toEqual(new Set([PUSH_TOKEN]));
        });
      });
    });

    describe('one push sender', () => {
      // Scenario: Expo refuses every send for a revoked platform credential, once on
      // the wake path and once on the webhook path.
      // Expected behaviour: each path reports one `push_refused` fault of the same
      // shape, differing only in its `path`.

      const worker = require('../../../oauth-proxy/src/worker') as {
        default: { fetch: (request: Request, env: unknown) => Promise<Response> };
        LinkWake: new (
          ctx: unknown,
          env: unknown
        ) => { fetch(request: Request): Promise<Response> };
      };
      const vectors =
        require('../../../modules/veloqrs/rust/veloqrs/examples/link/vectors.json') as {
          outputs: { wake: { at: number; id: string; keyHex: string; quietProofHex: string } };
        };
      const VECTOR = vectors.outputs.wake;

      const TOKEN = 'ExponentPushToken[abc]';
      const ATHLETE = 'i48213';

      const kv = (initial: Record<string, string> = {}) => {
        const values = new Map(Object.entries(initial));
        return {
          get: async (key: string, type?: string) => {
            const value = values.get(key);
            if (value === undefined) return null;
            return type === 'json' ? JSON.parse(value) : value;
          },
          put: async (key: string, value: string) => void values.set(key, value),
          delete: async (key: string) => void values.delete(key),
          list: async () => ({ keys: [], list_complete: true }),
        };
      };

      function wakeNamespace() {
        const data = new Map<string, unknown>();
        const storage = {
          get: async (key: string) => data.get(key),
          put: async (key: string, value: unknown) => void data.set(key, value),
          deleteAll: async () => data.clear(),
          setAlarm: async () => {},
        };
        const room = new worker.LinkWake({ storage }, {});
        return { idFromName: (name: string) => name, get: () => room };
      }

      describe('one push sender', () => {
        const originalFetch = global.fetch;
        let spies: jest.SpyInstance[];

        beforeEach(() => {
          jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] });
          jest.setSystemTime(VECTOR.at * 1000);
          spies = (['error', 'log', 'warn', 'info', 'debug'] as const).map((method) =>
            jest
              .spyOn(console, method)
              .mockImplementation(() => {})
              .mockClear()
          );
          global.fetch = jest.fn(
            async () =>
              new Response(
                JSON.stringify({
                  data: { status: 'error', details: { error: 'InvalidCredentials' } },
                })
              )
          ) as typeof fetch;
        });

        afterEach(() => {
          global.fetch = originalFetch;
          jest.useRealTimers();
          jest.restoreAllMocks();
        });

        const faults = () =>
          spies
            .flatMap((spy) => spy.mock.calls.map((call) => String(call[0])))
            .map((line) => JSON.parse(line) as Record<string, unknown>);

        it('reports a refused wake and a refused webhook push in one shape', async () => {
          const WAKES = wakeNamespace();
          const link = {
            WAKES,
            ROOMS: WAKES,
            LINK_LIMIT: { limit: async () => ({ success: true }) },
          };
          const wakeUrl = `https://auth.veloq.fit/link/wake/${VECTOR.id}`;
          const headers = { Origin: 'https://veloq.fit', 'CF-Connecting-IP': '203.0.113.7' };
          const put = await worker.default.fetch(
            new Request(wakeUrl, {
              method: 'PUT',
              headers,
              body: JSON.stringify({
                key: VECTOR.keyHex,
                token: TOKEN,
                platform: 'android',
                expires: VECTOR.at + 3600,
              }),
            }),
            link
          );
          expect(put.status).toBe(204);
          await worker.default.fetch(
            new Request(wakeUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify({ at: VECTOR.at, kind: 'quiet', proof: VECTOR.quietProofHex }),
            }),
            link
          );

          await worker.default.fetch(
            new Request('https://auth.veloq.fit/webhook/intervals', {
              method: 'POST',
              body: JSON.stringify({
                secret: 'test-secret',
                events: [
                  { athlete_id: ATHLETE, type: 'ACTIVITY_UPLOADED', activity: { id: 'ride-9' } },
                ],
              }),
            }),
            {
              WEBHOOK_SECRET: 'test-secret',
              OAUTH_STATES: kv(),
              DEVICE_TOKENS: kv({
                [`athlete:${ATHLETE}`]: JSON.stringify([
                  { token: TOKEN, platform: 'android', registeredAt: '2026-09-01', legacy: false },
                ]),
              }),
            }
          );

          const refused = faults();
          expect(refused).toEqual([
            {
              kind: 'push_refused',
              stage: 'ticket',
              path: 'wake',
              code: 'InvalidCredentials',
              platform: 'android',
              legacy: false,
            },
            {
              kind: 'push_refused',
              stage: 'ticket',
              path: 'webhook',
              code: 'InvalidCredentials',
              platform: 'android',
              legacy: false,
            },
          ]);
        });
      });
    });

    describe('push refusal record', () => {
      const worker = require('../../../oauth-proxy/src/worker').default as {
        fetch: (request: Request, env: unknown) => Promise<Response>;
        scheduled: (controller: unknown, env: unknown, ctx?: unknown) => Promise<void>;
      };

      /**
       * Scenario: Expo refuses a push for a reason other than an unregistered
       * device, such as a missing platform credential, either on the ticket it
       * answers the send with or on the receipt it hands over later.
       * Expected behaviour: every refusal is reported as one JSON line with its
       * code, stage, platform and legacy flag, never Expo's message, the token or the
       * athlete; a sent ticket is kept so
       * a scheduled run reads its receipt; a receipt naming an unregistered device
       * prunes the token; a receipt fetch that fails leaves the tickets for the next
       * run.
       */

      const ATHLETE = 'i40417';
      const TOKEN = 'ExponentPushToken[quarryLantern77]';
      const SECOND_TOKEN = 'ExponentPushToken[harbourKite12]';

      interface Stored {
        value: string;
        metadata?: unknown;
      }

      function memoryStore(initial: Record<string, string> = {}) {
        const values = new Map<string, Stored>(
          Object.entries(initial).map(([key, value]) => [key, { value }])
        );
        return {
          values,
          get: jest.fn(async (key: string, type?: string) => {
            const entry = values.get(key);
            if (!entry) return null;
            return type === 'json' ? JSON.parse(entry.value) : entry.value;
          }),
          put: jest.fn(async (key: string, value: string, options?: { metadata?: unknown }) => {
            values.set(key, { value, metadata: options?.metadata });
          }),
          delete: jest.fn(async (key: string) => {
            values.delete(key);
          }),
          list: jest.fn(async ({ prefix = '' }: { prefix?: string } = {}) => ({
            keys: [...values.entries()]
              .filter(([key]) => key.startsWith(prefix))
              .map(([name, entry]) => ({ name, metadata: entry.metadata })),
            list_complete: true,
          })),
        };
      }

      const device = (token: string, platform: 'ios' | 'android', legacy = false) => ({
        token,
        platform,
        registeredAt: '2026-09-01',
        legacy,
      });

      function environment(devices: ReturnType<typeof device>[]) {
        return {
          WEBHOOK_SECRET: 'test-secret',
          OAUTH_STATES: memoryStore(),
          DEVICE_TOKENS: memoryStore({
            [`athlete:${ATHLETE}`]: JSON.stringify(devices),
            ...Object.fromEntries(devices.map((d) => [`token:${d.token}`, ATHLETE])),
          }),
        };
      }

      function delivery() {
        return new Request('https://auth.veloq.fit/webhook/intervals', {
          method: 'POST',
          body: JSON.stringify({
            secret: 'test-secret',
            events: [
              { athlete_id: ATHLETE, type: 'ACTIVITY_UPLOADED', activity: { id: 'ride-310' } },
            ],
          }),
        });
      }

      function logged(spy: jest.SpyInstance): string {
        return spy.mock.calls
          .map((call) => call.map((part: unknown) => JSON.stringify(part)).join(' '))
          .join('\n');
      }

      function refusals(spy: jest.SpyInstance) {
        return spy.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
      }

      const storedTokens = (env: ReturnType<typeof environment>) =>
        env.DEVICE_TOKENS.values.get(`athlete:${ATHLETE}`)?.value ?? '';

      const receiptKeys = (env: ReturnType<typeof environment>) =>
        [...env.DEVICE_TOKENS.values.keys()].filter((key) => key.startsWith('receipt:'));

      describe('Expo push refusals', () => {
        const originalFetch = global.fetch;
        let errors: jest.SpyInstance;
        let logs: jest.SpyInstance;

        beforeEach(() => {
          errors = jest
            .spyOn(console, 'error')
            .mockImplementation(() => {})
            .mockClear();
          logs = jest
            .spyOn(console, 'log')
            .mockImplementation(() => {})
            .mockClear();
        });

        afterEach(() => {
          global.fetch = originalFetch;
          jest.restoreAllMocks();
        });

        it('logs a refused ticket with its code and platform and no token or athlete', async () => {
          global.fetch = jest.fn(
            async () =>
              new Response(
                JSON.stringify({
                  data: {
                    status: 'error',
                    message: `Unable to retrieve the FCM server key for the recipient's app. "${TOKEN}" was refused.`,
                    details: { error: 'InvalidCredentials' },
                  },
                }),
                { status: 200 }
              )
          ) as typeof fetch;
          const env = environment([device(TOKEN, 'android')]);

          const response = await worker.fetch(delivery(), env);

          expect(response.status).toBe(200);
          const [refusal] = refusals(errors);
          expect(refusal).toMatchObject({
            kind: 'push_refused',
            stage: 'ticket',
            code: 'InvalidCredentials',
            platform: 'android',
            legacy: false,
          });
          expect(refusal).not.toHaveProperty('message');
          expect(logged(errors)).not.toContain('FCM server key');
          const everything = `${logged(errors)}\n${logged(logs)}`;
          expect(everything).not.toContain('quarryLantern77');
          expect(everything).not.toContain(ATHLETE);
          expect(storedTokens(env)).toContain(TOKEN);
        });

        it('logs a refused request answered with an error status without the token', async () => {
          global.fetch = jest.fn(
            async () =>
              new Response(
                JSON.stringify({
                  errors: [{ code: 'VALIDATION_ERROR', message: `"${TOKEN}" is not valid` }],
                }),
                {
                  status: 400,
                }
              )
          ) as typeof fetch;
          const env = environment([device(TOKEN, 'ios', true)]);

          await worker.fetch(delivery(), env);

          expect(refusals(errors)[0]).toMatchObject({ kind: 'push_failed', status: 400 });
          expect(logged(errors)).not.toContain('VALIDATION_ERROR');
          expect(`${logged(errors)}\n${logged(logs)}`).not.toContain('quarryLantern77');
        });

        it('keeps each accepted ticket with its platform for the receipt check', async () => {
          let n = 0;
          global.fetch = jest.fn(async () => {
            n += 1;
            return new Response(JSON.stringify({ data: { status: 'ok', id: `ticket-${n}` } }), {
              status: 200,
            });
          }) as typeof fetch;
          const env = environment([device(TOKEN, 'ios')]);

          await worker.fetch(delivery(), env);

          expect(receiptKeys(env).sort()).toEqual(['receipt:ticket-1', 'receipt:ticket-2']);
          const kept = env.DEVICE_TOKENS.values.get('receipt:ticket-1')!;
          expect(kept.metadata).toMatchObject({ platform: 'ios', legacy: false });
          const put = env.DEVICE_TOKENS.put.mock.calls.find(([key]) => key === 'receipt:ticket-1')!;
          expect(put[2]).toEqual(expect.objectContaining({ expirationTtl: expect.any(Number) }));
        });

        describe('the scheduled receipt check', () => {
          function withTickets(env: ReturnType<typeof environment>) {
            const keep = (id: string, token: string, platform: string) =>
              env.DEVICE_TOKENS.values.set(`receipt:${id}`, {
                value: '',
                metadata: { athleteId: ATHLETE, token, platform, legacy: false },
              });
            keep('ticket-apns', TOKEN, 'ios');
            keep('ticket-gone', SECOND_TOKEN, 'android');
            keep('ticket-pending', TOKEN, 'ios');
            keep('ticket-fine', SECOND_TOKEN, 'android');
          }

          it('logs each receipt error, prunes an unregistered device and keeps a receipt not yet ready', async () => {
            const env = environment([device(TOKEN, 'ios'), device(SECOND_TOKEN, 'android')]);
            withTickets(env);
            const asked: string[][] = [];
            global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
              expect(String(input)).toBe('https://exp.host/--/api/v2/push/getReceipts');
              asked.push((JSON.parse(String(init?.body)) as { ids: string[] }).ids);
              return new Response(
                JSON.stringify({
                  data: {
                    'ticket-apns': {
                      status: 'error',
                      message: `The APNs key for "${TOKEN}" was revoked.`,
                      details: { error: 'InvalidProviderToken' },
                    },
                    'ticket-gone': {
                      status: 'error',
                      message: `"${SECOND_TOKEN}" is not a registered push notification recipient`,
                      details: { error: 'DeviceNotRegistered' },
                    },
                    'ticket-fine': { status: 'ok' },
                  },
                }),
                { status: 200 }
              );
            }) as typeof fetch;

            await worker.scheduled({}, env);

            expect(asked.flat().sort()).toEqual([
              'ticket-apns',
              'ticket-fine',
              'ticket-gone',
              'ticket-pending',
            ]);
            expect(refusals(errors)).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  stage: 'receipt',
                  code: 'InvalidProviderToken',
                  platform: 'ios',
                  legacy: false,
                }),
                expect.objectContaining({
                  stage: 'receipt',
                  code: 'DeviceNotRegistered',
                  platform: 'android',
                }),
              ])
            );
            const everything = `${logged(errors)}\n${logged(logs)}`;
            expect(everything).not.toContain('quarryLantern77');
            expect(everything).not.toContain('harbourKite12');
            expect(everything).not.toContain(ATHLETE);
            expect(storedTokens(env)).toContain(TOKEN);
            expect(storedTokens(env)).not.toContain(SECOND_TOKEN);
            expect(env.DEVICE_TOKENS.values.has(`token:${SECOND_TOKEN}`)).toBe(false);
            expect(receiptKeys(env)).toEqual(['receipt:ticket-pending']);
          });

          it('leaves every ticket for the next run when the receipt fetch fails', async () => {
            const env = environment([device(TOKEN, 'ios'), device(SECOND_TOKEN, 'android')]);
            withTickets(env);
            global.fetch = jest.fn(async () => {
              throw new Error('network down');
            }) as typeof fetch;

            await worker.scheduled({}, env);

            expect(receiptKeys(env)).toHaveLength(4);
            expect(storedTokens(env)).toContain(SECOND_TOKEN);
          });

          it('leaves every ticket for the next run when Expo answers with an error status', async () => {
            const env = environment([device(TOKEN, 'ios'), device(SECOND_TOKEN, 'android')]);
            withTickets(env);
            global.fetch = jest.fn(
              async () => new Response('busy', { status: 503 })
            ) as typeof fetch;

            await worker.scheduled({}, env);

            expect(receiptKeys(env)).toHaveLength(4);
          });

          vaultIt('asks Expo nothing when no ticket is waiting', async () => {
            const env = environment([device(TOKEN, 'ios')]);
            global.fetch = jest.fn() as unknown as typeof fetch;

            await worker.scheduled({}, env);

            expect(global.fetch).not.toHaveBeenCalled();
          });
        });
      });
    });

    describe('webhook dedupe on failure', () => {
      const worker = require('../../../oauth-proxy/src/worker').default as {
        fetch: (request: Request, env: unknown) => Promise<Response>;
      };

      /**
       * Scenario: a transient store error fails one event of a webhook delivery
       * before its push is sent, and the sender delivers the same body again.
       * Expected behaviour: the first delivery answers 500, the events that did
       * succeed are pushed once, and the redelivery pushes the failed event.
       */

      const device = (name: string) => ({
        token: `ExponentPushToken[${name}]`,
        platform: 'android',
        registeredAt: '2026-09-01',
        legacy: false,
      });

      function memoryStore() {
        const values = new Map<string, string>();
        return {
          values,
          get: jest.fn(async (key: string) => values.get(key) ?? null),
          put: jest.fn(async (key: string, value: string) => {
            values.set(key, value);
          }),
          delete: jest.fn(async (key: string) => {
            values.delete(key);
          }),
        };
      }

      function tokenStore(
        byAthlete: Record<string, ReturnType<typeof device>[]>,
        failOnce: string[]
      ) {
        const pending = new Set(failOnce);
        return {
          get: jest.fn(async (key: string) => {
            if (pending.delete(key)) throw new Error('store unavailable');
            const athlete = key.replace(/^athlete:/, '');
            return byAthlete[athlete] ?? null;
          }),
          put: jest.fn(async () => {}),
          delete: jest.fn(async () => {}),
        };
      }

      function delivery(athletes: string[]) {
        return new Request('https://auth.veloq.fit/webhook/intervals', {
          method: 'POST',
          body: JSON.stringify({
            secret: 'test-secret',
            events: athletes.map((athlete) => ({
              athlete_id: athlete,
              type: 'ACTIVITY_UPLOADED',
              activity: { id: `ride-of-${athlete}` },
            })),
          }),
        });
      }

      describe('webhook delivery after a transient failure', () => {
        const originalFetch = global.fetch;
        let pushedTo: string[];

        beforeEach(() => {
          pushedTo = [];
          jest.spyOn(console, 'error').mockImplementation(() => {});
          jest.spyOn(console, 'log').mockImplementation(() => {});
          global.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
            pushedTo.push((JSON.parse(String(init?.body)) as { to: string }).to);
            return new Response(JSON.stringify({ data: { status: 'ok' } }), { status: 200 });
          }) as typeof fetch;
        });

        afterEach(() => {
          global.fetch = originalFetch;
          jest.restoreAllMocks();
        });

        it('pushes the event on redelivery when its token read failed the first time', async () => {
          const env = {
            WEBHOOK_SECRET: 'test-secret',
            OAUTH_STATES: memoryStore(),
            DEVICE_TOKENS: tokenStore({ alice: [device('alice')] }, ['athlete:alice']),
          };

          const first = await worker.fetch(delivery(['alice']), env);
          expect(first.status).toBe(500);
          expect(pushedTo).toEqual([]);
          expect([...env.OAUTH_STATES.values.keys()]).toEqual([]);

          const second = await worker.fetch(delivery(['alice']), env);
          expect(second.status).toBe(200);
          expect(pushedTo).toEqual([device('alice').token]);
        });

        it('sends the other events of the batch once and only the failed one again', async () => {
          const env = {
            WEBHOOK_SECRET: 'test-secret',
            OAUTH_STATES: memoryStore(),
            DEVICE_TOKENS: tokenStore({ alice: [device('alice')], bruno: [device('bruno')] }, [
              'athlete:alice',
            ]),
          };

          const first = await worker.fetch(delivery(['alice', 'bruno']), env);
          expect(first.status).toBe(500);
          expect(pushedTo).toEqual([device('bruno').token]);

          const second = await worker.fetch(delivery(['alice', 'bruno']), env);
          expect(second.status).toBe(200);
          expect(pushedTo).toEqual([device('bruno').token, device('alice').token]);

          const third = await worker.fetch(delivery(['alice', 'bruno']), env);
          expect(third.status).toBe(200);
          expect(pushedTo).toHaveLength(2);
        });

        it('keeps an event seen once its push was sent even when the prune after it fails', async () => {
          const tokens = tokenStore({ alice: [device('alice')] }, []);
          let reads = 0;
          tokens.get.mockImplementation(async () => {
            reads += 1;
            if (reads > 1) throw new Error('store unavailable');
            return [device('alice')];
          });
          global.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
            pushedTo.push((JSON.parse(String(init?.body)) as { to: string }).to);
            return new Response(
              JSON.stringify({
                data: { status: 'error', details: { error: 'DeviceNotRegistered' } },
              }),
              { status: 200 }
            );
          }) as typeof fetch;
          const env = {
            WEBHOOK_SECRET: 'test-secret',
            OAUTH_STATES: memoryStore(),
            DEVICE_TOKENS: tokens,
          };

          const first = await worker.fetch(delivery(['alice']), env);
          expect(first.status).toBe(200);
          await worker.fetch(delivery(['alice']), env);
          expect(pushedTo).toEqual([device('alice').token]);
        });
      });
    });

    describe('webhook token prune race', () => {
      const worker = require('../../../oauth-proxy/src/worker').default as {
        fetch: (request: Request, env: unknown) => Promise<Response>;
      };

      const DEAD = {
        token: 'ExponentPushToken[dead]',
        platform: 'android',
        registeredAt: '2026-09-01',
      };
      const PHONE_A = {
        token: 'ExponentPushToken[phone-a]',
        platform: 'android',
        registeredAt: '2026-09-02',
      };
      const PHONE_B = {
        token: 'ExponentPushToken[phone-b]',
        platform: 'android',
        registeredAt: '2026-09-03',
      };

      describe('webhook dead-token pruning', () => {
        const originalFetch = global.fetch;

        afterEach(() => {
          global.fetch = originalFetch;
          jest.restoreAllMocks();
        });

        it.each([
          ['another existing token survives', [DEAD, PHONE_A]],
          ['the dead token was the only one initially', [DEAD]],
        ])('keeps a registration made during a push when %s', async (_case, initial) => {
          let stored: string | null = JSON.stringify(initial);
          let registered = false;
          const tokens = {
            get: jest.fn(async (key: string) =>
              key.startsWith('athlete:') && stored ? JSON.parse(stored) : null
            ),
            put: jest.fn(async (_key: string, value: string) => {
              stored = value;
            }),
            delete: jest.fn(async () => {
              stored = null;
            }),
          };
          global.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
            const pushed = JSON.parse(String(init?.body)) as { to: string };
            if (!registered) {
              registered = true;
              stored = JSON.stringify([...JSON.parse(stored as string), PHONE_B]);
            }
            const data =
              pushed.to === DEAD.token
                ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
                : { status: 'ok' };
            return new Response(JSON.stringify({ data }), { status: 200 });
          }) as typeof fetch;

          const env = {
            WEBHOOK_SECRET: 'test-secret',
            DEVICE_TOKENS: tokens,
            OAUTH_STATES: {},
          } as unknown as Parameters<typeof worker.fetch>[1];
          const request = new Request('https://auth.veloq.fit/webhook/intervals', {
            method: 'POST',
            body: JSON.stringify({
              secret: 'test-secret',
              skip_dedupe: true,
              events: [
                { athlete_id: 'athlete-1', type: 'ACTIVITY_UPLOADED', activity: { id: 'ride-1' } },
              ],
            }),
          });

          const response = await worker.fetch(request, env);

          expect(response.status).toBe(200);
          expect(
            (JSON.parse(stored as string) as typeof initial).map((device) => device.token)
          ).toEqual(
            [...initial.filter((device) => device.token !== DEAD.token), PHONE_B].map(
              (device) => device.token
            )
          );
          expect(tokens.get.mock.calls.filter(([key]) => key === 'athlete:athlete-1')).toHaveLength(
            2
          );
          expect(tokens.delete).not.toHaveBeenCalled();
        });
      });
    });

    describe('legacy push registration', () => {
      // Scenario: installs from before device verification register their push token
      // with no credential, and their Android build draws only the visible push: its
      // data handler never runs. Refusing those registrations, or sending their
      // tokens the data push alone, leaves an athlete who has not updated with no
      // notification at all.
      //
      // Expected behaviour: a registration with no credential is accepted and stored
      // flagged legacy, and a legacy Android token gets the visible push on the
      // channel those builds create beside the data push. A verified registration
      // is stored unflagged, gets the data push alone on Android, and always wins
      // over a legacy one for the same token.

      const worker = require('../../../oauth-proxy/src/worker').default as {
        fetch: (request: Request, env: unknown) => Promise<Response>;
      };

      const TOKEN = 'ExponentPushToken[kiln-phone]';
      const VISIBLE = { title: 'Activity Recorded', body: 'New activity received' };
      const DATA = { event_type: 'ACTIVITY_UPLOADED', athlete_id: 'i101', activity_id: 'a-1' };
      const originalFetch = global.fetch;

      function memoryKv() {
        const entries = new Map<string, string>();
        return {
          entries,
          get: jest.fn(async (key: string, format?: string) => {
            const value = entries.get(key) ?? null;
            return format === 'json' && value ? JSON.parse(value) : value;
          }),
          put: jest.fn(async (key: string, value: string) => {
            entries.set(key, value);
          }),
          delete: jest.fn(async (key: string) => {
            entries.delete(key);
          }),
        };
      }

      /** Every outbound request: intervals.icu lookups answer the bearer as the athlete. */
      let outbound: jest.Mock;

      function makeEnv() {
        outbound = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
          if (String(url).startsWith('https://intervals.icu')) {
            const authorization = (init?.headers as { Authorization: string }).Authorization;
            return new Response(JSON.stringify({ id: authorization.slice('Bearer '.length) }));
          }
          return new Response(JSON.stringify({ data: { status: 'ok' } }));
        });
        global.fetch = outbound as unknown as typeof fetch;
        return {
          WEBHOOK_SECRET: 'kiln-secret',
          DEVICE_TOKENS: memoryKv(),
          OAUTH_STATES: memoryKv(),
          REGISTER_LIMIT: allowing(),
          UNREGISTER_LIMIT: allowing(),
        };
      }

      function allowing() {
        return { limit: jest.fn(async (_options: { key: string }) => ({ success: true })) };
      }

      function deviceRequest(
        method: 'POST' | 'DELETE',
        athleteId: string,
        options: {
          authorization?: string;
          platform?: string;
          ip?: string;
          token?: string;
          releaseKey?: string;
        } = {}
      ) {
        const headers: Record<string, string> = {
          'CF-Connecting-IP': options.ip ?? '203.0.113.9',
        };
        if (options.authorization !== undefined) headers.Authorization = options.authorization;
        const path = method === 'POST' ? 'register' : 'unregister';
        return new Request(`https://auth.veloq.fit/devices/${path}`, {
          method,
          headers,
          body: JSON.stringify({
            athleteId,
            token: options.token ?? TOKEN,
            platform: options.platform ?? 'android',
            ...(options.releaseKey === undefined ? {} : { releaseKey: options.releaseKey }),
          }),
        });
      }

      const register = (athleteId: string, options?: Parameters<typeof deviceRequest>[2]) =>
        deviceRequest('POST', athleteId, options);
      const verified = (athleteId: string) => ({ authorization: `Bearer ${athleteId}` });

      function rows(env: ReturnType<typeof makeEnv>, athleteId: string) {
        return JSON.parse(env.DEVICE_TOKENS.entries.get(`athlete:${athleteId}`) ?? '[]') as {
          token: string;
          legacy?: boolean;
        }[];
      }

      function intervalsLookups() {
        return outbound.mock.calls.filter(([url]) =>
          String(url).startsWith('https://intervals.icu')
        );
      }

      function expoPushes() {
        return outbound.mock.calls
          .filter(([url]) => String(url).startsWith('https://exp.host'))
          .map(
            ([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>
          );
      }

      afterEach(() => {
        global.fetch = originalFetch;
      });

      describe('the messages a legacy token gets', () => {
        it('sends a legacy Android token the visible push and the data push', () => {
          const sent = buildPushMessages(TOKEN, DATA, VISIBLE, 'android', true);
          expect(sent).toHaveLength(2);
          expect(sent[0]).toEqual({
            to: TOKEN,
            title: VISIBLE.title,
            body: VISIBLE.body,
            data: { activityId: 'a-1', route: '/activity/a-1', ...DATA },
            priority: 'high',
            channelId: 'veloq-insights',
          });
          expect(sent[1]).toEqual({
            to: TOKEN,
            data: DATA,
            priority: 'high',
            _contentAvailable: true,
          });
        });

        it('sends a verified Android token the data push alone', () => {
          const sent = buildPushMessages(TOKEN, DATA, VISIBLE, 'android', false);
          expect(sent).toEqual([
            { to: TOKEN, data: DATA, priority: 'high', _contentAvailable: true },
          ]);
        });

        it('sends a legacy Android token only the data push for an event with no visible line', () => {
          expect(buildPushMessages(TOKEN, DATA, null, 'android', true)).toHaveLength(1);
        });

        vaultIt('sends iOS the same either way', () => {
          expect(buildPushMessages(TOKEN, DATA, VISIBLE, 'ios', true)).toEqual(
            buildPushMessages(TOKEN, DATA, VISIBLE, 'ios', false)
          );
        });
      });

      describe('registering a device', () => {
        it('stores a registration with no credential as legacy, without an intervals.icu lookup', async () => {
          const env = makeEnv();
          expect((await worker.fetch(register('i101'), env)).status).toBe(200);
          expect(rows(env, 'i101')).toEqual([
            expect.objectContaining({ token: TOKEN, legacy: true }),
          ]);
          expect(env.DEVICE_TOKENS.entries.get(`token:${TOKEN}`)).toBe('i101');
          expect(intervalsLookups()).toHaveLength(0);
        });

        it('stores a verified registration unflagged', async () => {
          const env = makeEnv();
          expect((await worker.fetch(register('i101', verified('i101')), env)).status).toBe(200);
          expect(rows(env, 'i101')).toEqual([
            expect.objectContaining({ token: TOKEN, legacy: false }),
          ]);
        });

        it('still refuses a credential it cannot read rather than falling back to legacy', async () => {
          const env = makeEnv();
          const response = await worker.fetch(
            register('i101', { authorization: 'Basic a2V5' }),
            env
          );
          expect(response.status).toBe(401);
          expect(rows(env, 'i101')).toEqual([]);
        });

        it('replaces a legacy row with the verified registration for the same token', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101'), env);
          await worker.fetch(register('i101', verified('i101')), env);
          expect(rows(env, 'i101')).toEqual([
            expect.objectContaining({ token: TOKEN, legacy: false }),
          ]);
        });

        it('keeps the verified row when a legacy registration for the same token follows', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101', verified('i101')), env);
          const response = await worker.fetch(register('i101'), env);
          expect(response.status).toBe(401);
          expect(rows(env, 'i101')).toEqual([
            expect.objectContaining({ token: TOKEN, legacy: false }),
          ]);
        });

        it('does not let a legacy registration take a verified token from its athlete', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101', verified('i101')), env);
          const response = await worker.fetch(register('i202'), env);
          expect(response.status).toBe(401);
          expect(rows(env, 'i101')).toEqual([
            expect.objectContaining({ token: TOKEN, legacy: false }),
          ]);
          expect(rows(env, 'i202')).toEqual([]);
          expect(env.DEVICE_TOKENS.entries.get(`token:${TOKEN}`)).toBe('i101');
        });

        it('moves a legacy token to the athlete who verifies it next', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101'), env);
          await worker.fetch(register('i202', verified('i202')), env);
          expect(rows(env, 'i101')).toEqual([]);
          expect(rows(env, 'i202')).toEqual([
            expect.objectContaining({ token: TOKEN, legacy: false }),
          ]);
        });

        it.each([
          ['a verified', verified('i101')],
          ['a credential-less', {}],
        ])(
          'writes nothing for a repeat %s registration inside half its lifetime',
          async (_, options) => {
            const env = makeEnv();
            await worker.fetch(register('i101', options), env);
            env.DEVICE_TOKENS.put.mockClear();
            env.DEVICE_TOKENS.delete.mockClear();

            expect((await worker.fetch(register('i101', options), env)).status).toBe(200);

            expect(env.DEVICE_TOKENS.put).not.toHaveBeenCalled();
            expect(env.DEVICE_TOKENS.delete).not.toHaveBeenCalled();
          }
        );

        it('renews a registration once it is past half its lifetime', async () => {
          const env = makeEnv();
          const sixteenDaysAgo = new Date(Date.now() - 16 * 24 * 60 * 60 * 1000).toISOString();
          env.DEVICE_TOKENS.entries.set(
            'athlete:i101',
            JSON.stringify([
              { token: TOKEN, platform: 'android', registeredAt: sixteenDaysAgo, legacy: false },
            ])
          );
          env.DEVICE_TOKENS.entries.set(`token:${TOKEN}`, 'i101');

          expect((await worker.fetch(register('i101', verified('i101')), env)).status).toBe(200);

          expect(env.DEVICE_TOKENS.put).toHaveBeenCalledWith('athlete:i101', expect.any(String), {
            expirationTtl: 30 * 24 * 60 * 60,
          });
          const [renewed] = JSON.parse(env.DEVICE_TOKENS.entries.get('athlete:i101') ?? '[]') as {
            registeredAt: string;
          }[];
          expect(Date.parse(renewed.registeredAt)).toBeGreaterThan(Date.parse(sixteenDaysAgo));
        });

        it('writes the athlete list and the new token owner for a changed token', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101', verified('i101')), env);
          env.DEVICE_TOKENS.put.mockClear();

          const replacement = 'ExponentPushToken[kiln-tablet]';
          const response = await worker.fetch(
            register('i101', { ...verified('i101'), token: replacement }),
            env
          );

          expect(response.status).toBe(200);
          expect(env.DEVICE_TOKENS.put.mock.calls.map(([key]) => key).sort()).toEqual(
            ['athlete:i101', `token:${replacement}`].sort()
          );
        });

        it('refuses a registration its limiter rejects, before any lookup or write', async () => {
          const env = makeEnv();
          env.REGISTER_LIMIT = {
            limit: jest.fn(async (_options: { key: string }) => ({ success: false })),
          };

          const response = await worker.fetch(register('i101', verified('i101')), env);

          expect(response.status).toBe(429);
          expect(env.OAUTH_STATES.get).not.toHaveBeenCalled();
          expect(env.OAUTH_STATES.put).not.toHaveBeenCalled();
          expect(env.DEVICE_TOKENS.get).not.toHaveBeenCalled();
          expect(env.DEVICE_TOKENS.put).not.toHaveBeenCalled();
          expect(intervalsLookups()).toHaveLength(0);
        });
      });

      describe('unregistering a device with no credential', () => {
        it('removes a legacy row', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101'), env);
          expect((await worker.fetch(deviceRequest('DELETE', 'i101'), env)).status).toBe(200);
          expect(rows(env, 'i101')).toEqual([]);
          expect(env.DEVICE_TOKENS.entries.has(`token:${TOKEN}`)).toBe(false);
        });

        it('refuses for a verified row and leaves it in place', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101', verified('i101')), env);
          expect((await worker.fetch(deviceRequest('DELETE', 'i101'), env)).status).toBe(401);
          expect(rows(env, 'i101')).toEqual([
            expect.objectContaining({ token: TOKEN, legacy: false }),
          ]);
          expect(env.DEVICE_TOKENS.entries.get(`token:${TOKEN}`)).toBe('i101');
        });

        // Scenario: a sign-out that could not reach the server deletes the
        // credential, and the launch after it retries the unregister with no
        // credential to send.
        //
        // Expected behaviour: the release key the verified registration carried
        // removes that row and nothing else, and the worker keeps only its hash.
        const RELEASE_KEY = 'kiln-release-key-0123456789abcdef0123456789abcdef';

        it('removes a verified row when the release key it was registered with comes with it', async () => {
          const env = makeEnv();
          await worker.fetch(
            register('i101', { ...verified('i101'), releaseKey: RELEASE_KEY }),
            env
          );
          const lookups = intervalsLookups().length;

          const response = await worker.fetch(
            deviceRequest('DELETE', 'i101', { releaseKey: RELEASE_KEY }),
            env
          );

          expect(response.status).toBe(200);
          expect(rows(env, 'i101')).toEqual([]);
          expect(env.DEVICE_TOKENS.entries.has(`token:${TOKEN}`)).toBe(false);
          expect(intervalsLookups()).toHaveLength(lookups);
        });

        it('refuses a release key the row was not registered with and leaves it in place', async () => {
          const env = makeEnv();
          await worker.fetch(
            register('i101', { ...verified('i101'), releaseKey: RELEASE_KEY }),
            env
          );

          const response = await worker.fetch(
            deviceRequest('DELETE', 'i101', { releaseKey: 'kiln-guessed-key' }),
            env
          );

          expect(response.status).toBe(401);
          expect(rows(env, 'i101')).toEqual([
            expect.objectContaining({ token: TOKEN, legacy: false }),
          ]);
        });

        it('refuses a release key for a verified row registered without one', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101', verified('i101')), env);

          const response = await worker.fetch(
            deviceRequest('DELETE', 'i101', { releaseKey: RELEASE_KEY }),
            env
          );

          expect(response.status).toBe(401);
          expect(rows(env, 'i101')).toHaveLength(1);
        });

        it('writes the release key onto a row a build without one registered', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101', verified('i101')), env);
          await worker.fetch(
            register('i101', { ...verified('i101'), releaseKey: RELEASE_KEY }),
            env
          );

          const response = await worker.fetch(
            deviceRequest('DELETE', 'i101', { releaseKey: RELEASE_KEY }),
            env
          );

          expect(response.status).toBe(200);
          expect(rows(env, 'i101')).toEqual([]);
        });

        vaultIt('stores the hash of the release key, never the key', async () => {
          const env = makeEnv();
          await worker.fetch(
            register('i101', { ...verified('i101'), releaseKey: RELEASE_KEY }),
            env
          );
          expect(env.DEVICE_TOKENS.entries.get('athlete:i101')).not.toContain(RELEASE_KEY);
        });

        vaultIt('ignores a release key on a registration with no credential', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101', { releaseKey: RELEASE_KEY }), env);
          expect(rows(env, 'i101')).toEqual([
            expect.not.objectContaining({ releaseHash: expect.anything() }),
          ]);
        });

        it('still removes a verified row when the credential comes with it', async () => {
          const env = makeEnv();
          await worker.fetch(register('i101', verified('i101')), env);
          const response = await worker.fetch(
            deviceRequest('DELETE', 'i101', verified('i101')),
            env
          );
          expect(response.status).toBe(200);
          expect(rows(env, 'i101')).toEqual([]);
        });
      });

      describe('the webhook pushes by the stored flag', () => {
        function webhook() {
          return new Request('https://auth.veloq.fit/webhook/intervals', {
            method: 'POST',
            body: JSON.stringify({
              secret: 'kiln-secret',
              skip_dedupe: true,
              events: [{ athlete_id: 'i101', type: 'ACTIVITY_UPLOADED', activity: { id: 'a-1' } }],
            }),
          });
        }

        it('sends a legacy Android token two messages and a verified one one', async () => {
          const env = makeEnv();
          env.DEVICE_TOKENS.entries.set(
            'athlete:i101',
            JSON.stringify([
              {
                token: 'ExponentPushToken[old]',
                platform: 'android',
                registeredAt: new Date().toISOString(),
                legacy: true,
              },
              {
                token: 'ExponentPushToken[new]',
                platform: 'android',
                registeredAt: new Date().toISOString(),
                legacy: false,
              },
            ])
          );
          expect((await worker.fetch(webhook(), env)).status).toBe(200);
          const pushes = expoPushes();
          expect(pushes.filter((p) => p.to === 'ExponentPushToken[old]')).toHaveLength(2);
          expect(pushes.filter((p) => p.to === 'ExponentPushToken[new]')).toEqual([
            expect.objectContaining({ _contentAvailable: true }),
          ]);
        });

        /// Every row stored before the flag existed came from a registration with no
        /// credential, so it keeps the shape it was getting.
        it('treats a row stored before the flag existed as legacy', async () => {
          const env = makeEnv();
          env.DEVICE_TOKENS.entries.set(
            'athlete:i101',
            JSON.stringify([
              { token: TOKEN, platform: 'android', registeredAt: new Date().toISOString() },
            ])
          );
          await worker.fetch(webhook(), env);
          expect(expoPushes()).toHaveLength(2);
          expect(expoPushes()[0]).toEqual(expect.objectContaining({ title: 'Activity Recorded' }));
        });
      });
    });
  });

  /**
   * Expected behaviour: a room request from an address over its limit is
   * refused before the room is reached, and an admitted one is passed to the
   * room. The worker imports `cloudflare:workers`, which the Jest config maps to
   * a stand-in.
   */

  vaultDescribe('linkRelayWorker', () => {
    const relayModule = require('../../../oauth-proxy/src/worker');

    const worker: { fetch(request: Request, env: unknown): Promise<Response> } =
      relayModule.default;

    const LinkRoom = relayModule.LinkRoom;

    const ROOM = 'Zm9vYmFyYmF6cXV4cXV1eHh5';

    const ADDRESS = '203.0.113.7';

    function request(path: string, address?: string): Request {
      const headers: Record<string, string> = {};
      if (address !== undefined) headers['CF-Connecting-IP'] = address;
      return new Request(`https://auth.veloq.fit${path}`, { headers });
    }

    function env(admitted: boolean) {
      const limited: string[] = [];
      const reached: string[] = [];
      return {
        limited,
        reached,
        LINK_LIMIT: {
          limit: async ({ key }: { key: string }) => {
            limited.push(key);
            return { success: admitted };
          },
        },
        ROOMS: {
          idFromName: (name: string) => name,
          get: (id: string) => ({
            fetch: async () => {
              reached.push(id);
              return new Response('room');
            },
          }),
        },
      };
    }

    const BYE = JSON.stringify({ type: 'bye' });

    const PEER = JSON.stringify({ type: 'peer' });

    const OFFER = JSON.stringify({ type: 'offer', sdp: 'v=0' });

    /** A socket as the room sees it: it records what was sent and what it was closed with. */
    class FakeSocket {
      attachment: unknown = undefined;
      readonly sent: string[] = [];
      readyState = 1;
      readonly closed: { code: number; reason: string }[] = [];
      /** A socket the alarm already closed: the runtime throws on a second close. */
      refusesClose = false;
      send(message: string) {
        this.sent.push(message);
      }
      close(code: number, reason: string) {
        if (this.refusesClose) throw new TypeError('WebSocket is already closing');
        this.closed.push({ code, reason });
      }
      serializeAttachment(value: unknown) {
        this.attachment = value;
      }
      deserializeAttachment() {
        return this.attachment;
      }
    }

    function seated(joined: number): FakeSocket {
      const socket = new FakeSocket();
      socket.serializeAttachment({ sent: 0, joined });
      return socket;
    }

    function roomWith(present: FakeSocket[]) {
      // Like the runtime, a closed socket stays listed until its close completes.
      const sockets = [...present];
      const room = new LinkRoom({
        setWebSocketAutoResponse: () => {},
        getWebSocketAutoResponseTimestamp: () => null,
        getWebSockets: () => [...sockets],
        acceptWebSocket: (socket: FakeSocket) => {
          sockets.push(socket);
        },
        storage: { getAlarm: async () => 1, setAlarm: async () => {} },
      });
      return { room, sockets };
    }

    function upgrade(): Request {
      return new Request('https://auth.veloq.fit/link/' + ROOM, {
        headers: { Upgrade: 'websocket' },
      });
    }

    const RealResponse = globalThis.Response;

    function workers(): {
      WebSocketPair?: unknown;
      WebSocket?: unknown;
      WebSocketRequestResponsePair?: unknown;
    } {
      return globalThis as unknown as ReturnType<typeof workers>;
    }

    vaultDescribe('link relay worker', () => {
      it('refuses a room request once the address is over its limit, without reaching the room', async () => {
        const link = env(false);
        const response = await worker.fetch(request(`/link/${ROOM}`, ADDRESS), link);
        expect(response.status).toBe(429);
        expect(link.reached).toEqual([]);
      });

      it('passes an admitted room request to its room', async () => {
        const link = env(true);
        const response = await worker.fetch(request(`/link/${ROOM}`, ADDRESS), link);
        expect(response.status).toBe(200);
        expect(link.reached).toEqual([ROOM]);
      });

      it('passes a room request on when the limiter itself fails, as the sign-in routes do', async () => {
        const link = {
          ...env(true),
          LINK_LIMIT: {
            limit: async () => {
              throw new Error('limiter unavailable');
            },
          },
        };
        const response = await worker.fetch(request(`/link/${ROOM}`, ADDRESS), link);
        expect(response.status).toBe(200);
        expect(link.reached).toEqual([ROOM]);
      });

      it('limits by the address Cloudflare reports', async () => {
        const link = env(true);
        await worker.fetch(request(`/link/${ROOM}`, ADDRESS), link);
        expect(link.limited).toEqual([ADDRESS]);
      });

      it('keys an unknown address under one fixed name rather than skipping the limit', async () => {
        const link = env(true);
        await worker.fetch(request(`/link/${ROOM}`), link);
        expect(link.limited).toEqual(['unknown']);
      });

      it('answers 404 for a path that is not a room, without spending the limit', async () => {
        const link = env(true);
        const response = await worker.fetch(request('/link/short', ADDRESS), link);
        expect(response.status).toBe(404);
        expect(link.limited).toEqual([]);
        expect(link.reached).toEqual([]);
      });
    });

    vaultDescribe('link relay room object', () => {
      beforeEach(() => {
        // Node's Response refuses status 101, which the Workers runtime returns for an accepted upgrade.
        globalThis.Response = class extends RealResponse {
          constructor(body?: BodyInit | null, init?: ResponseInit) {
            super(body, init?.status === 101 ? { ...init, status: 200 } : init);
          }
        } as typeof Response;
        // The Workers runtime's pair of sockets; the root typings do not declare it.
        workers().WebSocket = { READY_STATE_OPEN: 1 };
        workers().WebSocketRequestResponsePair = function Pair() {};
        workers().WebSocketPair = function WebSocketPair() {
          return [new FakeSocket(), new FakeSocket()];
        };
      });

      afterEach(() => {
        globalThis.Response = RealResponse;
        delete workers().WebSocketPair;
        delete workers().WebSocket;
        delete workers().WebSocketRequestResponsePair;
      });

      it('admits a third peer by closing the oldest, telling the rest, then announcing the newcomer', async () => {
        const phone = seated(1);
        const page = seated(2);
        const { room, sockets } = roomWith([phone, page]);

        const response = await room.fetch(upgrade());

        expect(response.status).toBe(200);
        const newcomer = sockets[2];
        expect(phone.closed).toEqual([{ code: 1000, reason: 'Replaced' }]);
        expect(page.sent).toEqual([BYE, PEER]);
        expect(newcomer.sent).toEqual([PEER]);
      });

      it('still admits the newcomer when the oldest socket is already closing', async () => {
        const phone = seated(1);
        phone.refusesClose = true;
        const page = seated(2);
        const { room, sockets } = roomWith([phone, page]);

        const response = await room.fetch(upgrade());

        expect(response.status).toBe(200);
        expect(page.sent).toEqual([BYE, PEER]);
        expect(sockets[2].sent).toEqual([PEER]);
      });

      it('says nothing more when the runtime reports the displaced socket closed', async () => {
        const phone = seated(1);
        const page = seated(2);
        const { room, sockets } = roomWith([phone, page]);
        await room.fetch(upgrade());
        const newcomer = sockets[2];

        room.webSocketClose(phone, 1000);

        expect(page.sent).toEqual([BYE, PEER]);
        expect(newcomer.sent).toEqual([PEER]);
        expect(phone.closed).toHaveLength(1);
      });

      it('relays a setup message to the peers still in the room and never to the displaced one', async () => {
        const phone = seated(1);
        const page = seated(2);
        const { room, sockets } = roomWith([phone, page]);
        await room.fetch(upgrade());
        const newcomer = sockets[2];

        room.webSocketMessage(newcomer, OFFER);

        expect(page.sent).toEqual([BYE, PEER, OFFER]);
        expect(phone.sent).toEqual([]);
        expect(newcomer.deserializeAttachment()).toEqual({ sent: 1, joined: 3 });
      });
    });
  });

  vaultDescribe('oauthWorkerCallback', () => {
    const worker = require('../../../oauth-proxy/src/worker').default;

    const state = '0123456789abcdef0123456789abcdef';

    const originalFetch = global.fetch;

    function callbackEnv() {
      const entries = new Map([[stateKey(state), 'valid']]);
      return {
        INTERVALS_CLIENT_ID: 'client',
        INTERVALS_CLIENT_SECRET: 'secret',
        OAUTH_STATES: {
          get: jest.fn(async (key: string) => entries.get(key) ?? null),
          delete: jest.fn(async (key: string) => {
            entries.delete(key);
          }),
          put: jest.fn(async (key: string, value: string) => {
            entries.set(key, value);
          }),
        },
      };
    }

    async function callbackResponse(env = callbackEnv()): Promise<Response> {
      const url = `https://auth.veloq.fit/oauth/callback?code=code&state=${state}`;
      return worker.fetch(new Request(url), env as never);
    }

    async function expectAppError(
      response: Response,
      code = 'token_exchange_failed'
    ): Promise<void> {
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toContain('text/html');
      expect(await response.text()).toContain(`veloq://oauth/callback?success=false&error=${code}`);
    }

    afterEach(() => {
      global.fetch = originalFetch;
    });

    vaultIt('returns an app error redirect when the token request rejects', async () => {
      global.fetch = jest.fn().mockRejectedValue(new Error('network down'));
      const response = await callbackResponse();
      await expectAppError(response);
    });

    vaultIt('returns an app error redirect when the token response is not JSON', async () => {
      global.fetch = jest.fn().mockResolvedValue(new Response('<html>', { status: 200 }));
      const response = await callbackResponse();
      await expectAppError(response);
    });

    vaultIt('returns an app error redirect when the state read fails', async () => {
      global.fetch = jest.fn();
      const env = callbackEnv();
      env.OAUTH_STATES.get.mockRejectedValue(new Error('KV unavailable'));
      const response = await callbackResponse(env);
      await expectAppError(response, 'server_error');
      expect(global.fetch).not.toHaveBeenCalled();
    });

    vaultIt('returns an app error redirect when the state delete fails', async () => {
      global.fetch = jest.fn();
      const env = callbackEnv();
      env.OAUTH_STATES.delete.mockRejectedValue(new Error('KV unavailable'));
      const response = await callbackResponse(env);
      await expectAppError(response, 'server_error');
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});

vaultDescribe('geocoderConfig', () => {
  /**
   * Scenario: a build from before place names were withdrawn still asks the
   * worker which geocoder to use, while the worker's environment carries an
   * endpoint from an older deploy.
   *
   * Expected behaviour: the answer is always a stop, so an old install sends no
   * point to any geocoder.
   */

  it.each([
    ['an endpoint left in the environment', { GEOCODER_ENDPOINT: 'https://places.example' }],
    ['no endpoint at all', {}],
  ])('serves a stop for one day with %s', async (_label, env) => {
    const response = await workerGeocoderConfig.fetch(requestGeocoderConfig, env);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ endpoint: null });
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=86400');
  });
});
