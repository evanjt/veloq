import {
  createRemoteLink,
  DIRECT_GRACE_MS,
  MAX_OFFER_BYTES,
  PAIRING_LOCAL_WAIT_MS,
  WAKE_OFFER_WAIT_MS,
  WAKE_WINDOW_MS,
  type RelaySocket,
  type RemoteLinkEngine,
} from '@/features/settings/lib/deviceLink/remoteLink';
import { remoteLink } from '@/features/settings/lib/deviceLink/remoteLinkSession';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { DisconnectReason, LinkWakePlatform, remote } from 'veloqrs';
import { createNameAnnouncement } from '@/features/settings/lib/deviceLink/linkAnnouncement';
import { HEARTBEAT_MS, PING, PONG } from '@/shared/link/relayHeartbeat';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('expo-keep-awake', () => ({
  ...jest.requireActual('expo-keep-awake'),
  activateKeepAwakeAsync: jest.fn(async () => {}),
  deactivateKeepAwake: jest.fn(async () => {}),
}));
jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () => ({
  ...jest.requireActual('@/features/settings/lib/notifications/pushTokenRegistration'),
  getExpoPushToken: jest.fn(async () => 'ExponentPushToken[orchard-bell]'),
}));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => {}),
  removeSetting: jest.fn(async () => {}),
}));

const RELAY = 'wss://relay.test/link/';
const ROOM_A = 'room-aaaaaaaaaaaaaaaaaaaaaa';
const ROOM_B = 'room-bbbbbbbbbbbbbbbbbbbbbb';

