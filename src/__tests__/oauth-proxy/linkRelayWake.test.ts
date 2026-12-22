import {
  WAKE_ORIGINS,
  wakeOrigins,
  WAKE_SKEW_SECS,
  handleWake,
  wakeMessage,
  type WakeRecord,
  type WakeState,
  type WakeStore,
} from '../../../oauth-proxy/src/link/wake';
import { webcrypto } from 'node:crypto';
import {
  PING,
  PONG,
  SILENCE_LIMIT_MS,
  announce,
  displaced,
  present,
  type Peer,
  MAX_MESSAGE_BYTES,
  MAX_MESSAGES_PER_PEER,
  isRoomId,
  MAX_PEERS,
  PING_INTERVAL_MS,
  ROOM_TTL_MS,
  clientAddress,
} from '../../../oauth-proxy/src/link/room';

const vectors = require('../../../modules/veloqrs/rust/veloqrs/examples/link/vectors.json') as {
  outputs: {
    wake: {
      at: number;
      id: string;
      keyHex: string;
      quietProofHex: string;
      visibleProofHex: string;
      skewSecs: number;
    };
  };
};

const VECTOR = vectors.outputs.wake;

const relayRules =
  require('../../../modules/veloqrs/rust/veloqrs/examples/link/relay-rules.json') as {
    ping: string;
    pong: string;
    heartbeatMs: number;
    silenceLimitMs: number;
    maxPeers: number;
    maxMessageBytes: number;
    maxMessagesPerPeer: number;
    roomTtlMs: number;
    roomIdMinLength: number;
    roomIdMaxLength: number;
  };

describe('relay room rules', () => {
  it('match the shared rules file', () => {
    expect(PING).toBe(relayRules.ping);
    expect(PONG).toBe(relayRules.pong);
    expect(PING_INTERVAL_MS).toBe(relayRules.heartbeatMs);
    expect(SILENCE_LIMIT_MS).toBe(relayRules.silenceLimitMs);
    expect(MAX_PEERS).toBe(relayRules.maxPeers);
    expect(MAX_MESSAGE_BYTES).toBe(relayRules.maxMessageBytes);
    expect(MAX_MESSAGES_PER_PEER).toBe(relayRules.maxMessagesPerPeer);
    expect(ROOM_TTL_MS).toBe(relayRules.roomTtlMs);
  });

  it('accepts a room id only inside the shared length bounds', () => {
    const id = (n: number) => 'a'.repeat(n);
    expect(isRoomId(id(relayRules.roomIdMinLength - 1))).toBe(false);
    expect(isRoomId(id(relayRules.roomIdMinLength))).toBe(true);
    expect(isRoomId(id(relayRules.roomIdMaxLength))).toBe(true);
    expect(isRoomId(id(relayRules.roomIdMaxLength + 1))).toBe(false);
  });
});

const relayModule = require('../../../oauth-proxy/src/worker');

const worker: { fetch(request: Request, env: unknown): Promise<Response> } = relayModule.default;

const NOW_MS = VECTOR.at * 1000;

const TOKEN = 'ExponentPushToken[abcdefghijklmnopqrstuv]';

const ORIGIN = 'https://veloq.fit';

function memoryStore(initial?: WakeState): WakeStore & {
  state: WakeState | undefined;
  alarm: number | null;
} {
  const store = {
    state: initial,
    alarm: null as number | null,
    async get() {
      return store.state;
    },
    async put(next: WakeState) {
      store.state = next;
    },
    async delete() {
      store.state = undefined;
    },
    async setAlarm(at: number) {
      store.alarm = at;
    },
  };
  return store;
}

function record(overrides: Partial<WakeRecord> = {}): WakeRecord {
  return {
    key: VECTOR.keyHex,
    token: TOKEN,
    platform: 'android',
    expires: VECTOR.at + 3600,
    spent: { quiet: [], visible: [] },
    ...overrides,
  };
}

function sender(outcome: 'sent' | 'unregistered' | 'failed' = 'sent') {
  const sent: Record<string, unknown>[] = [];
  return {
    sent,
    send: async (message: Record<string, unknown>) => {
      sent.push(message);
      return outcome;
    },
  };
}

