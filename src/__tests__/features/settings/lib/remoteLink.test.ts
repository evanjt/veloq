import {
  createRemoteLink,
  WAKE_OFFER_WAIT_MS,
  WAKE_WINDOW_MS,
  type RelaySocket,
  type RemoteLinkEngine,
} from '@/features/settings/lib/deviceLink/remoteLink';
import {
  disconnectRemoteLink,
  remoteLink,
} from '@/features/settings/lib/deviceLink/remoteLinkSession';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { DisconnectReason, LinkWakePlatform, remote } from 'veloqrs';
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

const flush = () =>
  new Promise<void>((resolve) => jest.requireActual('timers').setImmediate(resolve));

function harness(
  rooms: string[],
  switchedOn = true,
  diagnose?: (line: string) => void,
  wakeToken?: () => Promise<string | null>
) {
  const opened: FakeSocket[] = [];
  const toggle = { on: switchedOn, direct: false };
  const keepAwake = { on: jest.fn(), off: jest.fn() };
  const engine: RemoteLinkEngine & { rooms: string[]; relays: Record<string, string> } = {
    rooms,
    relays: {},
    linkedRooms: jest.fn(() => engine.rooms),
    relayForRoom: jest.fn((room: string) => engine.relays[room] ?? RELAY),
    acceptOffer: jest.fn(async (offer: string) => {
      if (offer.includes('stranger')) throw new Error('not linked');
      return JSON.stringify({ type: 'answer', sdp: 'v=0 answer' });
    }),
    disconnectAll: jest.fn(),
    setInFront: jest.fn(),
    connectedCount: jest.fn(() => 0),
    transferUnderWay: jest.fn(() => false),
    directListen: jest.fn(),
    setWakeToken: jest.fn(),
  };
  const link = createRemoteLink({
    engine,
    enabled: () => toggle.on,
    direct: () => toggle.direct,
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
  return { engine, keepAwake, link, opened, live, toggle };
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
    expect(engine.acceptOffer).toHaveBeenCalledWith(offer);
    await flush();
    expect(socket.sent).toEqual([JSON.stringify({ type: 'answer', sdp: 'v=0 answer' })]);

    socket.receive(JSON.stringify({ type: 'offer', sdp: 'v=0 stranger' }));
    socket.receive('not json');
    socket.receive(JSON.stringify({ type: 'ice' }));
    await flush();
    expect(socket.sent).toHaveLength(1);
  });

  vaultIt('reports why an offer was refused instead of dropping it silently', async () => {
    const lines: string[] = [];
    const { link, live } = harness([ROOM_A], true, (line) => lines.push(line));
    link.foreground();
    live()[0].receive(JSON.stringify({ type: 'offer', sdp: 'v=0 stranger' }));
    await flush();
    expect(lines).toEqual(['offer refused: not linked']);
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

  it('opens nothing on a wake out of front, for a room it does not hold or with the switch off', () => {
    const { link, live, opened, toggle } = harness([ROOM_A]);
    link.wake(ROOM_A);
    expect(opened).toHaveLength(0);

    link.foreground();
    link.wake('room-unknown');
    expect(opened).toHaveLength(1);

    link.background();
    link.wake(ROOM_A);
    expect(opened).toHaveLength(1);
    expect(live()).toHaveLength(0);

    toggle.on = false;
    link.foreground();
    link.wake(ROOM_A);
    expect(opened).toHaveLength(1);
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

  vaultIt('reports the connected count while in front and zero once it leaves', () => {
    const { engine, link } = harness([ROOM_A]);
    const seen: number[] = [];
    link.subscribe(({ connected }) => seen.push(connected));
    (engine.connectedCount as jest.Mock).mockReturnValue(1);
    link.foreground();
    jest.advanceTimersByTime(5_000);
    expect(seen.at(-1)).toBe(1);
    link.background();
    expect(seen.at(-1)).toBe(0);
    const polls = (engine.connectedCount as jest.Mock).mock.calls.length;
    jest.advanceTimersByTime(60_000);
    expect((engine.connectedCount as jest.Mock).mock.calls.length).toBe(polls);
  });

  vaultIt('reports the rooms it waits in as each opens, closes and reopens', () => {
    const { link, opened } = harness([ROOM_A]);
    const seen: { connected: number; rooms: number }[] = [];
    link.subscribe((state) => seen.push(state));
    link.foreground();
    expect(seen.at(-1)).toEqual({ connected: 0, transferUnderWay: false, rooms: 1 });
    opened[0].drop();
    expect(seen.at(-1)).toEqual({ connected: 0, transferUnderWay: false, rooms: 0 });
    jest.advanceTimersByTime(5_000);
    expect(seen.at(-1)).toEqual({ connected: 0, transferUnderWay: false, rooms: 1 });
  });

  vaultIt('reports no open room once the app leaves the foreground', () => {
    const { link } = harness([ROOM_A]);
    const seen: { connected: number; rooms: number }[] = [];
    link.foreground();
    link.subscribe((state) => seen.push(state));
    link.background();
    expect(seen.at(-1)).toEqual({ connected: 0, transferUnderWay: false, rooms: 0 });
  });

  it('never reaches the relay while its switch is off, even with a browser linked', () => {
    const { link, opened } = harness([ROOM_A], false);
    link.foreground();
    link.refresh();
    link.join(ROOM_B);
    jest.advanceTimersByTime(60_000);
    expect(opened).toHaveLength(0);
  });

  it('closes every room and ends every connection when the switch turns off', () => {
    const { engine, link, live, toggle } = harness([ROOM_A]);
    link.foreground();
    link.join(ROOM_B);
    expect(live()).toHaveLength(2);
    toggle.on = false;
    link.refresh();
    expect(live()).toHaveLength(0);
    expect(engine.disconnectAll).toHaveBeenCalledTimes(1);
    expect(engine.disconnectAll).toHaveBeenCalledWith(DisconnectReason.SwitchedOff);
  });

  it('keeps the screen awake from the first connected browser until the last one leaves', () => {
    const { engine, keepAwake, link } = harness([ROOM_A, ROOM_B]);
    const count = engine.connectedCount as jest.Mock;
    link.foreground();

    count.mockReturnValue(1);
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    count.mockReturnValue(2);
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);
    expect(keepAwake.off).not.toHaveBeenCalled();

    count.mockReturnValue(0);
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);
  });

  it('keeps the screen awake through a dropped link while a transfer is under way', () => {
    const { engine, keepAwake, link } = harness([ROOM_A]);
    const count = engine.connectedCount as jest.Mock;
    const transfer = engine.transferUnderWay as jest.Mock;
    link.foreground();

    count.mockReturnValue(1);
    transfer.mockReturnValue(true);
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    count.mockReturnValue(0);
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
    (engine.connectedCount as jest.Mock).mockReturnValue(1);
    link.foreground();
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    link.background();
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
    link.background();
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
  });

  it('lets the screen sleep when the switch turns off with a browser connected', () => {
    const { engine, keepAwake, link, toggle } = harness([ROOM_A]);
    (engine.connectedCount as jest.Mock).mockReturnValue(1);
    link.foreground();
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    toggle.on = false;
    link.refresh();
    expect(keepAwake.off).toHaveBeenCalledTimes(1);
  });

  it('holds the screen awake while a connected browser outlives its room closing and reopening', () => {
    const { engine, keepAwake, link, opened } = harness([ROOM_A]);
    (engine.connectedCount as jest.Mock).mockReturnValue(1);
    link.foreground();
    jest.advanceTimersByTime(2_000);
    const seen: { connected: number; rooms: number }[] = [];
    link.subscribe((state) => seen.push(state));

    opened[0].drop();
    expect(seen.at(-1)).toEqual({ connected: 1, transferUnderWay: false, rooms: 0 });
    jest.advanceTimersByTime(5_000);
    expect(seen.at(-1)).toEqual({ connected: 1, transferUnderWay: false, rooms: 1 });
    expect(keepAwake.on).toHaveBeenCalledTimes(1);
    expect(keepAwake.off).not.toHaveBeenCalled();
  });

  it('lets the screen sleep when the last linked browser is removed while connected', () => {
    const { engine, keepAwake, link } = harness([ROOM_A]);
    const count = engine.connectedCount as jest.Mock;
    count.mockReturnValue(1);
    link.foreground();
    jest.advanceTimersByTime(2_000);
    expect(keepAwake.on).toHaveBeenCalledTimes(1);

    engine.rooms = [];
    link.refresh();
    count.mockReturnValue(0);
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
    const count = engine.connectedCount as jest.Mock;
    let settled = false;
    const served = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS).then((connected) => {
      settled = true;
      return connected;
    });

    expect(opened.map((socket) => socket.url)).toEqual([RELAY + ROOM_A]);
    const [socket] = opened;
    socket.open();
    socket.receive(OFFER);
    expect(engine.acceptOffer).toHaveBeenCalledWith(OFFER);
    await flush();
    expect(socket.sent).toContain(ANSWER);

    count.mockReturnValue(1);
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
    expect(engine.setInFront).not.toHaveBeenCalled();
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
    const count = engine.connectedCount as jest.Mock;
    const served = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS);
    opened[0].receive(OFFER);
    await flush();
    count.mockReturnValue(1);
    jest.advanceTimersByTime(2_000);
    count.mockReturnValue(0);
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

  it('serves nothing in front, with the switch off or for a room no link holds', async () => {
    const { engine, link, opened, toggle } = harness([ROOM_A]);
    await expect(link.serveWake('room-unknown', Date.now() + WAKE_WINDOW_MS)).resolves.toBe(false);
    expect(opened).toHaveLength(0);

    toggle.on = false;
    await expect(link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS)).resolves.toBe(false);
    expect(opened).toHaveLength(0);

    toggle.on = true;
    link.foreground();
    const before = opened.length;
    await expect(link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS)).resolves.toBe(false);
    expect(opened).toHaveLength(before);
    expect(engine.disconnectAll).not.toHaveBeenCalled();
  });

  it('ends every wake at once with the window-closed farewell when the window is closed early', async () => {
    const { engine, link, opened } = harness([ROOM_A, ROOM_B]);
    const count = engine.connectedCount as jest.Mock;
    const first = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS);
    const second = link.serveWake(ROOM_B, Date.now() + WAKE_WINDOW_MS);
    opened[0].receive(OFFER);
    await flush();
    count.mockReturnValue(1);
    jest.advanceTimersByTime(2_000);

    link.closeWakes();

    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    expect(opened.every((socket) => socket.closed)).toBe(true);
    expect(engine.disconnectAll).toHaveBeenCalledTimes(1);
    expect(engine.disconnectAll).toHaveBeenCalledWith(DisconnectReason.WindowClosed);
    jest.advanceTimersByTime(WAKE_WINDOW_MS * 2);
    expect(engine.disconnectAll).toHaveBeenCalledTimes(1);
    expect(engine.setInFront).not.toHaveBeenCalled();
  });

  it('hands the room to the front without ending the connection when Veloq comes to the front', async () => {
    const { engine, link, opened, live } = harness([ROOM_A, ROOM_B]);
    const count = engine.connectedCount as jest.Mock;
    const served = link.serveWake(ROOM_A, Date.now() + WAKE_WINDOW_MS);
    opened[0].receive(OFFER);
    await flush();
    count.mockReturnValue(1);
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

  it('hands the push token over on foreground while the switch is on', async () => {
    const { engine, link } = harness([ROOM_A], true, undefined, async () => TOKEN);
    link.foreground();
    await flush();
    expect(engine.setWakeToken).toHaveBeenCalledTimes(1);
    expect(engine.setWakeToken).toHaveBeenCalledWith(TOKEN);
  });

  it('clears the token when the switch goes off, and on a foreground while it is off', async () => {
    const { engine, link, toggle } = harness([ROOM_A], true, undefined, async () => TOKEN);
    link.foreground();
    await flush();
    toggle.on = false;
    link.refresh();
    expect(engine.setWakeToken).toHaveBeenLastCalledWith(undefined);

    (engine.setWakeToken as jest.Mock).mockClear();
    link.background();
    link.foreground();
    await flush();
    expect((engine.setWakeToken as jest.Mock).mock.calls).toEqual([[undefined]]);
  });

  it('hands the token over again when the switch comes back on', async () => {
    const { engine, link, toggle } = harness([ROOM_A], false, undefined, async () => TOKEN);
    link.foreground();
    toggle.on = true;
    link.refresh();
    await flush();
    expect(engine.setWakeToken).toHaveBeenLastCalledWith(TOKEN);
  });

  vaultIt('hands nothing over when the lookup fails, keeping what is registered', async () => {
    const failing = jest.fn(async () => {
      throw new Error('no push service');
    });
    const { engine, link } = harness([ROOM_A], true, undefined, failing);
    link.foreground();
    await flush();
    const missing = harness([ROOM_A], true, undefined, async () => null);
    missing.link.foreground();
    await flush();
    expect(engine.setWakeToken).not.toHaveBeenCalled();
    expect(missing.engine.setWakeToken).not.toHaveBeenCalled();
  });

  vaultIt('drops a lookup that lands after the switch went off', async () => {
    let answer: (token: string) => void = () => {};
    const slow = () =>
      new Promise<string | null>((resolve) => {
        answer = resolve;
      });
    const { engine, link, toggle } = harness([ROOM_A], true, undefined, slow);
    link.foreground();
    toggle.on = false;
    link.refresh();
    answer(TOKEN);
    await flush();
    expect((engine.setWakeToken as jest.Mock).mock.calls).toEqual([[undefined]]);
  });
});