class FakeSocket implements RelaySocket {
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {}
  send(message: string) {
    this.sent.push(message);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  receive(message: string) {
    this.onmessage?.({ data: message });
  }
  drop() {
    this.closed = true;
    this.onclose?.();
  }
}

const up = (count: number) =>
  Array.from({ length: count }, (_, at) => ({ name: `Laptop ${at + 1}`, kind: 'browser' }));

const flush = () =>
  new Promise<void>((resolve) => jest.requireActual('timers').setImmediate(resolve));

function harness(
  rooms: string[],
  diagnose?: (line: string) => void,
  wakeToken?: () => Promise<string | null>
) {
  const opened: FakeSocket[] = [];
  const toggle = { direct: false, refused: false, promptUp: false };
  const keepAwake = { on: jest.fn(), off: jest.fn() };
  const multicast = { hold: jest.fn() };
  const names = { sync: jest.fn() };
  const engine: RemoteLinkEngine & { rooms: string[]; relays: Record<string, string> } = {
    rooms,
    relays: {},
    linkedRooms: jest.fn(() => engine.rooms),
    relayForRoom: jest.fn((room: string) => engine.relays[room] ?? RELAY),
    acceptOffer: jest.fn(async (_room: string, offer: string) => {
      if (offer.includes('stranger')) throw new Error('not linked');
      return JSON.stringify({ type: 'answer', sdp: 'v=0 answer' });
    }),
    disconnectAll: jest.fn(),
    setInFront: jest.fn(),
    connectedClients: jest.fn(() => []),
    roomsConnectedDirectly: jest.fn(() => []),
    transferUnderWay: jest.fn(() => false),
    directListen: jest.fn(async (open: boolean) => open),
    pairingAdmitted: jest.fn(() => false),
    setWakeToken: jest.fn(),
  };
  const link = createRemoteLink({
    engine,
    multicast,
    names,
    direct: () => toggle.direct,
    refused: () => toggle.refused,
    promptUp: () => toggle.promptUp,
    wakeToken,
    diagnose,
    open: (url) => {
      const socket = new FakeSocket(url);
      opened.push(socket);
      return socket;
    },
    keepAwake,
  });
  const live = () => opened.filter((socket) => !socket.closed);
  return { engine, keepAwake, link, multicast, names, opened, live, toggle };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('remote link relays', () => {
  const OWN = 'wss://relay.example.org/rooms/';

  it('sits in each linked room on the relay the engine names for it', () => {
    const { engine, link, live } = harness([ROOM_A, ROOM_B]);
    engine.relays[ROOM_B] = OWN;
    link.foreground();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A, OWN + ROOM_B]);
  });

  it('waits in a pairing room on the relay its invitation named', () => {
    const { engine, link, live } = harness([]);
    engine.relays[ROOM_A] = OWN;
    link.foreground();
    link.join(ROOM_A);
    expect(live().map((socket) => socket.url)).toEqual([OWN + ROOM_A]);
  });

  it('opens no socket for a room whose relay the engine cannot name, and sits again once it can', () => {
    const { engine, link, opened, live } = harness([ROOM_A]);
    engine.relayForRoom = jest.fn(() => {
      throw new Error('engine unavailable');
    });
    link.foreground();
    expect(opened).toHaveLength(0);
    engine.relayForRoom = jest.fn(() => RELAY);
    jest.advanceTimersByTime(5_000);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('serves no wake in a room whose relay the engine cannot name', async () => {
    const { engine, link, opened } = harness([ROOM_A]);
    engine.relayForRoom = jest.fn(() => {
      throw new Error('engine unavailable');
    });
    await expect(link.serveWake(ROOM_A, Date.now() + 15_000)).resolves.toBe(false);
    expect(opened).toHaveLength(0);
  });

  it('serves a wake in a room on the relay of its link', async () => {
    const { engine, link, opened } = harness([ROOM_A]);
    engine.relays[ROOM_A] = OWN;
    const served = link.serveWake(ROOM_A, Date.now() + 15_000);
    expect(opened.map((socket) => socket.url)).toEqual([OWN + ROOM_A]);
    link.closeWakes();
    await served;
  });
});

describe('remote link heartbeat', () => {
  it('pings every beat from open', () => {
    const { link, live } = harness([ROOM_A]);
    link.foreground();
    const [socket] = live();
    socket.open();
    jest.advanceTimersByTime(HEARTBEAT_MS * 2);
    expect(socket.sent.filter((m) => m === PING)).toHaveLength(2);
  });

  it('replaces a seat that hears nothing, without any close, and ignores its late close', () => {
    const { link, live, opened } = harness([ROOM_A]);
    link.foreground();
    const [first] = live();
    first.open();
    jest.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(first.closed).toBe(true);
    expect(opened).toHaveLength(1);
    jest.advanceTimersByTime(5_000);
    expect(opened).toHaveLength(2);
    expect(opened[1].url).toBe(RELAY + ROOM_A);
    first.onclose?.();
    jest.advanceTimersByTime(60_000);
    expect(live().filter((s) => s !== opened[1] && s.url === RELAY + ROOM_A)).toHaveLength(0);
    expect(opened.filter((s) => !s.closed)).toHaveLength(1);
  });

  it('keeps one socket over ten minutes while pongs arrive', () => {
    const { link, live, opened } = harness([ROOM_A]);
    link.foreground();
    const [socket] = live();
    socket.open();
    for (let t = 0; t < 10 * 60_000; t += HEARTBEAT_MS) {
      jest.advanceTimersByTime(HEARTBEAT_MS);
      socket.receive(PONG);
    }
    expect(opened).toHaveLength(1);
    expect(socket.closed).toBe(false);
  });

  it('stops pinging when the app leaves the front', () => {
    const { link, live } = harness([ROOM_A]);
    link.foreground();
    const [socket] = live();
    socket.open();
    link.background();
    const sent = socket.sent.length;
    jest.advanceTimersByTime(10 * 60_000);
    expect(socket.sent).toHaveLength(sent);
  });
});

describe('remote link', () => {
  it('never reaches the relay while no browser is linked', () => {
    const { link, opened } = harness([]);
    link.foreground();
    jest.advanceTimersByTime(60_000);
    expect(opened).toHaveLength(0);
  });

  it('waits in one room per linked browser while the app is in front', () => {
    const { link, live } = harness([ROOM_A, ROOM_B]);
    link.foreground();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A, RELAY + ROOM_B]);
    link.foreground();
    expect(live()).toHaveLength(2);
  });

  it('closes every room and ends every connection when the app leaves the foreground', () => {
    const { engine, link, live } = harness([ROOM_A]);
    link.foreground();
    link.background();
    expect(live()).toHaveLength(0);
    expect(engine.disconnectAll).toHaveBeenCalledTimes(1);
    expect(engine.disconnectAll).toHaveBeenCalledWith(DisconnectReason.Background);
    jest.advanceTimersByTime(60_000);
    expect(live()).toHaveLength(0);
  });

  it('tells the engine the app has left the front before it ends the connections, and that it is back before a room opens', () => {
    const { engine, link, opened } = harness([ROOM_A]);
    const order: string[] = [];
    (engine.setInFront as jest.Mock).mockImplementation((front: boolean) =>
      order.push(`front:${front}`)
    );
    (engine.disconnectAll as jest.Mock).mockImplementation(() => order.push('disconnect'));
    (engine.linkedRooms as jest.Mock).mockImplementation(() => {
      order.push('rooms');
      return engine.rooms;
    });
    link.foreground();
    link.background();
    expect(order.slice(0, 2)).toEqual(['front:true', 'rooms']);
    expect(order.indexOf('front:false')).toBeLessThan(order.indexOf('disconnect'));
    expect(opened).toHaveLength(1);
  });

  it('answers a linked browser and sends nothing to one the engine refuses', async () => {
    const { engine, link, live } = harness([ROOM_A]);
    link.foreground();
    const [socket] = live();
    const offer = JSON.stringify({ type: 'offer', sdp: 'v=0 linked' });
    socket.receive(offer);
    expect(engine.acceptOffer).toHaveBeenCalledWith(ROOM_A, offer);
    await flush();
    expect(socket.sent).toEqual([JSON.stringify({ type: 'answer', sdp: 'v=0 answer' })]);

    socket.receive(JSON.stringify({ type: 'offer', sdp: 'v=0 stranger' }));
    socket.receive('not json');
    socket.receive(JSON.stringify({ type: 'ice' }));
    await flush();
    expect(socket.sent).toHaveLength(1);
  });

  it('answers one offer at a time for a room, and of those that wait only the newest', async () => {
    const { engine, link, live } = harness([ROOM_A]);
    link.foreground();
    const [socket] = live();
    let finish: (answer: string) => void = () => {};
    (engine.acceptOffer as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    const offers = Array.from({ length: 100 }, (_, at) =>
      JSON.stringify({ type: 'offer', sdp: `v=0 linked ${at}` })
    );
    for (const offer of offers) socket.receive(offer);
    expect(engine.acceptOffer).toHaveBeenCalledTimes(1);

    finish(JSON.stringify({ type: 'answer', sdp: 'v=0 first' }));
    await flush();
    expect(engine.acceptOffer).toHaveBeenCalledTimes(2);
    expect(engine.acceptOffer).toHaveBeenLastCalledWith(ROOM_A, offers[99]);
    expect(socket.sent).toEqual([
      JSON.stringify({ type: 'answer', sdp: 'v=0 first' }),
      JSON.stringify({ type: 'answer', sdp: 'v=0 answer' }),
    ]);
  });

  it('drops an offer over the size cap before the engine reads it, and passes one of exactly the cap', () => {
    const { engine, link, live } = harness([ROOM_A]);
    link.foreground();
    const [socket] = live();
    const offer = (sdp: string) => JSON.stringify({ type: 'offer', sdp });
    const room = MAX_OFFER_BYTES - offer('').length;

    socket.receive(offer('x'.repeat(room + 1)));
    expect(engine.acceptOffer).not.toHaveBeenCalled();

    socket.receive(offer('x'.repeat(room)));
    expect(engine.acceptOffer).toHaveBeenCalledTimes(1);
  });

  it('closes the room of a browser that was removed', () => {
    const { engine, link, live } = harness([ROOM_A, ROOM_B]);
    link.foreground();
    engine.rooms = [ROOM_B];
    link.refresh();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_B]);
  });

