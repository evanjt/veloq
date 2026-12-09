/**
 * Scenario: a socket whose path died silently, or that the runtime has already
 * closed, is still listed by the room. Expected behaviour: such a seat is not
 * counted, not announced to, and never makes a join fail.
 */

import {
  PING,
  PONG,
  SILENCE_LIMIT_MS,
  announce,
  displaced,
  present,
  type Peer,
} from '../../../oauth-proxy/src/link/room';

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
});
