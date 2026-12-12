import { createClient, type Channel } from '../../../web/connect/client';
import {
  isCancelled,
  PAGE_MIN_PROTOCOL,
  PAGE_PROTOCOL,
  UnreadableReply,
  isSuperseded,
  step,
  type State,
} from '../../../web/connect/link';
import zlib from 'zlib';
import { NOT_CONNECTED } from '../../../web/connect/connection';

function channelOf() {
  const sent: { id?: number; method: string; params: { id?: number } }[] = [];
  const channel: Channel = {
    readyState: 'open',
    binaryType: 'blob',
    send: (text) => sent.push(JSON.parse(text)),
    onmessage: null,
  };
  return { channel, sent };
}

function channelOfConnectPageClient(readyState: Channel['readyState'] = 'open') {
  const sent: { id: number; method: string; params: object; protocol?: number }[] = [];
  const channel: Channel = {
    readyState,
    binaryType: 'blob',
    send: (text) => sent.push(JSON.parse(text)),
    onmessage: null,
  };
  return { channel, sent };
}

const GZIP = 1;

const LAST = 2;

function frame(id: number, seq: number, flags: number, body: Uint8Array) {
  const out = new Uint8Array(10 + body.length);
  const view = new DataView(out.buffer);
  view.setUint8(0, 1);
  view.setUint8(1, flags);
  view.setUint32(2, id);
  view.setUint32(6, seq);
  out.set(body, 10);
  return out;
}

const text = (body: object) => new TextEncoder().encode(JSON.stringify(body));

const reply = (body: { id: number; result?: unknown; error?: string }) =>
  frame(body.id, 0, LAST, text(body));

/**
 * Scenario: a view asked the phone for a read and went away before the phone
 * answered.
 *
 * Expected behaviour: aborting the ask's signal rejects its promise as
 * cancelled, tells the phone to cancel that request id, and ignores a reply
 * that comes later; an ask whose signal is already aborted sends nothing.
 */

describe('withdrawing an ask', () => {
  it('rejects as cancelled and sends a cancel for the ask id', async () => {
    const { channel, sent } = channelOf();
    const client = createClient(channel);
    const controller = new AbortController();
    const asked = client.ask('feed.summary', {} as never, undefined, controller.signal);
    const outcome = asked.catch((error) => error);
    controller.abort();
    expect(isCancelled(await outcome)).toBe(true);
    expect(sent[1]).toEqual({ method: 'cancel', params: { id: sent[0].id } });
  });

  vaultIt('sends no cancel when the ask was already answered', async () => {
    const { channel, sent } = channelOf();
    const client = createClient(channel);
    const controller = new AbortController();
    const asked = client.ask('feed.summary', {} as never, undefined, controller.signal);
    const id = sent[0].id as number;
    const body = new TextEncoder().encode(JSON.stringify({ id, result: 'week' }));
    const frame = new Uint8Array(10 + body.length);
    const view = new DataView(frame.buffer);
    view.setUint8(0, 1);
    view.setUint8(1, 2);
    view.setUint32(2, id);
    frame.set(body, 10);
    await client.settle(frame);
    await expect(asked).resolves.toBe('week');
    controller.abort();
    expect(sent).toHaveLength(1);
  });

  vaultIt('sends nothing for a signal that is already aborted', async () => {
    const { channel, sent } = channelOf();
    const client = createClient(channel);
    const controller = new AbortController();
    controller.abort();
    await expect(
      client.ask('feed.summary', {} as never, undefined, controller.signal)
    ).rejects.toMatchObject({ name: 'CancelledError' });
    expect(sent).toHaveLength(0);
  });
});

