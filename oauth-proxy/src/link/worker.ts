/**
 * The link routes of the auth worker: a WebSocket room per pair at
 * `/link/<room>`, and a wake record per link at `/link/wake/<id>`.
 *
 * They forward only what `room.ts` lets through and record no traffic. The
 * worker has observability off in `wrangler.toml` and this directory makes no
 * logging call, so no request, address or payload is kept. The only thing held
 * is a link's wake record, whose rules are in `wake.ts`.
 */

import { DurableObject } from 'cloudflare:workers';

import { sendPush } from '../expoPush';
import { readCappedText, REQUEST_BODY_LIMIT_BYTES } from '../http';

import {
  PING,
  PONG,
  ROOM_TTL_MS,
  limited,
  announce,
  deliver,
  displaced,
  isRoomId,
  nextJoin,
  present,
  relay,
  type Presence,
} from './room';
import {
  handleWake,
  isWakeId,
  wakeOrigins,
  type PushOutcome,
  type WakePlatform,
  type WakeState,
  type WakeStore,
} from './wake';

/** The bindings the link routes read; the auth worker's own environment carries them. */
export interface LinkEnv {
  ROOMS: DurableObjectNamespace<LinkRoom>;
  WAKES: DurableObjectNamespace<LinkWake>;
  LINK_LIMIT: RateLimit;
  /** Extra origins a self-hosted page is served from, comma-separated. Unset for the deployed relay. */
  WAKE_ORIGINS?: string;
  /** The push-only Expo access token every request to Expo carries. */
  EXPO_ACCESS_TOKEN?: string;
}

interface Attachment {
  sent: number;
  joined: number;
  /** Set once the room has displaced this socket, so its own close says nothing more. */
  displaced?: boolean;
}

interface Seat extends Presence {
  socket: WebSocket;
  attachment: Attachment;
}

/** Every path the link routes own; the worker hands these over before any other routing. */
export const LINK_PREFIX = '/link/';
const PATH = /^\/link\/([^/]+)$/;
const WAKE_PATH = /^\/link\/wake\/([^/]+)$/;
const STATE_KEY = 'state';

const BYE = JSON.stringify({ type: 'bye' });

export class LinkRoom extends DurableObject<LinkEnv> {
  constructor(ctx: DurableObjectState, env: LinkEnv) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 });
    }
    const seated = this.seats();
    this.dropStale();
    const leaving = displaced(seated);
    for (const seat of leaving) {
      seat.socket.serializeAttachment({ ...seat.attachment, displaced: true } satisfies Attachment);
      try {
        seat.socket.close(1000, 'Replaced');
      } catch {
        // The alarm may have closed it already; its seat is leaving either way.
      }
    }
    if (leaving.length > 0) {
      for (const seat of seated) {
        if (!leaving.includes(seat)) deliver(seat.socket, BYE);
      }
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ sent: 0, joined: nextJoin(seated) } satisfies Attachment);
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
    }
    announce(this.live());
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    const attachment = socket.deserializeAttachment() as Attachment;
    const outcome = relay(socket, message, this.live(), attachment.sent);
    if (outcome === 'over budget') {
      socket.close(1008, 'Message budget spent');
      return;
    }
    // Every frame spends budget, forwarded or dropped, so a peer sending junk is closed.
    socket.serializeAttachment({ ...attachment, sent: attachment.sent + 1 } satisfies Attachment);
  }

  webSocketClose(socket: WebSocket, code: number): void {
    if ((socket.deserializeAttachment() as Attachment).displaced) return;
    for (const peer of this.live()) {
      if (peer !== socket) deliver(peer, BYE);
    }
    socket.close(code === 1005 ? 1000 : code, 'Closed');
  }

  async alarm(): Promise<void> {
    for (const peer of this.ctx.getWebSockets()) peer.close(1001, 'Room expired');
    // The alarm is the room's only stored state; deleting it leaves the object nothing to keep.
    await this.ctx.storage.deleteAll();
  }

  /** The sockets that hold a seat: open, not displaced, and not silent past the limit. */
  private seats(): Seat[] {
    const seats: Seat[] = [];
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as Attachment;
      if (attachment.displaced) continue;
      seats.push({
        socket,
        attachment,
        joined: attachment.joined,
        open: socket.readyState === WebSocket.READY_STATE_OPEN,
        lastPing: this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? null,
      });
    }
    return present(seats, Date.now());
  }

  /** Close the sockets `seats` no longer counts, leaving without a `bye`. */
  private dropStale(): void {
    const counted = new Set(this.live());
    for (const socket of this.ctx.getWebSockets()) {
      if (counted.has(socket)) continue;
      const attachment = socket.deserializeAttachment() as Attachment;
      if (attachment.displaced) continue;
      socket.serializeAttachment({ ...attachment, displaced: true } satisfies Attachment);
      try {
        socket.close(1001, 'Silent');
      } catch {
        // Already closed.
      }
    }
  }

  private live(): WebSocket[] {
    return this.seats().map((seat) => seat.socket);
  }
}

