/**
 * Linked browser delegates: the browsers trusted to read this library from
 * another device.
 */

import type {
  DisconnectReason,
  FfiLinkAnnouncement,
  FfiLinkDirect,
  FfiLinkEndpoints,
  FfiLinkGarminAnswer,
  FfiPhoneAsk,
  FfiLinkedDevice,
  FfiLinkedDevicesScreen,
  FfiConnectedClient,
  FfiPairingAsk,
  FfiPairingRoom,
  FfiPutBack,
  FfiRemoteWrite,
  LinkWakePlatform,
} from '../generated/veloqrs';
import type { DelegateHost } from './host';

/** Every linked browser, most recently linked first. */
export function listLinkedDevices(host: DelegateHost): FfiLinkedDevice[] {
  if (!host.ready) return [];
  return host.timed('listLinkedDevices', () => host.engine.remote().listLinkedDevices());
}

/** The most recent changes one linked browser made, newest first. */
export function recentWrites(
  host: DelegateHost,
  deviceId: string,
  limit: number
): FfiRemoteWrite[] {
  if (!host.ready) return [];
  return host.timed('recentWrites', () => host.engine.remote().recentWrites(deviceId, limit));
}

/**
 * The linked-devices screen in one read: each browser with its recent changes
 * and connections, and how many offers from an unlinked certificate were
 * refused today.
 */
export function linkedDevicesScreen(
  host: DelegateHost,
  writesLimit: number,
  connectionsLimit: number
): FfiLinkedDevicesScreen {
  if (!host.ready)
    return { browsers: [], refusedToday: 0, helperServer: true, removed: [], needsRelink: false };
  return host.timed('linkedDevicesScreen', () =>
    host.engine.remote().linkedDevicesScreen(writesLimit, connectionsLimit)
  );
}

/**
 * Put back what one logged change of a linked device replaced. Refuses, changing nothing, when the
 * change is gone, kept no earlier state, was put back already or its item has changed since.
 */
export function putBackRemoteWrite(host: DelegateHost, id: string): FfiPutBack {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('putBackRemoteWrite', () => host.engine.remote().putBackRemoteWrite(id));
}

/** Unlink a browser so it can never reconnect. False when none had that id. */
export function removeLinkedDevice(host: DelegateHost, id: string): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('removeLinkedDevice', () => host.engine.remote().removeLinkedDevice(id));
}

/** End one browser's connection now, keeping its link. False when none had that id. */
export function disconnectLinkedDevice(host: DelegateHost, id: string): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('disconnectLinkedDevice', () =>
    host.engine.remote().disconnectLinkedDevice(id)
  );
}

/** End one live connection, keeping the device's link. False when none had that id. */
export function disconnectLinkedConnection(host: DelegateHost, id: number): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('disconnectLinkedConnection', () =>
    host.engine.remote().disconnectLinkedConnection(id)
  );
}

/** Give a linked browser a new name. False for a blank name or an id none has. */
export function renameLinkedDevice(host: DelegateHost, id: string, name: string): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('renameLinkedDevice', () => host.engine.remote().renameLinkedDevice(id, name));
}

/**
 * Replace the rights a linked device holds with `scope`; read is always kept.
 * A device that loses a right is disconnected at once. False when none had
 * that id; throws for a word that is not a scope.
 */
export function setLinkedDeviceScope(host: DelegateHost, id: string, scope: string[]): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('setLinkedDeviceScope', () =>
    host.engine.remote().setLinkedDeviceScope(id, scope)
  );
}

/**
 * Answer a linked browser's connection offer, which arrived in `room`. Throws
 * when the browser is not linked, the offer does not parse, or a pair that
 * sets up under a seal sent it plain.
 */
export function acceptOffer(host: DelegateHost, room: string, offer: string): Promise<string> {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('acceptOffer', () => host.engine.remote().acceptOffer(room, offer));
}

/** The relay rooms to wait in while the app is open, one per linked browser. */
export function linkedRooms(host: DelegateHost): string[] {
  if (!host.ready) return [];
  return host.timed('linkedRooms', () => host.engine.remote().linkedRooms());
}

/**
 * The relay a room is joined on, the address its room id is appended to: the
 * one its invitation named, else the one its link was made at, else the
 * phone's own setting, else Veloq's.
 */
export function relayForRoom(host: DelegateHost, room: string): string {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('relayForRoom', () => host.engine.remote().relayForRoom(room));
}