  it('opens the first room once a browser is linked while in front', () => {
    const { engine, link, live } = harness([]);
    link.foreground();
    engine.rooms = [ROOM_A];
    link.refresh();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('rejoins a room the relay closed, only while still in front', () => {
    const { link, live, opened } = harness([ROOM_A]);
    link.foreground();
    live()[0].drop();
    expect(live()).toHaveLength(0);
    jest.advanceTimersByTime(10_000);
    expect(live()).toHaveLength(1);

    live()[0].drop();
    link.background();
    jest.advanceTimersByTime(60_000);
    expect(live()).toHaveLength(0);
    expect(opened).toHaveLength(2);
  });

  it('opens that room at once on a wake during its backoff, and no other', () => {
    const { link, live, opened } = harness([ROOM_A, ROOM_B]);
    link.foreground();
    const [a, b] = live();
    a.drop();
    b.drop();
    expect(live()).toHaveLength(0);

    link.wake(ROOM_A);

    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
    expect(opened).toHaveLength(3);
    // The backoff the wake cut short does not open a second socket later.
    jest.advanceTimersByTime(5_000);
    expect(opened.filter((socket) => socket.url === RELAY + ROOM_A)).toHaveLength(2);
  });

  it('closes a seat that looks open on a wake and sits again in its place', () => {
    const { link, live, opened } = harness([ROOM_A]);
    link.foreground();
    const [first] = live();
    first.open();

    link.wake(ROOM_A);

    expect(first.closed).toBe(true);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
    expect(opened).toHaveLength(2);
    // The closed socket's late close event does not unseat its replacement.
    first.onclose?.();
    expect(live()).toHaveLength(1);
  });

  it('opens nothing on a wake out of front, or for a room it does not hold', () => {
    const { link, live, opened } = harness([ROOM_A]);
    link.wake(ROOM_A);
    expect(opened).toHaveLength(0);

    link.foreground();
    link.wake('room-unknown');
    expect(opened).toHaveLength(1);

    link.background();
    link.wake(ROOM_A);
    expect(opened).toHaveLength(1);
    expect(live()).toHaveLength(0);
  });

  it('rejoins after the first delay each time the relay closes a room that had opened', () => {
    const { link, live } = harness([ROOM_A]);
    link.foreground();
    for (let cycle = 0; cycle < 3; cycle += 1) {
      live()[0].open();
      live()[0].drop();
      jest.advanceTimersByTime(4_999);
      expect(live()).toHaveLength(0);
      jest.advanceTimersByTime(1);
      expect(live()).toHaveLength(1);
    }
  });

  it('keeps doubling the delay while a room never opens', () => {
    const { link, live } = harness([ROOM_A]);
    link.foreground();
    for (const delay of [5_000, 10_000, 20_000]) {
      live()[0].drop();
      jest.advanceTimersByTime(delay - 1);
      expect(live()).toHaveLength(0);
      jest.advanceTimersByTime(1);
      expect(live()).toHaveLength(1);
    }
  });

  it('waits in a pairing room until the pairing ends, even with nothing linked', () => {
    const { link, live } = harness([]);
    link.foreground();
    link.join(ROOM_A);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
    link.leave(ROOM_A);
    expect(live()).toHaveLength(0);
  });

  it('keeps the screen awake from the first connected browser until the last one leaves', () => {
    const { engine, keepAwake, link } = harness([ROOM_A, ROOM_B]);
    const count = engine.connectedClients as jest.Mock;
    link.foreground();

    count.mockReturnValue(up(1));
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    count.mockReturnValue(up(2));
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);
    expect(keepAwake.off).not.toHaveBeenCalled();

    count.mockReturnValue(up(0));
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);
  });

