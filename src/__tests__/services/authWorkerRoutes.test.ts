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