describe("the app's remote link", () => {
  vaultIt("tells the browser the athlete ended it when the banner's action is used", () => {
    disconnectRemoteLink();
    expect(remote.disconnectAll).toHaveBeenCalledWith(DisconnectReason.Disconnected);
  });

  const realWebSocket = global.WebSocket;
  afterEach(() => {
    global.WebSocket = realWebSocket;
  });

  it('opens no relay socket at the default switch, even with a browser linked', () => {
    const sockets = jest.fn();
    global.WebSocket = sockets as unknown as typeof WebSocket;
    (remote.linkedRooms as jest.Mock).mockReturnValue([ROOM_A]);
    (remote.listLinkedDevices as jest.Mock).mockReturnValue([{ id: 'a' }]);

    expect(useDebugStore.getState().experimentalFeatures).toEqual({});
    remoteLink.foreground();
    remoteLink.refresh();
    remoteLink.join(ROOM_B);
    jest.advanceTimersByTime(60_000);

    expect(sockets).not.toHaveBeenCalled();
  });

  it("hands this phone's push token and platform to the engine while the switch is on", async () => {
    global.WebSocket = jest.fn(() => ({
      send: jest.fn(),
      close: jest.fn(),
    })) as unknown as typeof WebSocket;
    (remote.setWakeToken as jest.Mock).mockClear();
    useDebugStore.setState({ experimentalFeatures: { remoteLink: true } });

    // The test environment reports iOS.
    remoteLink.foreground();
    await flush();
    expect(remote.setWakeToken).toHaveBeenLastCalledWith(
      'ExponentPushToken[orchard-bell]',
      LinkWakePlatform.Ios
    );

    useDebugStore.setState({ experimentalFeatures: {} });
    remoteLink.refresh();
    expect(remote.setWakeToken).toHaveBeenLastCalledWith(undefined, LinkWakePlatform.Ios);
    remoteLink.background();
  });

  vaultIt('keeps the screen awake under the remote link tag while a browser is connected', () => {
    global.WebSocket = jest.fn(() => ({
      send: jest.fn(),
      close: jest.fn(),
    })) as unknown as typeof WebSocket;
    useDebugStore.setState({ experimentalFeatures: { remoteLink: true } });
    (remote.linkedRooms as jest.Mock).mockReturnValue([ROOM_A]);
    (remote.connectedCount as jest.Mock).mockReturnValue(1);

    remoteLink.foreground();
    jest.advanceTimersByTime(2_000);
    expect(activateKeepAwakeAsync).toHaveBeenCalledWith('veloq-remote-link');

    remoteLink.background();
    expect(deactivateKeepAwake).toHaveBeenCalledWith('veloq-remote-link');

    useDebugStore.setState({ experimentalFeatures: {} });
    (remote.linkedRooms as jest.Mock).mockReturnValue([]);
    (remote.connectedCount as jest.Mock).mockReturnValue(0);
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

  it('closes when Connect is switched off while in front', () => {
    const { engine, link, toggle } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    toggle.on = false;
    link.refresh();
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

  vaultIt('asks again on each poll tick while it is wanted', () => {
    const { engine, link, toggle } = harness([ROOM_A]);
    toggle.direct = true;
    link.foreground();
    const before = listenCalls(engine).filter(Boolean).length;
    jest.advanceTimersByTime(2_000 * 2);
    expect(listenCalls(engine).filter(Boolean).length).toBeGreaterThan(before);
  });
});