  it('keeps the screen awake through a dropped link while a transfer is under way', () => {
    const { engine, keepAwake, link } = harness([ROOM_A]);
    const count = engine.connectedClients as jest.Mock;
    const transfer = engine.transferUnderWay as jest.Mock;
    link.foreground();

    count.mockReturnValue(up(1));
    transfer.mockReturnValue(true);
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    count.mockReturnValue(up(0));
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.off).not.toHaveBeenCalled();

    transfer.mockReturnValue(false);
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
  });

  it('holds the screen for a transfer under way with no browser connected now', () => {
    const { engine, keepAwake, link } = harness([ROOM_A]);
    (engine.transferUnderWay as jest.Mock).mockReturnValue(true);
    link.foreground();
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);
  });

  it('releases the screen on background even while a transfer is under way', () => {
    const { engine, keepAwake, link } = harness([ROOM_A]);
    (engine.transferUnderWay as jest.Mock).mockReturnValue(true);
    link.foreground();
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);
    link.background();
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
  });

  it('lets the screen sleep when the app leaves the foreground with a browser connected', () => {
    const { engine, keepAwake, link } = harness([ROOM_A]);
    (engine.connectedClients as jest.Mock).mockReturnValue(up(1));
    link.foreground();
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    link.background();
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
    link.background();
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
  });

  it('holds the screen awake while a connected browser outlives its room closing and reopening', () => {
    const { engine, keepAwake, link, opened } = harness([ROOM_A]);
    (engine.connectedClients as jest.Mock).mockReturnValue(up(1));
    link.foreground();
    jest.advanceTimersByTime(2_000);
    const seen: { connected: number; rooms: number }[] = [];
    link.subscribe((state) => seen.push(state));

    opened[0].drop();
    expect(seen.at(-1)).toEqual({
      connected: 1,
      clients: up(1),
      transferUnderWay: false,
      rooms: 0,
      directRefused: false,
    });
    jest.advanceTimersByTime(5_000);
    expect(seen.at(-1)).toEqual({
      connected: 1,
      clients: up(1),
      transferUnderWay: false,
      rooms: 1,
      directRefused: false,
    });
    expect(keepAwake.on).toHaveBeenCalledTimes(1);
    expect(keepAwake.off).not.toHaveBeenCalled();
  });

  it('lets the screen sleep when the last linked browser is removed while connected', () => {
    const { engine, keepAwake, link } = harness([ROOM_A]);
    const count = engine.connectedClients as jest.Mock;
    count.mockReturnValue(up(1));
    link.foreground();
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    engine.rooms = [];
    link.refresh();
    count.mockReturnValue(up(0));
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
  });

  it('never keeps the screen awake while no browser is connected', () => {
    const { keepAwake, link } = harness([ROOM_A]);
    link.foreground();
    jest.advanceTimersByTime(60_000);
    link.background();
    expect(keepAwake.on).not.toHaveBeenCalled();
    expect(keepAwake.off).not.toHaveBeenCalled();
  });
});

describe('serving a wake out of front', () => {
  const OFFER = JSON.stringify({ type: 'offer', sdp: 'v=0 linked' });
  const ANSWER = JSON.stringify({ type: 'answer', sdp: 'v=0 answer' });

  it('sits in that one room, answers an offer, leaves the relay once the channel opens and ends at the deadline', async () => {
    const { engine, link, opened, live } = harness([ROOM_A, ROOM_B]);
    const count = engine.connectedClients as jest.Mock;
    let settled = false;
    const served = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS).then((connected) => {
      settled = true;
      return connected;
    });

    expect(opened.map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
    const [socket] = opened;
    socket.open();
    socket.receive(OFFER);
    expect(engine.acceptOffer).toHaveBeenCalledWith(ROOM_A, OFFER);
    await flush();
    expect(socket.sent).toContain(ANSWER);

    count.mockReturnValue(up(1));
    jest.advanceTimersByTime(2_000);
    expect(socket.closed).toBe(true);
    expect(live()).toHaveLength(0);
    expect(engine.disconnectAll).not.toHaveBeenCalled();
    await flush();
    expect(settled).toBe(false);

    jest.advanceTimersByTime(WAKE_WINDOW_MS);
    expect(engine.disconnectAll).toHaveBeenCalledTimes(1);
    expect(engine.disconnectAll).toHaveBeenCalledWith(DisconnectReason.WindowClosed);
    await expect(served).resolves.toBe(true);
    expect(engine.setInFront).toHaveBeenCalledTimes(1);
    expect(engine.setInFront).toHaveBeenCalledWith(false);
    expect(opened).toHaveLength(1);
  });

  it('tells the engine the app is out of front before the relay socket opens, in a process never foregrounded', () => {
    const { engine, link, opened } = harness([ROOM_A]);
    const socketsAtFrontCall: number[] = [];
    (engine.setInFront as jest.Mock).mockImplementation(() =>
      socketsAtFrontCall.push(opened.length)
    );
    void link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS);
    expect(engine.setInFront).toHaveBeenCalledTimes(1);
    expect(engine.setInFront).toHaveBeenCalledWith(false);
    expect(socketsAtFrontCall).toEqual([0]);
    expect(opened).toHaveLength(1);
  });

  it('leaves the room and resolves when no offer comes six seconds after joining', async () => {
    const { engine, link, opened } = harness([ROOM_A]);
    let settled = false;
    const served = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS).then((connected) => {
      settled = true;
      return connected;
    });
    opened[0].open();

    jest.advanceTimersByTime(WAKE_OFFER_WAIT_MS - 1);
    expect(opened[0].closed).toBe(false);
    await flush();
    expect(settled).toBe(false);

    jest.advanceTimersByTime(1);
    expect(opened[0].closed).toBe(true);
    await expect(served).resolves.toBe(false);
    expect(engine.disconnectAll).not.toHaveBeenCalled();
    jest.advanceTimersByTime(WAKE_WINDOW_MS);
    expect(engine.disconnectAll).not.toHaveBeenCalled();
    expect(opened).toHaveLength(1);
  });

  it('ends early, with no farewell to give, once the browser that connected has gone', async () => {
    const { engine, link, opened } = harness([ROOM_A]);
    const count = engine.connectedClients as jest.Mock;
    const served = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS);
    opened[0].receive(OFFER);
    await flush();
    count.mockReturnValue(up(1));
    jest.advanceTimersByTime(2_000);
    count.mockReturnValue(up(0));
    jest.advanceTimersByTime(2_000);
    await expect(served).resolves.toBe(true);
    expect(engine.disconnectAll).not.toHaveBeenCalled();
  });

  it('opens nothing for a second wake for the room while one is served', async () => {
    const { link, opened } = harness([ROOM_A]);
    void link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS);
    await expect(link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS)).resolves.toBe(false);
    expect(opened).toHaveLength(1);
  });

  it('serves nothing in front, or for a room no link holds', async () => {
    const { engine, link, opened } = harness([ROOM_A]);
    await expect(link.serveWake('room-unknown', Date.now() + WAKE_WINDOW_MS)).resolves.toBe(false);
    expect(opened).toHaveLength(0);

    link.foreground();
    const before = opened.length;
    await expect(link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS)).resolves.toBe(false);
    expect(opened).toHaveLength(before);
    expect(engine.disconnectAll).not.toHaveBeenCalled();
  });

  it('ends every wake at once with the window-closed farewell when the window is closed early', async () => {
    const { engine, link, opened } = harness([ROOM_A, ROOM_B]);
    const count = engine.connectedClients as jest.Mock;
    const first = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS);
    const second = link.serveWake(ROOM_B, Date.now() + WAKE_WINDOW_MS);
    opened[0].receive(OFFER);
    await flush();
    count.mockReturnValue(up(1));
    jest.advanceTimersByTime(2_000);

    link.closeWakes();

    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    expect(opened.every((socket) => socket.closed)).toBe(true);
    expect(engine.disconnectAll).toHaveBeenCalledTimes(1);
    expect(engine.disconnectAll).toHaveBeenCalledWith(DisconnectReason.WindowClosed);
    jest.advanceTimersByTime(WAKE_WINDOW_MS * 2);
    expect(engine.disconnectAll).toHaveBeenCalledTimes(1);
    expect(engine.setInFront).toHaveBeenCalledTimes(2);
    expect(engine.setInFront).toHaveBeenCalledWith(false);
  });

  it('hands the room to the front without ending the connection when Veloq comes to the front', async () => {
    const { engine, link, opened, live } = harness([ROOM_A, ROOM_B]);
    const count = engine.connectedClients as jest.Mock;
    const served = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS);
    opened[0].receive(OFFER);
    await flush();
    count.mockReturnValue(up(1));
    jest.advanceTimersByTime(2_000);

    link.foreground();

    await expect(served).resolves.toBe(true);
    expect(engine.disconnectAll).not.toHaveBeenCalled();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A, RELAY + ROOM_B]);
    jest.advanceTimersByTime(WAKE_WINDOW_MS * 2);
    expect(engine.disconnectAll).not.toHaveBeenCalled();
  });
});

