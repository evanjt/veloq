import {
  WAKE_ORIGINS,
  wakeOrigins,
  WAKE_SKEW_SECS,
  handleWake,
  wakeMessage,
} from '../../../oauth-proxy/src/link/wake';
import type { WakeRecord, WakeState, WakeStore } from '../../../oauth-proxy/src/link/wake';
import { webcrypto } from 'node:crypto';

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
      wakeOrigins('https://connect.example.net, http://localhost:8080,https://connect.example.net')
    ).toEqual(['https://veloq.fit', 'https://connect.example.net', 'http://localhost:8080']);
  });

  it('ignores a wildcard, a path and a scheme that is not a web page', () => {
    expect(wakeOrigins('*, https://a.example.net/connect/, ftp://a.example.net, null')).toEqual([
      'https://veloq.fit',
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
      expect(store.state).toEqual({ key: VECTOR.keyHex, expires: VECTOR.at + 3600, removed: true });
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
        call('OPTIONS', { Origin: 'https://example.org', 'Access-Control-Request-Method': 'POST' }),
        link
      );
      expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(link.reached).toEqual([]);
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
