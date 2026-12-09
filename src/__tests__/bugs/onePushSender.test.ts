/**
 * Scenario: Expo refuses every send for a revoked platform credential, once on
 * the wake path and once on the webhook path.
 * Expected behaviour: each path reports one `push_refused` fault of the same
 * shape, differing only in its `path`.
 */

const worker = require('../../../oauth-proxy/src/worker') as {
  default: { fetch: (request: Request, env: unknown) => Promise<Response> };
  LinkWake: new (ctx: unknown, env: unknown) => { fetch(request: Request): Promise<Response> };
};
const vectors = require('../../../modules/veloqrs/rust/veloqrs/examples/link/vectors.json') as {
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
      jest.spyOn(console, method).mockImplementation(() => {})
    );
    global.fetch = jest.fn(
      async () =>
        new Response(
          JSON.stringify({ data: { status: 'error', details: { error: 'InvalidCredentials' } } })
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
          events: [{ athlete_id: ATHLETE, type: 'ACTIVITY_UPLOADED', activity: { id: 'ride-9' } }],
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