vaultDescribe('connectPageClient', () => {
  /**
   * Scenario: the connect page asks the phone over a data channel and matches
   * each reply to its ask by id.
   *
   * Expected behaviour: a reply for an id nothing asked is ignored. A message
   * that is not a frame of this protocol fails every ask in flight and reports
   * the phone as speaking another protocol, once per ask and never after a
   * hang-up. A reply with an error rejects its ask. A
   * hang-up rejects every pending ask with one error and a later reply for them
   * does nothing. An ask on a channel that is not open rejects without sending.
   * A reply cut into frames, gzipped or not, settles its ask once the last frame
   * is in.
   */

  /** A reply frame as the engine writes it: version, flags, request id, sequence, body. */

  describe('connect page protocol client', () => {
    it('sends an ask with a fresh id and resolves it with the reply result', async () => {
      const { channel, sent } = channelOfConnectPageClient();
      const client = createClient(channel);
      const first = client.ask('feed.page', {
        offset: 0,
        limit: 1,
        needle: '',
        sportFamilies: [],
        oldestTs: null,
        newestTs: null,
        minDistance: null,
        maxDistance: null,
        minMovingTime: null,
        maxMovingTime: null,
        sort: null,
        filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
        lean: false,
      });
      const second = client.askPairing('pair.status');
      expect(sent.map((message) => message.id)).toEqual([1, 2]);
      expect(sent[0]).toMatchObject({
        method: 'feed.page',
        params: {
          offset: 0,
          limit: 1,
          needle: '',
          sportFamilies: [],
          oldestTs: null,
          newestTs: null,
          minDistance: null,
          maxDistance: null,
          minMovingTime: null,
          maxMovingTime: null,
          sort: null,
          filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
          lean: false,
        },
      });
      expect(sent[1]).toMatchObject({ method: 'pair.status', params: {} });

      await client.settle(reply({ id: 2, result: 'waiting' }));
      await client.settle(reply({ id: 1, result: { cards: [] } }));
      await expect(second).resolves.toBe('waiting');
      await expect(first).resolves.toEqual({ cards: [] });
    });

    it('ignores a reply for an id nothing asked and a message that is neither text nor binary', async () => {
      const { channel } = channelOfConnectPageClient();
      const unreadable = jest.fn();
      const client = createClient(channel, unreadable);
      const pending = client.askPairing('pair.status');
      await client.settle(reply({ id: 99, result: 'stray' }));
      await client.settle(42);
      await client.settle(reply({ id: 1, result: 'confirmed' }));
      await expect(pending).resolves.toBe('confirmed');
      expect(unreadable).not.toHaveBeenCalled();
    });

    it.each([
      ['a message too short to be a frame', new Uint8Array(4)],
      [
        'a frame of another version',
        (() => {
          const other = reply({ id: 1, result: 'x' });
          other[0] = 2;
          return other;
        })(),
      ],
    ])('fails every ask in flight and reports another protocol on %s', async (_, message) => {
      const { channel } = channelOfConnectPageClient();
      const unreadable = jest.fn();
      const client = createClient(channel, unreadable);
      const asks = Promise.allSettled([
        client.askPairing('pair.status'),
        client.ask('activity.summary', { id: 'a1' }),
      ]);
      await client.settle(message);
      const settled = await asks;
      for (const outcome of settled) {
        expect(outcome.status).toBe('rejected');
        expect((outcome as PromiseRejectedResult).reason).toBeInstanceOf(UnreadableReply);
      }
      expect(unreadable).toHaveBeenCalled();
    });

    it('does not report another protocol after a hang-up', async () => {
      const { channel } = channelOfConnectPageClient();
      const unreadable = jest.fn();
      const client = createClient(channel, unreadable);
      const pending = client.askPairing('pair.status');
      client.hangUp();
      await client.settle('{}');
      await expect(pending).rejects.toThrow('hung up');
      expect(unreadable).not.toHaveBeenCalled();
    });

    it('rejects an ask whose reply carries an error', async () => {
      const { channel } = channelOfConnectPageClient();
      const client = createClient(channel);
      const pending = client.ask('activity.summary', { id: 'a1' });
      await client.settle(reply({ id: 1, error: 'no such activity' }));
      await expect(pending).rejects.toThrow('no such activity');
    });

    it('settles an ask once only', async () => {
      const { channel } = channelOfConnectPageClient();
      const client = createClient(channel);
      const pending = client.askPairing('pair.status');
      await client.settle(reply({ id: 1, result: 'first' }));
      await client.settle(reply({ id: 1, result: 'second' }));
      await expect(pending).resolves.toBe('first');
    });

    it('rejects every pending ask with one error on hang-up, and a later reply does nothing', async () => {
      const { channel } = channelOfConnectPageClient();
      const client = createClient(channel);
      const asks = [
        client.ask('feed.page', {
          offset: 0,
          limit: 1,
          needle: '',
          sportFamilies: [],
          oldestTs: null,
          newestTs: null,
          minDistance: null,
          maxDistance: null,
          minMovingTime: null,
          maxMovingTime: null,
          sort: null,
          filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
          lean: false,
        }),
        client.askPairing('pair.status'),
      ];
      const outcomes = Promise.allSettled(asks);
      client.hangUp();
      await client.settle(reply({ id: 1, result: 'late' }));
      const settled = await outcomes;
      expect(settled.map((outcome) => outcome.status)).toEqual(['rejected', 'rejected']);
      const reasons = settled.map((outcome) => (outcome as PromiseRejectedResult).reason);
      expect(reasons[0]).toBe(reasons[1]);
      expect((reasons[0] as Error).message).toBe('hung up');
    });

    it('rejects an ask after hang-up without sending', async () => {
      const { channel, sent } = channelOfConnectPageClient();
      const client = createClient(channel);
      client.hangUp();
      await expect(
        client.ask('feed.page', {
          offset: 0,
          limit: 1,
          needle: '',
          sportFamilies: [],
          oldestTs: null,
          newestTs: null,
          minDistance: null,
          maxDistance: null,
          minMovingTime: null,
          maxMovingTime: null,
          sort: null,
          filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
          lean: false,
        })
      ).rejects.toThrow(NOT_CONNECTED);
      expect(sent).toEqual([]);
    });

    it.each(['connecting', 'closing', 'closed'] as const)(
      'rejects an ask on a channel that is %s without sending',
      async (readyState) => {
        const { channel, sent } = channelOfConnectPageClient(readyState);
        const client = createClient(channel);
        await expect(
          client.ask('feed.page', {
            offset: 0,
            limit: 1,
            needle: '',
            sportFamilies: [],
            oldestTs: null,
            newestTs: null,
            minDistance: null,
            maxDistance: null,
            minMovingTime: null,
            maxMovingTime: null,
            sort: null,
            filters: {
              figures: [],
              sports: [],
              devices: [],
              flags: [],
              labels: [],
              importRun: null,
            },
            lean: false,
          })
        ).rejects.toThrow(NOT_CONNECTED);
        expect(sent).toEqual([]);
      }
    );

    it('takes its replies as array buffers from the channel it was given', async () => {
      const { channel } = channelOfConnectPageClient();
      const client = createClient(channel);
      expect(channel.binaryType).toBe('arraybuffer');
      const pending = client.askPairing('pair.status');
      const data = reply({ id: 1, result: 'declined' }).buffer;
      channel.onmessage?.({ data } as MessageEvent);
      await expect(pending).resolves.toBe('declined');
    });

    it('joins a reply cut into frames', async () => {
      const { channel } = channelOfConnectPageClient();
      const client = createClient(channel);
      const pending = client.ask('feed.page', {
        offset: 0,
        limit: 1,
        needle: '',
        sportFamilies: [],
        oldestTs: null,
        newestTs: null,
        minDistance: null,
        maxDistance: null,
        minMovingTime: null,
        maxMovingTime: null,
        sort: null,
        filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
        lean: false,
      });
      const whole = text({ id: 1, result: { cards: [{ id: 'a1' }] } });
      const half = Math.floor(whole.length / 2);
      await client.settle(frame(1, 0, 0, whole.slice(0, half)));
      await client.settle(frame(1, 1, LAST, whole.slice(half)));
      await expect(pending).resolves.toEqual({ cards: [{ id: 'a1' }] });
    });

    it('inflates a gzipped reply cut into frames', async () => {
      const { channel } = channelOfConnectPageClient();
      const client = createClient(channel);
      const pending = client.ask('feed.page', {
        offset: 0,
        limit: 1,
        needle: '',
        sportFamilies: [],
        oldestTs: null,
        newestTs: null,
        minDistance: null,
        maxDistance: null,
        minMovingTime: null,
        maxMovingTime: null,
        sort: null,
        filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
        lean: false,
      });
      const cards = Array.from({ length: 500 }, (_, k) => ({ id: `a${k}` }));
      const packed = new Uint8Array(zlib.gzipSync(text({ id: 1, result: { cards } })));
      const half = packed.length >> 1;
      await client.settle(frame(1, 0, GZIP, packed.slice(0, half)));
      await client.settle(frame(1, 1, GZIP | LAST, packed.slice(half)));
      await expect(pending).resolves.toEqual({ cards });
    });

    it('withdraws the earlier ask in a slot with a cancel and settles only the later one', async () => {
      const { channel, sent } = channelOfConnectPageClient();
      const client = createClient(channel);
      const first = client.ask('activity.summary', { id: 'a1' }, 'detail').catch((e: unknown) => e);
      const other = client.ask('activity.summary', { id: 'b1' }, 'feed');
      const second = client.ask('activity.summary', { id: 'a2' }, 'detail');
      expect(sent).toEqual([
        { id: 1, method: 'activity.summary', params: { id: 'a1' }, protocol: PAGE_PROTOCOL },
        { id: 2, method: 'activity.summary', params: { id: 'b1' }, protocol: PAGE_PROTOCOL },
        { method: 'cancel', params: { id: 1 } },
        { id: 3, method: 'activity.summary', params: { id: 'a2' }, protocol: PAGE_PROTOCOL },
      ]);
      expect(isSuperseded(await first)).toBe(true);
      await client.settle(reply({ id: 1, result: { movingTime: 1 } }));
      await client.settle(reply({ id: 3, result: { movingTime: 3 } }));
      await client.settle(reply({ id: 2, result: { movingTime: 2 } }));
      await expect(second).resolves.toEqual({ movingTime: 3 });
      await expect(other).resolves.toEqual({ movingTime: 2 });
    });

    it('hands the phone word that its library changed to the session and settles no ask with it', async () => {
      const { channel } = channelOfConnectPageClient();
      const changed = jest.fn();
      const client = createClient(channel, () => {}, changed);
      const pending = client.askPairing('pair.status');
      await client.settle(frame(0, 0, LAST, text({ event: 'changed', generation: 4 })));
      expect(changed).toHaveBeenCalledTimes(1);
      await client.settle(reply({ id: 1, result: 'waiting' }));
      await expect(pending).resolves.toBe('waiting');

      client.hangUp();
      await client.settle(frame(0, 0, LAST, text({ event: 'changed', generation: 5 })));
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('hands the reason the phone gives for leaving to the session, and not after a hang-up', async () => {
      const { channel } = channelOfConnectPageClient();
      const farewell = jest.fn();
      const changed = jest.fn();
      const client = createClient(channel, () => {}, changed, farewell);
      await client.settle(frame(0, 0, LAST, text({ event: 'farewell', reason: 'background' })));
      expect(farewell).toHaveBeenCalledWith('background');
      expect(changed).not.toHaveBeenCalled();
      client.hangUp();
      await client.settle(frame(0, 0, LAST, text({ event: 'farewell', reason: 'removed' })));
      expect(farewell).toHaveBeenCalledTimes(1);
    });
  });

  describe('connect page against a phone on each supported version', () => {
    /** The reply `text` as this version's message: one text message, or one last frame. */
    function wire(version: number, body: object): string | Uint8Array {
      return version >= 3 ? reply(body as { id: number }) : JSON.stringify(body);
    }

    /** A phone that speaks `version` alone, as its app did when it shipped. */
    function phone(version: number) {
      const { channel, sent } = channelOfConnectPageClient();
      const respond = (request: { id: number; method: string }) => {
        const result =
          request.method === 'link.hello'
            ? {
                protocol: version,
                app: '0.4.0',
                methods: ['link.hello', 'feed.page'],
              }
            : { cards: [{ id: 'i1' }], matchedCount: 1, hasMore: false };
        return wire(version, { id: request.id, result });
      };
      return { channel, sent, respond };
    }

    it.each([PAGE_MIN_PROTOCOL, PAGE_PROTOCOL])(
      "connects to a phone on version %i and loads the feed through that version's decoder",
      async (version) => {
        const { channel, sent, respond } = phone(version);
        const client = createClient(channel);

        const hello = client.ask('link.hello', {
          protocol: PAGE_PROTOCOL,
          minProtocol: PAGE_MIN_PROTOCOL,
          page: 'test',
          client: null,
        });
        await client.settle(respond(sent[0]));
        const answer = await hello;

        let state: State = {
          name: 'connected',
          phone: 'p',
          attempt: 0,
          methods: null,
          version: null,
        };
        const next = step(state, {
          type: 'hello',
          protocol: answer.protocol,
          methods: answer.methods,
        });
        state = next.state;
        expect(state).toMatchObject({ name: 'connected', version });
        for (const effect of next.effects) {
          if (effect.do === 'speak') client.speak(effect.version);
        }

        const page = client.ask('feed.page', {
          offset: 0,
          limit: 50,
          needle: '',
          sportFamilies: [],
          oldestTs: null,
          newestTs: null,
          minDistance: null,
          maxDistance: null,
          minMovingTime: null,
          maxMovingTime: null,
          sort: null,
          filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
          lean: false,
        });
        expect(sent[1].protocol).toBe(version);
        await client.settle(respond(sent[1]));
        await expect(page).resolves.toMatchObject({ cards: [{ id: 'i1' }] });
      }
    );

    it('names the newest version in every request until a version is agreed', () => {
      const { channel, sent } = channelOfConnectPageClient();
      const client = createClient(channel);
      void client.askPairing('pair.status').catch(() => {});
      expect(sent[0].protocol).toBe(PAGE_PROTOCOL);
    });

    it('reports another protocol for a text reply to a page that agreed on the framed version', async () => {
      const { channel } = channelOfConnectPageClient();
      const unreadable = jest.fn();
      const client = createClient(channel, unreadable);
      client.speak(3);
      const pending = client.askPairing('pair.status').catch((error: unknown) => error);
      await client.settle(JSON.stringify({ id: 1, result: 'waiting' }));
      expect(await pending).toBeInstanceOf(UnreadableReply);
      expect(unreadable).toHaveBeenCalled();
    });
  });
});
