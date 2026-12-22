/**
 * Whether the phone's link controller notices a relay seat whose network path
 * went silent, against the live relay.
 *
 * Two phones, each the app's own `createRemoteLink` with a stub engine:
 * - `silenced` reaches the relay through a local TCP proxy that, on cue, stops
 *   forwarding in both directions without closing anything, as a NAT mapping
 *   that expired or a Wi-Fi path that died does;
 * - `control` reaches the relay directly.
 * A page is a bare socket that joins a room, records whether the relay says
 * the phone is there (`peer`) and, if so, sends an offer and waits for the
 * stub's answer.
 *
 * Usage: node measure/run.mjs [--alarm-wait-ms N]
 */

import { connect as netConnect, createServer, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { randomBytes } from 'node:crypto';
import { Agent } from 'node:https';
import WebSocket from 'ws';

import {
  createRemoteLink,
  type RelaySocket,
} from '../src/features/settings/lib/deviceLink/remoteLink';

const HOST = 'auth.veloq.fit';
const RELAY = `wss://${HOST}/link/`;
const ROOM_TTL_MS = 10 * 60 * 1000;

const started = Date.now();
const at = () => `${((Date.now() - started) / 1000).toFixed(1).padStart(7)}s`;
const log = (who: string, line: string) => console.log(`${at()} ${who.padEnd(9)} ${line}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const roomId = () => randomBytes(18).toString('base64url');

/** A TCP proxy to the relay whose open connections can be frozen in place. */
function freezableProxy() {
  const pairs: { client: Socket; upstream: Socket; frozen: boolean }[] = [];
  const server = createServer((client) => {
    const upstream = netConnect(443, HOST);
    const pair = { client, upstream, frozen: false };
    pairs.push(pair);
    client.on('data', (chunk) => {
      if (!pair.frozen) upstream.write(chunk);
    });
    upstream.on('data', (chunk) => {
      if (!pair.frozen) client.write(chunk);
    });
    // A frozen path passes nothing, not even a close: both ends stay open.
    client.on('close', () => pair.frozen || upstream.destroy());
    upstream.on('close', () => pair.frozen || client.destroy());
    client.on('error', () => {});
    upstream.on('error', () => {});
  });
  return {
    listen: () =>
      new Promise<number>((resolve) =>
        server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port))
      ),
    freezeAll: () => {
      for (const pair of pairs) pair.frozen = true;
      return pairs.length;
    },
    close: () => server.close(),
  };
}

/** An agent whose every connection runs through the proxy, TLS still to the relay's name. */
function proxiedAgent(proxyPort: number): Agent {
  const agent = new Agent();
  (agent as unknown as { createConnection: () => Socket }).createConnection = () =>
    tlsConnect({ socket: netConnect(proxyPort, '127.0.0.1'), servername: HOST });
  return agent;
}

function relaySocket(who: string, url: string, proxyPort: number | null): RelaySocket {
  const options = proxyPort === null ? {} : { agent: proxiedAgent(proxyPort) };
  const ws = new WebSocket(url, options as WebSocket.ClientOptions);
  const socket: RelaySocket = {
    send: (message) => ws.send(message),
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
  };
  ws.on('open', () => {
    log(who, 'phone socket open');
    socket.onopen?.();
  });
  ws.on('message', (data) => {
    const text = data.toString();
    log(who, `phone got ${text.slice(0, 40)}`);
    socket.onmessage?.({ data: text });
  });
  ws.on('close', (code) => {
    log(who, `phone socket closed ${code}`);
    socket.onclose?.();
  });
  ws.on('error', (error) => log(who, `phone socket error ${error.message}`));
  return socket;
}

function phone(who: string, room: string, proxyPort: number | null) {
  return createRemoteLink({
    engine: {
      linkedRooms: () => [room],
      acceptOffer: async (_room, _offer) => JSON.stringify({ type: 'answer', sdp: 'v=0 stub' }),
      disconnectAll: () => {},
      setInFront: () => {},
      connectedCount: () => 0,
      transferUnderWay: () => false,
    },
    relayUrl: RELAY,
    open: (url) => relaySocket(who, url, proxyPort),
    keepAwake: { on: () => {}, off: () => {} },
  });
}

type PageResult = 'answered' | 'peer, no answer' | 'no peer';

/** A page joins `room`, offers when told the phone is there, and reports what came back. */
function page(who: string, room: string, waitMs: number): Promise<PageResult> {
  return new Promise((resolve) => {
    const ws = new WebSocket(RELAY + room);
    let result: PageResult = 'no peer';
    const finish = () => {
      clearTimeout(timer);
      ws.close();
      log(who, `page result: ${result}`);
      resolve(result);
    };
    const timer = setTimeout(finish, waitMs);
    ws.on('open', () => log(who, 'page joined'));
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as { type: string };
      log(who, `page got ${message.type}`);
      if (message.type === 'peer') {
        result = 'peer, no answer';
        ws.send(JSON.stringify({ type: 'offer', sdp: 'v=0 stub' }));
      } else if (message.type === 'answer') {
        result = 'answered';
        finish();
      }
    });
    ws.on('error', (error) => log(who, `page error ${error.message}`));
  });
}

async function main() {
  const alarmArg = process.argv.indexOf('--alarm-wait-ms');
  const alarmWait = alarmArg > 0 ? Number(process.argv[alarmArg + 1]) : ROOM_TTL_MS + 60_000;
  const proxy = freezableProxy();
  const port = await proxy.listen();
  const silencedRoom = roomId();
  const controlRoom = roomId();
  const silenced = phone('silenced', silencedRoom, port);
  const control = phone('control', controlRoom, null);

  silenced.foreground();
  control.foreground();
  await sleep(5_000);
  const baseline = await page('page', silencedRoom, 20_000);
  const controlBaseline = await page('page/c', controlRoom, 20_000);

  log('proxy', `froze ${proxy.freezeAll()} connection(s)`);
  await sleep(60_000);
  const deadSeat = await page('page', silencedRoom, 25_000);

  const untilAlarm = alarmWait - (Date.now() - started);
  log('wait', `${Math.round(untilAlarm / 1000)} s, past the room alarm`);
  await sleep(Math.max(untilAlarm, 0));
  const afterAlarm = await page('page', silencedRoom, 30_000);
  const controlAfterAlarm = await page('page/c', controlRoom, 30_000);

  log('silenced', 'refresh(), as the linked devices screen calls');
  silenced.refresh();
  await sleep(3_000);
  const afterRefresh = await page('page', silencedRoom, 20_000);

  log('silenced', 'background() then foreground(), as the app leaving and coming back');
  silenced.background();
  silenced.foreground();
  await sleep(5_000);
  const afterNudge = await page('page', silencedRoom, 20_000);

  console.log(
    JSON.stringify(
      {
        baseline,
        controlBaseline,
        deadSeat,
        afterAlarm,
        controlAfterAlarm,
        afterRefresh,
        afterNudge,
      },
      null,
      1
    )
  );
  silenced.background();
  control.background();
  proxy.close();
  process.exit(0);
}

void main();