describe('remote link wake token', () => {
  const TOKEN = 'ExponentPushToken[orchard-bell]';

  it('hands the push token over on foreground', async () => {
    const { engine, link } = harness([ROOM_A], undefined, async () => TOKEN);
    link.foreground();
    await flush();
    expect(engine.setWakeToken).toHaveBeenCalledTimes(1);
    expect(engine.setWakeToken).toHaveBeenCalledWith(TOKEN);
  });

  it('looks up no push token and clears the registration with no room linked', () => {
    const lookup = jest.fn(async () => TOKEN);
    const { engine, link } = harness([], undefined, lookup);
    link.foreground();
    link.refresh();
    expect(lookup).not.toHaveBeenCalled();
    expect(engine.setWakeToken).toHaveBeenCalledTimes(2);
    expect(engine.setWakeToken).toHaveBeenLastCalledWith(undefined);
  });

  it('looks up the push token once pairing adds a room', async () => {
    const lookup = jest.fn(async () => TOKEN);
    const { engine, link } = harness([], undefined, lookup);
    link.foreground();
    expect(lookup).not.toHaveBeenCalled();

    engine.rooms.push(ROOM_A);
    link.refresh();
    await flush();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(engine.setWakeToken).toHaveBeenLastCalledWith(TOKEN);
  });

  it('keeps no token when the last room is unlinked during a lookup', async () => {
    let resolveToken: (token: string) => void = () => {};
    const lookup = jest.fn(() => new Promise<string>((resolve) => (resolveToken = resolve)));
    const { engine, link } = harness([ROOM_A], undefined, lookup);
    link.foreground();
    expect(lookup).toHaveBeenCalledTimes(1);

    engine.rooms.length = 0;
    link.refresh();
    resolveToken(TOKEN);
    await flush();
    expect(engine.setWakeToken).toHaveBeenLastCalledWith(undefined);
    expect(engine.setWakeToken).not.toHaveBeenCalledWith(TOKEN);
  });
});

