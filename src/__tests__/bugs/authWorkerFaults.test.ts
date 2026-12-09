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
          events: [{ athlete_id: ATHLETE, type: 'ACTIVITY_UPLOADED', activity: { id: 'ride-9' } }],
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
    expect(JSON.parse(lines[0])).toMatchObject({ kind: 'oauth_refused', code: 'unknown_state' });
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