function wakeRequest(proof: string, kind: 'quiet' | 'visible' = 'quiet', at = VECTOR.at) {
  return { method: 'POST', id: VECTOR.id, body: JSON.stringify({ at, kind, proof }) };
}

const quiet = () => wakeRequest(VECTOR.quietProofHex);

const visible = () => wakeRequest(VECTOR.visibleProofHex, 'visible');

function workers(): Record<string, unknown> {
  return globalThis as unknown as Record<string, unknown>;
}

const NOW = 1_000_000;

function peer(): Peer & { received: string[] } {
  const received: string[] = [];
  return { received, send: (message: string) => received.push(message) };
}

function throwing(): Peer {
  return {
    send: () => {
      throw new TypeError("Can't call WebSocket send() after close()");
    },
  };
}

type WakeObject = { fetch(request: Request): Promise<Response> };

describe('clientAddress', () => {
  const keyFor = (cfConnectingIp: string) =>
    clientAddress(
      new Request('https://auth.veloq.fit/link/rooms', {
        headers: { 'CF-Connecting-IP': cfConnectingIp },
      })
    );

  it('keys an IPv6 address by its /64, so every address in one block shares a budget', () => {
    expect(keyFor('2001:db8:1:2::1')).toBe(keyFor('2001:db8:1:2:ffff::9'));
    expect(keyFor('2001:db8:1:2::1')).toBe(keyFor('2001:DB8:0001:0002:0000:0000:0000:0001'));
    expect(keyFor('2001:db8:1:3::1')).not.toBe(keyFor('2001:db8:1:2::1'));
  });

  it('keys an IPv4-mapped IPv6 address as the IPv4 address it carries', () => {
    expect(keyFor('::ffff:192.0.2.1')).toBe(keyFor('192.0.2.1'));
    expect(keyFor('::ffff:192.0.2.1')).toBe('192.0.2.1');
  });

  it('keeps an IPv4 address as it is', () => {
    expect(keyFor('198.51.100.20')).toBe('198.51.100.20');
  });

  it('shares one fixed key when the header is missing', () => {
    expect(clientAddress(new Request('https://auth.veloq.fit/link/rooms'))).toBe('unknown');
  });
});

