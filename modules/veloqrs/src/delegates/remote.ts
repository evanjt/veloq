/**
 * Linked browser delegates: the browsers trusted to read this library from
 * another device.
 */

import type {
  DisconnectReason,
  FfiLinkGarminAnswer,
  FfiPhoneAsk,
  FfiLinkedDevice,
  FfiLinkedDevicesScreen,
  FfiPairingAsk,
  FfiRemoteWrite,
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
  if (!host.ready) return { browsers: [], refusedToday: 0 };
  return host.timed('linkedDevicesScreen', () =>
    host.engine.remote().linkedDevicesScreen(writesLimit, connectionsLimit)
  );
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

/** Give a linked browser a new name. False for a blank name or an id none has. */
export function renameLinkedDevice(host: DelegateHost, id: string, name: string): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('renameLinkedDevice', () => host.engine.remote().renameLinkedDevice(id, name));
}

/**
 * Answer a linked browser's connection offer. Throws when the browser is not
 * linked or the offer does not parse.
 */
export function acceptOffer(host: DelegateHost, offer: string): Promise<string> {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('acceptOffer', () => host.engine.remote().acceptOffer(offer));
}

/** The relay rooms to wait in while the app is open, one per linked browser. */
export function linkedRooms(host: DelegateHost): string[] {
  if (!host.ready) return [];
  return host.timed('linkedRooms', () => host.engine.remote().linkedRooms());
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

/** Set the name this phone gives a linked browser in its hello; blank sends none. */
export function setDeviceName(host: DelegateHost, name: string): void {
  if (!host.ready) return;
  host.timed('setDeviceName', () => host.engine.remote().setDeviceName(name));
}

/** How many linked browsers are connected now. */
export function connectedCount(host: DelegateHost): number {
  if (!host.ready) return 0;
  return host.timed('connectedCount', () => host.engine.remote().connectedCount());
}

/** Open a pairing from a browser's QR code. Returns the room it waits in. */
export function beginPairing(host: DelegateHost, qr: string): string {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('beginPairing', () => host.engine.remote().beginPairing(qr));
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