describe("the app's remote link", () => {
  const realWebSocket = global.WebSocket;
  afterEach(() => {
    global.WebSocket = realWebSocket;
  });

  it('opens a relay socket for a linked browser on a fresh install', () => {
    const sockets = jest.fn(() => ({ send: jest.fn(), close: jest.fn() }));
    global.WebSocket = sockets as unknown as typeof WebSocket;
    (remote.linkedRooms as jest.Mock).mockReturnValue([ROOM_A]);
    (remote.listLinkedDevices as jest.Mock).mockReturnValue([{ id: 'a' }]);

    expect(useDebugStore.getState().experimentalFeatures).toEqual({});
    remoteLink.foreground();
    remoteLink.refresh();
    remoteLink.join(ROOM_B);
    jest.advanceTimersByTime(60_000);

    expect(sockets).toHaveBeenCalled();
  });

  it("hands this phone's push token and platform to the engine", async () => {
    global.WebSocket = jest.fn(() => ({
      send: jest.fn(),
      close: jest.fn(),
    })) as unknown as typeof WebSocket;
    (remote.setWakeToken as jest.Mock).mockClear();
    (remote.linkedRooms as jest.Mock).mockReturnValue([ROOM_A]);

    // The test environment reports iOS.
    remoteLink.foreground();
    await flush();
    expect(remote.setWakeToken).toHaveBeenLastCalledWith(
      'ExponentPushToken[orchard-bell]',
      LinkWakePlatform.Ios
    );
    remoteLink.background();
  });
});

describe('direct listener', () => {
  const listenCalls = (engine: RemoteLinkEngine) =>
    (engine.directListen as jest.Mock).mock.calls.map(([open]) => open);

  it('never opens with the setting off, through foreground, refresh and a poll tick', () => {
    const { engine, link } = harness([ROOM_A]);
    link.foreground();
    link.refresh();
    jest.advanceTimersByTime(2_000 * 3);
    expect(listenCalls(engine)).not.toContain(true);
  });

  it('opens in front with the setting on and closes on background', () => {
    const { engine, link, toggle } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    expect(listenCalls(engine).at(-1)).toBe(true);
    link.background();
    expect(listenCalls(engine).at(-1)).toBe(false);
  });

  it('closes when the setting is turned off while in front', () => {
    const { engine, link, toggle } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    toggle.direct = false;
    link.refresh();
    expect(listenCalls(engine).at(-1)).toBe(false);
  });

  const held = (multicast: { hold: jest.Mock }) =>
    multicast.hold.mock.calls.map(([on]: [boolean]) => on);

  it('holds the multicast lock while the listener is open and lets it go on background', async () => {
    const { link, multicast, toggle } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    await flush();
    expect(held(multicast).at(-1)).toBe(true);
    link.background();
    await flush();
    expect(held(multicast).at(-1)).toBe(false);
  });

  const wantedNames = (names: { sync: jest.Mock }) =>
    names.sync.mock.calls.map(([wanted]: [boolean]) => wanted);

  it('keeps the private names registered from the link with no screen mounted, and withdraws them on background', async () => {
    const { link, names, toggle } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    jest.advanceTimersByTime(2_000);
    await flush();
    expect(wantedNames(names).at(-1)).toBe(true);
    link.background();
    await flush();
    expect(wantedNames(names).at(-1)).toBe(false);
  });

  it('registers no private name with no link, or with the setting off', async () => {
    const none = harness([]);
    none.toggle.direct = true;
    none.link.foreground();
    jest.advanceTimersByTime(2_000);
    await flush();
    expect(wantedNames(none.names)).not.toContain(true);
    const off = harness([ROOM_A]);
    off.link.foreground();
    jest.advanceTimersByTime(2_000);
    await flush();
    expect(wantedNames(off.names)).not.toContain(true);
  });

  it('holds no lock when the engine opened no listener, with no link and no pairing', async () => {
    const { engine, link, multicast, toggle } = harness([]);
    (engine.directListen as jest.Mock).mockImplementation(async () => false);
    toggle.direct = true;
    link.foreground();
    jest.advanceTimersByTime(2_000);
    await flush();
    expect(held(multicast)).not.toContain(true);
  });

  it('lets the lock go when the listener cannot be asked', async () => {
    const { engine, link, multicast, toggle } = harness([ROOM_A]);
    (engine.directListen as jest.Mock).mockImplementation(async () => {
      throw new Error('engine unavailable');
    });
    toggle.direct = true;
    link.foreground();
    await flush();
    expect(held(multicast)).not.toContain(true);
  });

  it('keeps the lock let go when an earlier open answers after the close', async () => {
    const { engine, link, multicast, toggle } = harness([ROOM_A]);
    let answerOpen: (open: boolean) => void = () => {};
    (engine.directListen as jest.Mock).mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (answerOpen = resolve))
    );
    toggle.direct = true;
    link.foreground();
    link.background();
    await flush();
    answerOpen(true);
    await flush();
    expect(held(multicast)).not.toContain(true);
  });
});