/** One link's wake record, held under one key and dropped by its alarm. */
export class LinkWake extends DurableObject<LinkEnv> {
  async fetch(request: Request): Promise<Response> {
    const id = new URL(request.url).pathname.split('/').pop() ?? '';
    const body = await readCappedText(request, REQUEST_BODY_LIMIT_BYTES);
    if (body === null) return new Response('Bad request', { status: 400 });
    const answer = await handleWake(
      { method: request.method, id, body },
      Date.now(),
      this.store(),
      (message, platform) => pushOnce(message, platform, this.env.EXPO_ACCESS_TOKEN)
    );
    return new Response(answer.body || null, { status: answer.status });
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }

  private store(): WakeStore {
    const storage = this.ctx.storage;
    return {
      get: () => storage.get<WakeState>(STATE_KEY),
      put: (state) => storage.put(STATE_KEY, state),
      delete: () => storage.deleteAll(),
      setAlarm: (at) => storage.setAlarm(at),
    };
  }
}

/** Hands one message to the push service and reads whether the device is still registered. */
async function pushOnce(
  message: Record<string, unknown>,
  platform: WakePlatform,
  accessToken: string | undefined
): Promise<PushOutcome> {
  return (await sendPush(message, { path: 'wake', platform, legacy: false, accessToken })).outcome;
}

/** The headers that let the connect page read a wake answer, for its own origin only. */
function pageHeaders(request: Request, env: LinkEnv, extra: Record<string, string> = {}): Headers {
  const headers = new Headers({ Vary: 'Origin', ...extra });
  const origin = request.headers.get('Origin');
  if (origin !== null && wakeOrigins(env.WAKE_ORIGINS).includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
  }
  return headers;
}

async function wakeRoute(request: Request, env: LinkEnv, id: string): Promise<Response> {
  const { method } = request;
  if (method === 'OPTIONS') {
    const headers = pageHeaders(request, env, {
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
    });
    if (!headers.has('Access-Control-Allow-Origin')) {
      headers.delete('Access-Control-Allow-Methods');
      headers.delete('Access-Control-Allow-Headers');
      headers.delete('Access-Control-Max-Age');
    }
    return new Response(null, { status: 204, headers });
  }
  if (method !== 'POST' && method !== 'PUT' && method !== 'DELETE') {
    return new Response('Method not allowed', { status: 405 });
  }
  // Only the page calls from a browser; the phone's registration and removal allow no origin.
  const headers = method === 'POST' ? pageHeaders(request, env) : new Headers();
  const stub = env.WAKES.get(env.WAKES.idFromName(id));
  const answer = await stub.fetch(request);
  return new Response(answer.body, { status: answer.status, headers });
}

/**
 * Answers a request under `LINK_PREFIX`: the wake route with its own preflight,
 * or a room, each behind the per-address limit. Any other link path is not found.
 */
export async function handleLink(request: Request, env: LinkEnv): Promise<Response> {
  const wakeMatch = WAKE_PATH.exec(new URL(request.url).pathname);
  if (wakeMatch) {
    if (!isWakeId(wakeMatch[1])) return new Response('Not found', { status: 404 });
    if (!(await limited(env.LINK_LIMIT, request))) {
      return new Response('Too many requests', {
        status: 429,
        headers: request.method === 'POST' ? pageHeaders(request, env) : undefined,
      });
    }
    return wakeRoute(request, env, wakeMatch[1]);
  }
  const match = PATH.exec(new URL(request.url).pathname);
  if (!match || !isRoomId(match[1])) return new Response('Not found', { status: 404 });
  if (!(await limited(env.LINK_LIMIT, request))) {
    return new Response('Too many requests', { status: 429 });
  }
  return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request);
}