describe('linkRelayWake', () => {
  /**
   * Scenario: the connect page is served from a host the athlete runs, and its
   * browser asks the relay to wake a phone.
   *
   * Expected behaviour: the relay answers the deployed page's origin always, and
   * adds the origins its operator lists. A malformed entry is ignored, never
   * widened to a wildcard.
   */

  describe('wakeOrigins', () => {
    it('is the deployed origin when none is configured', () => {
      expect(wakeOrigins(undefined)).toEqual([...WAKE_ORIGINS]);
      expect(wakeOrigins('')).toEqual([...WAKE_ORIGINS]);
    });

    it('adds each configured origin once, keeping the deployed one', () => {
      expect(
        wakeOrigins(
          'https://connect.example.net, http://localhost:8080,https://connect.example.net'
        )
      ).toEqual([
        ...WAKE_ORIGINS,
        'https://connect.example.net',
        'http://localhost:8080',
      ]);
    });

    it('ignores a wildcard, a path and a scheme that is not a web page', () => {
      expect(wakeOrigins('*, https://a.example.net/connect/, ftp://a.example.net, null')).toEqual([
        ...WAKE_ORIGINS,
      ]);
    });
  });

  /**
   * Scenario: a linked browser asks the relay to wake its phone. Expected
   * behaviour: the relay sends one push for a request that proves the link and
   * is within its allowance, answers every other request alike so it says
   * nothing about which links exist, and keeps no more than the link's wake
   * record. The rules are pure functions in `wake.ts`; the worker only wires them.
   */

  describe('linkRelayWake', () => {
    beforeAll(() => {
      if (!(globalThis as { crypto?: unknown }).crypto) {
        Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
      }
    });

    describe('wake request', () => {
      it('sends exactly one message carrying the event, the wake id and the kind, and nothing else', async () => {
        const store = memoryStore(record());
        const push = sender();
        const answer = await handleWake(quiet(), NOW_MS, store, push.send);
        expect(answer.status).toBe(202);
        expect(push.sent).toHaveLength(1);
        const message = push.sent[0] as { to: string; data: Record<string, unknown> };
        expect(message.to).toBe(TOKEN);
        expect(Object.keys(message.data).sort()).toEqual(['event_type', 'kind', 'wake']);
        expect(message.data).toEqual({ event_type: 'LINK_WAKE', wake: VECTOR.id, kind: 'quiet' });
        expect(JSON.stringify(message)).not.toMatch(/athlete|room/i);
      });

      it('takes the skew from the vectors', () => {
        expect(WAKE_SKEW_SECS).toBe(VECTOR.skewSecs);
      });

      it('refuses a wrong proof, a stale time and an unknown link with one and the same answer, and builds no message', async () => {
        const requests = [
          wakeRequest('00'.repeat(32)),
          wakeRequest(VECTOR.quietProofHex, 'quiet', VECTOR.at - 121),
          wakeRequest(VECTOR.quietProofHex, 'quiet', VECTOR.at + 121),
          wakeRequest(VECTOR.quietProofHex, 'visible'),
        ];
        const answers = [];
        const push = sender();
        for (const request of requests) {
          answers.push(await handleWake(request, NOW_MS, memoryStore(record()), push.send));
        }
        answers.push(await handleWake(quiet(), NOW_MS, memoryStore(), push.send));
        for (const answer of answers) expect(answer).toEqual(answers[0]);
        expect(answers[0].status).toBe(404);
        expect(push.sent).toEqual([]);
      });

      it('admits a request exactly at the skew edge', async () => {
        const push = sender();
        const answer = await handleWake(
          quiet(),
          NOW_MS + WAKE_SKEW_SECS * 1000,
          memoryStore(record()),
          push.send
        );
        expect(answer.status).toBe(202);
      });

      it('refuses a body that is not a wake before looking anything up', async () => {
        const push = sender();
        for (const body of ['', 'not json', '{}', '{"at":"x","kind":"quiet","proof":"aa"}', '[]']) {
          const answer = await handleWake(
            { method: 'POST', id: VECTOR.id, body },
            NOW_MS,
            memoryStore(record()),
            push.send
          );
          expect(answer.status).toBe(400);
        }
        expect(push.sent).toEqual([]);
      });

      it('refuses the third quiet wake inside a minute, and bad proofs spend nothing', async () => {
        const store = memoryStore(record());
        const push = sender();
        for (let i = 0; i < 3; i += 1) {
          await handleWake(wakeRequest('11'.repeat(32)), NOW_MS, store, push.send);
        }
        expect(push.sent).toEqual([]);
        expect((await handleWake(quiet(), NOW_MS, store, push.send)).status).toBe(202);
        expect((await handleWake(quiet(), NOW_MS + 1000, store, push.send)).status).toBe(202);
        const third = await handleWake(quiet(), NOW_MS + 2000, store, push.send);
        expect(third.status).toBe(429);
        expect(push.sent).toHaveLength(2);
      });

      it('admits the sixth quiet wake in an hour and refuses the seventh', async () => {
        const earlier = [4, 3, 2, 1].map((minutes) => VECTOR.at - minutes * 600);
        const store = memoryStore(
          record({ spent: { quiet: [...earlier, VECTOR.at - 300], visible: [] } })
        );
        const push = sender();
        expect((await handleWake(quiet(), NOW_MS, store, push.send)).status).toBe(202);
        expect((await handleWake(quiet(), NOW_MS + 61_000, store, push.send)).status).toBe(429);
        expect(push.sent).toHaveLength(1);
      });

      it('admits one visible wake a day and refuses the second', async () => {
        const store = memoryStore(record({ platform: 'ios' }));
        const push = sender();
        expect((await handleWake(visible(), NOW_MS, store, push.send)).status).toBe(202);
        const second = await handleWake(visible(), NOW_MS + 1000, store, push.send);
        expect(second.status).toBe(429);
        expect(push.sent).toHaveLength(1);
      });

      it('does not let quiet wakes spend the visible allowance', async () => {
        const store = memoryStore(record({ platform: 'ios' }));
        const push = sender();
        await handleWake(quiet(), NOW_MS, store, push.send);
        await handleWake(quiet(), NOW_MS, store, push.send);
        expect((await handleWake(visible(), NOW_MS, store, push.send)).status).toBe(202);
      });

      it('answers a proved wake for a removed record gone, and a bad proof for it the uniform refusal', async () => {
        const store = memoryStore(record());
        const push = sender();
        const removed = await handleWake(
          { method: 'DELETE', id: VECTOR.id, body: JSON.stringify({ key: VECTOR.keyHex }) },
          NOW_MS,
          store,
          push.send
        );
        expect(removed.status).toBe(204);
        expect(store.state).toEqual({
          key: VECTOR.keyHex,
          expires: VECTOR.at + 3600,
          removed: true,
        });
        const proved = await handleWake(quiet(), NOW_MS, store, push.send);
        expect(proved.status).toBe(410);
        const unknown = await handleWake(quiet(), NOW_MS, memoryStore(), push.send);
        const bad = await handleWake(wakeRequest('22'.repeat(32)), NOW_MS, store, push.send);
        expect(bad).toEqual(unknown);
        expect(push.sent).toEqual([]);
      });

      it('deletes the record when the push service reports the device unregistered', async () => {
        const store = memoryStore(record());
        const push = sender('unregistered');
        await handleWake(quiet(), NOW_MS, store, push.send);
        expect(store.state).toBeUndefined();
        const again = await handleWake(quiet(), NOW_MS, store, push.send);
        expect(again.status).toBe(404);
      });

      it('answers a push service failure without deleting the record', async () => {
        const store = memoryStore(record());
        const answer = await handleWake(quiet(), NOW_MS, store, sender('failed').send);
        expect(answer.status).toBe(502);
        expect(store.state).toBeDefined();
      });

      it('treats a record past its expiry as gone', async () => {
        const store = memoryStore(record({ expires: VECTOR.at - 1 }));
        const push = sender();
        const answer = await handleWake(quiet(), NOW_MS, store, push.send);
        expect(answer.status).toBe(404);
        expect(push.sent).toEqual([]);
        expect(store.state).toBeUndefined();
      });
    });

    describe('wake object', () => {
      it('sends the wake push with the Expo access token as a bearer header', async () => {
        const { LinkWake } = require('../../../oauth-proxy/src/link/worker') as {
          LinkWake: new (ctx: unknown, env: unknown) => WakeObject;
        };
        const storage = {
          get: async () => record(),
          put: async () => undefined,
          deleteAll: async () => undefined,
          setAlarm: async () => undefined,
        };
        const sent: RequestInit[] = [];
        const originalFetch = global.fetch;
        const now = jest.spyOn(Date, 'now').mockReturnValue(NOW_MS);
        global.fetch = jest.fn(async (_input, init) => {
          sent.push(init as RequestInit);
          return new Response(JSON.stringify({ data: { status: 'ok', id: 'ticket-wake' } }));
        }) as typeof fetch;

        try {
          const wake = new LinkWake({ storage }, { EXPO_ACCESS_TOKEN: 'expo-access-token-test' });
          const response = await wake.fetch(
            new Request(`https://auth.veloq.fit/link/wake/${VECTOR.id}`, {
              method: 'POST',
              body: JSON.stringify({ at: VECTOR.at, kind: 'quiet', proof: VECTOR.quietProofHex }),
            })
          );
          expect(response.status).toBe(202);
        } finally {
          global.fetch = originalFetch;
          now.mockRestore();
        }

        expect(sent).toHaveLength(1);
        expect(sent[0].headers).toMatchObject({ Authorization: 'Bearer expo-access-token-test' });
      });
    });

    describe('registration', () => {
      const registration = (overrides: Record<string, unknown> = {}) => ({
        method: 'PUT',
        id: VECTOR.id,
        body: JSON.stringify({
          key: VECTOR.keyHex,
          token: TOKEN,
          platform: 'android',
          expires: VECTOR.at + 86_400,
          ...overrides,
        }),
      });

      it('stores the key, token, platform and expiry and sets an alarm at the expiry', async () => {
        const store = memoryStore();
        const answer = await handleWake(registration(), NOW_MS, store, sender().send);
        expect(answer.status).toBe(204);
        expect(store.state).toEqual(record({ expires: VECTOR.at + 86_400 }));
        expect(store.alarm).toBe((VECTOR.at + 86_400) * 1000);
      });

      it('cuts an expiry past the link lifetime to now plus the lifetime', async () => {
        const store = memoryStore();
        await handleWake(
          registration({ expires: VECTOR.at + 365 * 86_400 }),
          NOW_MS,
          store,
          sender().send
        );
        expect((store.state as WakeRecord).expires).toBe(VECTOR.at + 30 * 86_400);
      });

      it('changes nothing when another key registers over an existing record', async () => {
        const existing = record();
        const store = memoryStore(existing);
        const answer = await handleWake(
          registration({ key: 'ab'.repeat(32), token: 'ExponentPushToken[other]' }),
          NOW_MS,
          store,
          sender().send
        );
        expect(answer.status).toBe(409);
        expect(store.state).toEqual(existing);
      });

      it('replaces the token when the same key registers again, keeping what was spent', async () => {
        const store = memoryStore(record({ spent: { quiet: [VECTOR.at - 5], visible: [] } }));
        const answer = await handleWake(
          registration({ token: 'ExponentPushToken[renewed]', platform: 'ios' }),
          NOW_MS,
          store,
          sender().send
        );
        expect(answer.status).toBe(204);
        expect(store.state).toMatchObject({
          token: 'ExponentPushToken[renewed]',
          platform: 'ios',
          spent: { quiet: [VECTOR.at - 5], visible: [] },
        });
      });

      // Scenario: a phone whose switch goes off and on registers again under the same key,
      // and a removed browser holds that key too. The relay cannot tell them apart, so a
      // registration under the marker's key restores a record naming the token it sends.
      it('restores a full record when the same key registers over a removed marker, and wakes it', async () => {
        const marker: WakeState = { key: VECTOR.keyHex, expires: VECTOR.at + 3600, removed: true };
        const store = memoryStore(marker);
        const push = sender();
        const answer = await handleWake(
          registration({ token: 'ExponentPushToken[restored]' }),
          NOW_MS,
          store,
          push.send
        );
        expect(answer.status).toBe(204);
        expect(store.state).toEqual(
          record({ token: 'ExponentPushToken[restored]', expires: VECTOR.at + 86_400 })
        );
        expect(store.alarm).toBe((VECTOR.at + 86_400) * 1000);
        expect((await handleWake(quiet(), NOW_MS, store, push.send)).status).toBe(202);
        expect(push.sent).toHaveLength(1);
        expect((push.sent[0] as { to: string }).to).toBe('ExponentPushToken[restored]');
      });

      it('refuses another key over a removed marker and keeps the marker, so a wake under its key still answers gone', async () => {
        const marker: WakeState = { key: VECTOR.keyHex, expires: VECTOR.at + 3600, removed: true };
        const store = memoryStore(marker);
        const push = sender();
        const answer = await handleWake(
          registration({ key: 'ab'.repeat(32), token: 'ExponentPushToken[other]' }),
          NOW_MS,
          store,
          push.send
        );
        expect(answer.status).toBe(409);
        expect(store.state).toEqual(marker);
        expect((await handleWake(quiet(), NOW_MS, store, push.send)).status).toBe(410);
        expect(push.sent).toEqual([]);
      });

      it('refuses a malformed registration and stores nothing', async () => {
        for (const bad of [
          { key: 'short' },
          { token: 'not a token' },
          { platform: 'windows' },
          { expires: 'soon' },
        ]) {
          const store = memoryStore();
          const answer = await handleWake(registration(bad), NOW_MS, store, sender().send);
          expect(answer.status).toBe(400);
          expect(store.state).toBeUndefined();
        }
      });

      it('removes only on a matching key', async () => {
        const store = memoryStore(record());
        const wrong = await handleWake(
          { method: 'DELETE', id: VECTOR.id, body: JSON.stringify({ key: 'cd'.repeat(32) }) },
          NOW_MS,
          store,
          sender().send
        );
        expect(wrong.status).toBe(404);
        expect(store.state).toMatchObject({ token: TOKEN });
      });
    });

    describe('wake message', () => {
      const data = (kind: string) => ({ event_type: 'LINK_WAKE', wake: VECTOR.id, kind });

      it('is data only on Android for a quiet wake, at high priority with a short time to live', () => {
        const message = wakeMessage(record({ platform: 'android' }), VECTOR.id, 'quiet');
        expect(message).toEqual({ to: TOKEN, data: data('quiet'), priority: 'high', ttl: 60 });
      });

      it('is content-available with no title, body or mutable content on iOS for a quiet wake', () => {
        const message = wakeMessage(record({ platform: 'ios' }), VECTOR.id, 'quiet');
        expect(message).toEqual({
          to: TOKEN,
          data: data('quiet'),
          priority: 'normal',
          _contentAvailable: true,
          ttl: 60,
        });
        expect(message).not.toHaveProperty('title');
        expect(message).not.toHaveProperty('body');
        expect(message).not.toHaveProperty('mutableContent');
      });

      it('is a visible message with a fixed generic text and mutable content on iOS for a visible wake', () => {
        const message = wakeMessage(record({ platform: 'ios' }), VECTOR.id, 'visible');
        expect(message).toMatchObject({
          to: TOKEN,
          data: data('visible'),
          mutableContent: true,
          priority: 'high',
          ttl: 60,
        });
        expect(typeof message.title).toBe('string');
        expect(typeof message.body).toBe('string');
      });

      it('is data only on Android for a visible wake, which the phone draws itself', () => {
        const message = wakeMessage(record({ platform: 'android' }), VECTOR.id, 'visible');
        expect(message).toEqual({ to: TOKEN, data: data('visible'), priority: 'high', ttl: 60 });
      });
    });

    describe('worker wiring', () => {
      function env(admitted: boolean) {
        const limited: string[] = [];
        const reached: { id: string; method: string; body: string }[] = [];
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
            get: () => ({ fetch: async () => new Response('room') }),
          },
          WAKES: {
            idFromName: (name: string) => name,
            get: (id: string) => ({
              fetch: async (request: Request) => {
                reached.push({ id, method: request.method, body: await request.text() });
                return new Response(null, { status: 202 });
              },
            }),
          },
        };
      }

      const call = (
        method: string,
        headers: Record<string, string> = {},
        path = `/link/wake/${VECTOR.id}`
      ) =>
        new Request(`https://auth.veloq.fit${path}`, {
          method,
          headers: { 'CF-Connecting-IP': '203.0.113.7', ...headers },
          ...(method === 'GET' || method === 'OPTIONS' ? {} : { body: '{}' }),
        });

      it('limits the address before the wake object is reached', async () => {
        const link = env(false);
        const response = await worker.fetch(call('POST', { Origin: ORIGIN }), link);
        expect(response.status).toBe(429);
        expect(link.reached).toEqual([]);
      });

      it('passes an admitted request to the object named by the wake id', async () => {
        const link = env(true);
        await worker.fetch(call('POST', { Origin: ORIGIN }), link);
        expect(link.reached).toEqual([{ id: VECTOR.id, method: 'POST', body: '{}' }]);
      });

      it('answers the preflight for the connect page origin and no other', async () => {
        const link = env(true);
        const allowed = await worker.fetch(
          call('OPTIONS', { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' }),
          link
        );
        expect(allowed.status).toBe(204);
        expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
        expect(allowed.headers.get('Access-Control-Allow-Methods')).toBe('POST');
        const other = await worker.fetch(
          call('OPTIONS', {
            Origin: 'https://example.org',
            'Access-Control-Request-Method': 'POST',
          }),
          link
        );
        expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
        expect(link.reached).toEqual([]);
      });

      it('answers the command on its default loopback port, by either name, and no other port', async () => {
        const link = env(true);
        for (const origin of ['http://127.0.0.1:29171', 'http://localhost:29171']) {
          const preflight = await worker.fetch(
            call('OPTIONS', { Origin: origin, 'Access-Control-Request-Method': 'POST' }),
            link
          );
          expect(preflight.status).toBe(204);
          expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(origin);
          const wake = await worker.fetch(call('POST', { Origin: origin }), link);
          expect(wake.headers.get('Access-Control-Allow-Origin')).toBe(origin);
        }
        const otherPort = await worker.fetch(
          call('POST', { Origin: 'http://127.0.0.1:8787' }),
          link
        );
        expect(otherPort.headers.get('Access-Control-Allow-Origin')).toBeNull();
      });

      it('allows the page origin on a wake answer and none on a registration or removal', async () => {
        const link = env(true);
        const wake = await worker.fetch(call('POST', { Origin: ORIGIN }), link);
        expect(wake.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
        const put = await worker.fetch(call('PUT', { Origin: ORIGIN }), link);
        expect(put.headers.get('Access-Control-Allow-Origin')).toBeNull();
        const del = await worker.fetch(call('DELETE', { Origin: ORIGIN }), link);
        expect(del.headers.get('Access-Control-Allow-Origin')).toBeNull();
      });

      it('refuses a method the wake route does not serve', async () => {
        const link = env(true);
        const response = await worker.fetch(call('GET'), link);
        expect(response.status).toBe(405);
        expect(link.reached).toEqual([]);
      });

      it('does not take a short room path for a wake', async () => {
        const link = env(true);
        const response = await worker.fetch(call('GET', {}, '/link/wake'), link);
        expect(response.status).toBe(404);
        expect(link.reached).toEqual([]);
      });
    });
  });
});

describe('linkRelaySeats', () => {
  describe('linkRelaySeats', () => {
    /**
     * Scenario: a socket whose path died silently, or that the runtime has already
     * closed, is still listed by the room. Expected behaviour: such a seat is not
     * counted, not announced to, and never makes a join fail.
     */

    describe('link relay seats', () => {
      it('does not count a closed socket or one silent past the limit', () => {
        const seats = [
          { joined: 1, open: false, lastPing: NOW },
          { joined: 2, open: true, lastPing: NOW - SILENCE_LIMIT_MS - 1 },
          { joined: 3, open: true, lastPing: NOW - SILENCE_LIMIT_MS },
        ];
        expect(present(seats, NOW).map((seat) => seat.joined)).toEqual([3]);
      });

      it('counts a seat that never pinged', () => {
        const seats = [{ joined: 1, open: true, lastPing: null }];
        expect(present(seats, NOW)).toEqual(seats);
      });

      it('does not tell a newcomer a closed seat is a peer', () => {
        const phone = peer();
        const live = present(
          [
            { joined: 1, open: false, lastPing: null, socket: peer() },
            { joined: 2, open: true, lastPing: NOW, socket: phone },
          ],
          NOW
        );
        announce(live.map((seat) => seat.socket));
        expect(phone.received).toEqual([]);
      });

      it('displaces the stale seat, not the oldest live one, for a third join', () => {
        const seats = [
          { joined: 1, open: true, lastPing: NOW },
          { joined: 2, open: true, lastPing: NOW - SILENCE_LIMIT_MS - 1 },
        ];
        expect(displaced(present(seats, NOW))).toEqual([]);
        const full = [...seats, { joined: 3, open: true, lastPing: NOW }];
        expect(displaced(present(full, NOW)).map((seat) => seat.joined)).toEqual([1]);
      });

      it('admits a join whose only other socket throws on send', () => {
        const joiner = peer();
        expect(() => announce([throwing(), joiner])).not.toThrow();
        expect(joiner.received).toEqual([JSON.stringify({ type: 'peer' })]);
      });

      it('answers the ping text with the pong text', () => {
        expect(JSON.parse(PING)).toEqual({ type: 'ping' });
        expect(JSON.parse(PONG)).toEqual({ type: 'pong' });
      });
    });

    describe('link room join', () => {
      const { LinkRoom } = require('../../../oauth-proxy/src/link/worker');

      function socket(options: { open: boolean; throws?: boolean; lastPing?: number | null }) {
        const sent: string[] = [];
        let attachment: unknown = { sent: 0, joined: 1 };
        return {
          sent,
          readyState: options.open ? 1 : 3,
          send: (message: string) => {
            if (options.throws) throw new TypeError('closed');
            sent.push(message);
          },
          close: jest.fn(),
          serializeAttachment: (value: unknown) => {
            attachment = value;
          },
          deserializeAttachment: () => attachment,
        };
      }

      it('sets the ping auto-response, and a join beside a dead socket answers 101 with one new seat', async () => {
        workers().WebSocket = { READY_STATE_OPEN: 1 };
        const dead = socket({ open: false, throws: true });
        const accepted: unknown[] = [];
        workers().WebSocketRequestResponsePair = function (request: string, response: string) {
          return { request, response };
        };
        const client = {};
        const server = socket({ open: true });
        workers().WebSocketPair = function () {
          return { 0: client, 1: server };
        };
        const autoResponses: unknown[] = [];
        const ctx = {
          setWebSocketAutoResponse: (value: unknown) => autoResponses.push(value),
          getWebSockets: () => [dead, ...accepted],
          acceptWebSocket: (value: unknown) => accepted.push(value),
          getWebSocketAutoResponseTimestamp: () => null,
          storage: { getAlarm: async () => 1, setAlarm: async () => undefined },
        };
        const room = new LinkRoom(ctx, {});
        expect(autoResponses).toEqual([{ request: PING, response: PONG }]);

        const upgrade = new Request('https://x/link/r', { headers: { Upgrade: 'websocket' } });
        // Node's Response refuses status 101, which the Workers runtime returns for an accepted upgrade.
        const RealResponse = globalThis.Response;
        globalThis.Response = class extends RealResponse {
          constructor(body?: BodyInit | null, init?: ResponseInit) {
            super(body, init?.status === 101 ? { ...init, status: 200 } : init);
          }
        } as typeof Response;
        let response: Response;
        try {
          response = await room.fetch(upgrade);
        } finally {
          globalThis.Response = RealResponse;
        }
        expect(response.status).toBe(200);
        expect(accepted).toEqual([server]);
      });

      function roomWith(sockets: ReturnType<typeof socket>[], deleteAll = jest.fn()) {
        workers().WebSocket = { READY_STATE_OPEN: 1 };
        workers().WebSocketRequestResponsePair = function (request: string, response: string) {
          return { request, response };
        };
        const ctx = {
          setWebSocketAutoResponse: () => undefined,
          getWebSockets: () => sockets,
          getWebSocketAutoResponseTimestamp: () => null,
          storage: { deleteAll },
        };
        return new LinkRoom(ctx, {});
      }

      it('closes a peer with 1008 once it has sent more frames than the budget, whatever they are', () => {
        const junk = socket({ open: true });
        const room = roomWith([junk]);
        for (let i = 0; i < MAX_MESSAGES_PER_PEER; i += 1) room.webSocketMessage(junk, 'rubbish');
        expect(junk.close).not.toHaveBeenCalled();
        room.webSocketMessage(junk, 'rubbish');
        expect(junk.close).toHaveBeenCalledWith(1008, 'Message budget spent');
      });

      it('counts an oversized frame against the budget without reading it', () => {
        const junk = socket({ open: true });
        const room = roomWith([junk]);
        const huge = 'x'.repeat(MAX_MESSAGE_BYTES + 1);
        for (let i = 0; i <= MAX_MESSAGES_PER_PEER; i += 1) room.webSocketMessage(junk, huge);
        expect(junk.close).toHaveBeenCalledWith(1008, 'Message budget spent');
      });

      it('empties the room storage when the room expires', async () => {
        const open = socket({ open: true });
        const deleteAll = jest.fn();
        const room = roomWith([open], deleteAll);
        await room.alarm();
        expect(open.close).toHaveBeenCalledWith(1001, 'Room expired');
        expect(deleteAll).toHaveBeenCalledTimes(1);
      });
    });
  });
});