describe('relay room after the direct listener', () => {
  it('opens the listener and no socket on foreground, then a socket once the grace passes unconnected', () => {
    const { engine, link, toggle, opened, live } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    expect(engine.directListen).toHaveBeenCalledWith(true);
    expect(opened).toHaveLength(0);
    jest.advanceTimersByTime(DIRECT_GRACE_MS - 1);
    expect(opened).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('never opens a socket when the device connects directly within the grace', () => {
    const { engine, link, toggle, opened } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    jest.advanceTimersByTime(DIRECT_GRACE_MS / 2);
    (engine.connectedClients as jest.Mock).mockReturnValue(up(1));
    (engine.roomsConnectedDirectly as jest.Mock).mockReturnValue([ROOM_A]);
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    expect(opened).toHaveLength(0);
  });

  it('still sits in the room of a link nobody connected from when another link connected', () => {
    const { engine, link, toggle, live } = harness([ROOM_A, ROOM_B]);
    toggle.direct = true;
    link.foreground();
    (engine.connectedClients as jest.Mock).mockReturnValue(up(1));
    (engine.roomsConnectedDirectly as jest.Mock).mockReturnValue([ROOM_A]);
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_B]);
  });

  it('sits in a linked room after the grace while the one connected device holds no room', () => {
    const { engine, link, toggle, live } = harness([ROOM_B]);
    toggle.direct = true;
    link.foreground();
    // A device set to connect only directly has no room, so it covers none.
    (engine.connectedClients as jest.Mock).mockReturnValue(up(1));
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_B]);
  });

  it('leaves a room on the next poll once its device connects directly, and stays out while it is', () => {
    const { engine, link, toggle, opened, live } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    const [socket] = live();
    socket.open();
    (engine.connectedClients as jest.Mock).mockReturnValue(up(1));
    (engine.roomsConnectedDirectly as jest.Mock).mockReturnValue([ROOM_A]);
    jest.advanceTimersByTime(2_000);
    expect(socket.closed).toBe(true);
    expect(socket.sent.filter((message) => message === PING)).toHaveLength(0);
    jest.advanceTimersByTime(15 * 60_000);
    expect(opened).toHaveLength(1);
  });

  it('sits again a grace after the direct connection ends while the listener stays open', () => {
    const { engine, link, toggle, live } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    (engine.connectedClients as jest.Mock).mockReturnValue(up(1));
    (engine.roomsConnectedDirectly as jest.Mock).mockReturnValue([ROOM_A]);
    jest.advanceTimersByTime(DIRECT_GRACE_MS * 3);
    expect(live()).toHaveLength(0);
    (engine.connectedClients as jest.Mock).mockReturnValue([]);
    (engine.roomsConnectedDirectly as jest.Mock).mockReturnValue([]);
    jest.advanceTimersByTime(2_000);
    expect(live()).toHaveLength(0);
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('sits at once when the direct setting is turned off after the device connected directly', () => {
    const { engine, link, toggle, live } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    (engine.connectedClients as jest.Mock).mockReturnValue(up(1));
    (engine.roomsConnectedDirectly as jest.Mock).mockReturnValue([ROOM_A]);
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    expect(live()).toHaveLength(0);
    (engine.connectedClients as jest.Mock).mockReturnValue([]);
    (engine.roomsConnectedDirectly as jest.Mock).mockReturnValue([]);
    toggle.direct = false;
    link.refresh();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('sits at once once the listener closes, while the engine still counts the direct connection', () => {
    const { engine, link, toggle, live } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    (engine.roomsConnectedDirectly as jest.Mock).mockReturnValue([ROOM_A]);
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    expect(live()).toHaveLength(0);
    toggle.direct = false;
    link.refresh();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('sits in a linked room after the grace when the engine cannot say which rooms are connected', () => {
    const { engine, link, toggle, live } = harness([ROOM_A]);
    toggle.direct = true;
    (engine.roomsConnectedDirectly as jest.Mock).mockImplementation(() => {
      throw new Error('engine unavailable');
    });
    link.foreground();
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('opens the room at once when a wake names it, and no other', () => {
    const { link, toggle, live } = harness([ROOM_A, ROOM_B]);
    toggle.direct = true;
    link.foreground();
    link.wake(ROOM_B);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_B]);
  });

  it('sits at once in every room when the direct setting is off', () => {
    const { link, live } = harness([ROOM_A]);
    link.foreground();
    expect(live()).toHaveLength(1);
  });

  it('sits at once in a pairing room, and a removed link never opens after its grace', () => {
    const { engine, link, toggle, opened, live } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    link.join(ROOM_B);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_B]);
    engine.rooms = [];
    link.refresh();
    jest.advanceTimersByTime(DIRECT_GRACE_MS * 2);
    expect(opened).toHaveLength(1);
  });
});

describe('a pairing room after a scan', () => {
  const DIALLED = { direct: true, onlyDirect: false };

  /** A phone in front with the direct switch on and its listener open, nothing linked. */
  async function listening() {
    const made = harness([]);
    made.toggle.direct = true;
    made.link.foreground();
    await flush();
    return made;
  }

  it('is joined six seconds after the scan, not before, while the page may dial the listener', async () => {
    const { link, live } = await listening();
    link.join(ROOM_A, DIALLED);
    await flush();
    jest.advanceTimersByTime(PAIRING_LOCAL_WAIT_MS - 1);
    expect(live()).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('is never joined once the listener admitted the page', async () => {
    const { engine, link, live } = await listening();
    link.join(ROOM_A, DIALLED);
    await flush();
    (engine.pairingAdmitted as jest.Mock).mockReturnValue(true);
    jest.advanceTimersByTime(PAIRING_LOCAL_WAIT_MS * 3);
    expect(live()).toHaveLength(0);
  });

  it('is joined at once when the invitation gave the phone no certificate', async () => {
    const { link, live } = await listening();
    link.join(ROOM_A, { direct: false, onlyDirect: false });
    await flush();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('is joined at once with the direct switch off', async () => {
    const { link, live } = harness([]);
    link.foreground();
    link.join(ROOM_A, DIALLED);
    await flush();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('is joined at once when the engine opened no listener', async () => {
    const { engine, link, live, toggle } = harness([]);
    (engine.directListen as jest.Mock).mockImplementation(async () => false);
    toggle.direct = true;
    link.foreground();
    link.join(ROOM_A, DIALLED);
    await flush();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('is never joined for a page that connects only directly, while the listener opens for it', async () => {
    const { engine, link, live } = await listening();
    link.join(ROOM_A, { direct: true, onlyDirect: true });
    await flush();
    jest.advanceTimersByTime(PAIRING_LOCAL_WAIT_MS * 3);
    expect(live()).toHaveLength(0);
    expect((engine.directListen as jest.Mock).mock.calls.at(-1)).toEqual([true]);
  });

  it('keeps waiting for the page while the system prompt is up, then joins', async () => {
    const { link, live, toggle } = await listening();
    toggle.promptUp = true;
    link.join(ROOM_A, DIALLED);
    await flush();
    jest.advanceTimersByTime(PAIRING_LOCAL_WAIT_MS * 3);
    expect(live()).toHaveLength(0);
    toggle.promptUp = false;
    jest.advanceTimersByTime(PAIRING_LOCAL_WAIT_MS);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('is joined at once when local network access is already refused', async () => {
    const { link, live, toggle } = await listening();
    toggle.refused = true;
    link.join(ROOM_A, DIALLED);
    await flush();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('is joined on the next poll when the refusal shows up during the wait', async () => {
    const { link, live, toggle } = await listening();
    link.join(ROOM_A, DIALLED);
    await flush();
    expect(live()).toHaveLength(0);
    toggle.refused = true;
    jest.advanceTimersByTime(2_000);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it("is not joined at the wait's end once the pairing was left", async () => {
    const { link, live } = await listening();
    link.join(ROOM_A, DIALLED);
    await flush();
    link.leave(ROOM_A);
    jest.advanceTimersByTime(PAIRING_LOCAL_WAIT_MS);
    expect(live()).toHaveLength(0);
  });

  it('is joined again when the app comes back to the front', async () => {
    const { link, live } = harness([]);
    link.foreground();
    link.join(ROOM_A, { direct: false, onlyDirect: false });
    await flush();
    link.background();
    await flush();
    expect(live()).toHaveLength(0);
    link.foreground();
    await flush();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('keeps its wait for the page through a trip to the background', async () => {
    const { link, live } = await listening();
    link.join(ROOM_A, DIALLED);
    await flush();
    link.background();
    jest.advanceTimersByTime(PAIRING_LOCAL_WAIT_MS * 3);
    expect(live()).toHaveLength(0);
    link.foreground();
    await flush();
    expect(live()).toHaveLength(0);
    jest.advanceTimersByTime(PAIRING_LOCAL_WAIT_MS);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('is not joined again after it was left in the background', async () => {
    const { link, live } = harness([]);
    link.foreground();
    link.join(ROOM_A, { direct: false, onlyDirect: false });
    await flush();
    link.background();
    link.leave(ROOM_A);
    link.foreground();
    await flush();
    expect(live()).toHaveLength(0);
  });
});

describe('relay room when local network access is refused', () => {
  it('sits in the room at once and reports the refusal', () => {
    const { link, toggle, live } = harness([ROOM_A]);
    const states: boolean[] = [];
    link.subscribe((state) => states.push(state.directRefused));
    toggle.direct = true;
    toggle.refused = true;
    link.foreground();
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
    expect(states.at(-1)).toBe(true);
  });

  it('leaves the wait for a direct connection when the refusal shows up during it', () => {
    const { link, toggle, live } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    expect(live()).toHaveLength(0);
    toggle.refused = true;
    jest.advanceTimersByTime(2_000);
    expect(live().map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
  });

  it('reports no refusal once the listener is not wanted', () => {
    const { link, toggle } = harness([ROOM_A]);
    const states: boolean[] = [];
    link.subscribe((state) => states.push(state.directRefused));
    toggle.direct = true;
    toggle.refused = true;
    link.foreground();
    toggle.direct = false;
    link.refresh();
    expect(states.at(-1)).toBe(false);
  });

  it('does not run the wait for a direct connection out while the system prompt is up', () => {
    const { link, toggle, live } = harness([ROOM_A]);
    toggle.direct = true;
    toggle.promptUp = true;
    link.foreground();
    jest.advanceTimersByTime(DIRECT_GRACE_MS * 3);
    expect(live()).toHaveLength(0);
    toggle.promptUp = false;
    jest.advanceTimersByTime(DIRECT_GRACE_MS);
    expect(live()).toHaveLength(1);
  });
});

describe('name announcement', () => {
  const first = { name: 'aaaa.local', address: '192.0.2.7' };
  const second = { name: 'bbbb.local', address: '192.0.2.7' };
  const make = (names: unknown[]) => {
    const state = { names };
    const announcer = { syncNames: jest.fn() };
    const announcement = createNameAnnouncement({
      engine: { directAnnouncement: () => ({ names: state.names }) as never },
      announcer,
    });
    return { state, announcer, announcement };
  };

  it('registers the names the engine lists and withdraws one it drops', () => {
    const { state, announcer, announcement } = make([first, second]);
    announcement.sync(true);
    expect(announcer.syncNames).toHaveBeenLastCalledWith([first, second]);
    announcement.sync(true);
    expect(announcer.syncNames).toHaveBeenCalledTimes(1);
    state.names = [second];
    announcement.sync(true);
    expect(announcer.syncNames).toHaveBeenLastCalledWith([second]);
    announcement.sync(false);
    expect(announcer.syncNames).toHaveBeenLastCalledWith([]);
  });
});