/**
 * Set the relay and STUN server the phone's links use, a blank one meaning
 * Veloq's own. Throws for an address of the wrong shape, and changes nothing.
 */
export function setLinkEndpoints(
  host: DelegateHost,
  relay: string | undefined,
  stun: string | undefined
): FfiLinkEndpoints {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('setLinkEndpoints', () => host.engine.remote().setLinkEndpoints(relay, stun));
}

/**
 * Keep whether the link `id` is reached only at the phone's address. Off, the
 * phone waits for it in its relay room again. False when no such link exists.
 */
export function setLinkOnlyDirect(host: DelegateHost, id: string, onlyDirect: boolean): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('setLinkOnlyDirect', () =>
    host.engine.remote().setLinkOnlyDirect(id, onlyDirect)
  );
}

/**
 * Switch the phone's use of relay rooms on or off. Off, a linked browser
 * reaches the phone only on the same network and wakes stop; no wake record
 * is removed.
 */
export function setLinkHelperServer(host: DelegateHost, on: boolean): void {
  if (!host.ready) throw new Error('Engine not initialised');
  host.timed('setLinkHelperServer', () => host.engine.remote().setLinkHelperServer(on));
}

/** Forget every removed computer and what it changed. */
export function clearRemovedLinks(host: DelegateHost): void {
  if (!host.ready) throw new Error('Engine not initialised');
  host.timed('clearRemovedLinks', () => host.engine.remote().clearRemovedLinks());
}

/** Whether the saved relay takes a WebSocket within a short limit. */
export function probeRelay(host: DelegateHost): Promise<boolean> {
  if (!host.ready) return Promise.reject(new Error('Engine not initialised'));
  return host.timedAsync('probeRelay', () => host.engine.remote().probeRelay());
}

/**
 * The relay room of the live link a wake id belongs to, none when no live link
 * derives it, and none while the engine is not ready.
 */
export function wakeRoom(host: DelegateHost, id: string): string | undefined {
  if (!host.ready) return undefined;
  return host.timed('wakeRoom', () => host.engine.remote().wakeRoom(id));
}

/**
 * The name of the linked browser a wake id belongs to, none when no live link
 * derives it, and none while the engine is not ready.
 */
export function wakeName(host: DelegateHost, id: string): string | undefined {
  if (!host.ready) return undefined;
  return host.timed('wakeName', () => host.engine.remote().wakeName(id));
}

/**
 * Hand over the push token a linked browser's wake is sent to, or none when
 * the link is switched off or no token can be had. The engine registers each
 * live link's wake with the relay, or removes every registration, on its own
 * thread.
 */
export function setWakeToken(
  host: DelegateHost,
  token: string | undefined,
  platform: LinkWakePlatform
): void {
  if (!host.ready) return;
  host.timed('setWakeToken', () => host.engine.remote().setWakeToken(token, platform));
}

/** End every linked browser's connection, telling each why first. */
export function disconnectAll(host: DelegateHost, reason: DisconnectReason): void {
  if (!host.ready) return;
  host.timed('disconnectAll', () => host.engine.remote().disconnectAll(reason));
}

/** Say whether the app is in front; a linked browser's write is answered only while it is. */
export function setInFront(host: DelegateHost, inFront: boolean): void {
  if (!host.ready) return;
  host.timed('setInFront', () => host.engine.remote().setInFront(inFront));
}

/**
 * Open or close the direct listener a linked client on the same network
 * connects to, and answer where it is bound, none once closed.
 */
export function directListen(
  host: DelegateHost,
  open: boolean
): Promise<FfiLinkDirect | undefined> {
  if (!host.ready) return Promise.resolve(undefined);
  return host.timedAsync('directListen', () => host.engine.remote().directListen(open));
}

/** Every address the direct listener is bound on now, none while it is closed. */
export function directAddresses(host: DelegateHost): FfiLinkDirect[] {
  if (!host.ready) return [];
  return host.timed('directAddresses', () => host.engine.remote().directAddresses());
}

/**
 * The DNS-SD service the phone announces while the direct listener is open,
 * none while it is closed.
 */
export function directAnnouncement(host: DelegateHost): FfiLinkAnnouncement | undefined {
  if (!host.ready) return undefined;
  return host.timed('directAnnouncement', () => host.engine.remote().directAnnouncement());
}

/** Set the name this phone gives a linked browser in its hello; blank sends none. */
export function setDeviceName(host: DelegateHost, name: string): void {
  if (!host.ready) return;
  host.timed('setDeviceName', () => host.engine.remote().setDeviceName(name));
}

/**
 * Hand the engine the 32-byte secret the platform keeps for this device, which
 * seals the phone's private key. True when the engine took it.
 */
export function setDeviceSecret(host: DelegateHost, secret: ArrayBuffer): boolean {
  if (!host.ready) return false;
  host.timed('setDeviceSecret', () => host.engine.remote().setDeviceSecret(secret));
  return true;
}

/**
 * The platform held no secret and made a new one: the identity sealed under the
 * old one goes with the links made under it. Call it only on a definite answer
 * of no such key. True when the engine took it.
 */
export function replaceDeviceSecret(host: DelegateHost, secret: ArrayBuffer): boolean {
  if (!host.ready) return false;
  host.timed('replaceDeviceSecret', () => host.engine.remote().replaceDeviceSecret(secret));
  return true;
}

/** Who is connected now, name and kind. */
export function connectedClients(host: DelegateHost): FfiConnectedClient[] {
  if (!host.ready) return [];
  return host.timed('connectedClients', () => host.engine.remote().connectedClients());
}

/**
 * The rooms of `linkedRooms` whose own device is connected to the listener now,
 * none before the engine is ready.
 */
export function roomsConnectedDirectly(host: DelegateHost): string[] {
  if (!host.ready) return [];
  return host.timed('roomsConnectedDirectly', () => host.engine.remote().roomsConnectedDirectly());
}

/** Whether a linked device's import or export is under way, kept after its link drops. */
export function transferUnderWay(host: DelegateHost): boolean {
  if (!host.ready) return false;
  return host.timed('transferUnderWay', () => host.engine.remote().transferUnderWay());
}

/** Open a pairing from a client's QR code or a typed code, off the JS thread. Returns its room and kind. */
export function beginPairing(host: DelegateHost, qr: string): Promise<FfiPairingRoom> {
  if (!host.ready) return Promise.reject(new Error('Engine not initialised'));
  return host.timedAsync('beginPairing', () => host.engine.remote().beginPairing(qr));
}

/** The proved client waiting to be accepted, with the rights it asks, or null. */
export function pairingAsk(host: DelegateHost): FfiPairingAsk | null {
  if (!host.ready) return null;
  return host.timed('pairingAsk', () => host.engine.remote().pairingAsk()) ?? null;
}

/**
 * Accept or decline the waiting client, granting only the asked rights listed
 * in `granted`. True when one was linked.
 */
export function confirmPairingGranting(
  host: DelegateHost,
  accept: boolean,
  granted: string[]
): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('confirmPairingGranting', () =>
    host.engine.remote().confirmPairingGranting(accept, granted)
  );
}

/**
 * Accept the waiting client for one sitting, granting only the asked rights in
 * `granted`. True when one was linked.
 */
export function confirmPairingOnce(host: DelegateHost, granted: string[]): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('confirmPairingOnce', () => host.engine.remote().confirmPairingOnce(granted));
}

/**
 * Accept the proved client as a new device beside the one it would renew,
 * granting the rights in `granted`. True when one was linked.
 */
export function confirmPairingAsNew(host: DelegateHost, granted: string[]): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('confirmPairingAsNew', () => host.engine.remote().confirmPairingAsNew(granted));
}

/** Close the open pairing. */
export function cancelPairing(host: DelegateHost): void {
  if (!host.ready) return;
  host.timed('cancelPairing', () => host.engine.remote().cancelPairing());
}

/** The next request from a linked browser that waits for this app, or null. Each is shown once. */
export function phoneRequest(host: DelegateHost): FfiPhoneAsk | null {
  if (!host.ready) return null;
  return host.timed('phoneRequest', () => host.engine.remote().phoneRequest()) ?? null;
}

/** The key a waiting request carries, given once, or null. */
export function phoneSecret(host: DelegateHost, id: number): string | null {
  if (!host.ready) return null;
  return host.timed('phoneSecret', () => host.engine.remote().phoneSecret(id)) ?? null;
}

/** Answer a waiting request. False when it has ended. */
export function phoneAnswer(host: DelegateHost, id: number, answer: FfiLinkGarminAnswer): boolean {
  if (!host.ready) return false;
  return host.timed('phoneAnswer', () => host.engine.remote().phoneAnswer(id, answer));
}

/** Whether a waiting request is still held for an answer. False once it has ended. */
export function phoneOpen(host: DelegateHost, id: number): boolean {
  if (!host.ready) return false;
  return host.timed('phoneOpen', () => host.engine.remote().phoneOpen(id));
}
