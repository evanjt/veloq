// What the linked devices pane draws, from the phone's two answers: the table of devices with this
// browser first, and this browser's connection history newest first. Pure, so a test drives it with
// answers and no page. The rights are the phone's own words; the page keeps no list of which
// method needs which right.

import type { Methods } from './schema';

type DevicesAnswer = Methods['status.linkedDevices']['result'];
type ConnectionsAnswer = Methods['status.connections']['result'];

export type DeviceRow = {
  id: string;
  name: string;
  kind: string;
  /** The rights the athlete gave it, as the phone words them. */
  rights: string[];
  /** Whether `read` is the only right it holds. */
  readOnly: boolean;
  createdAt: number;
  lastSeenAt: number | null;
  connectedSince: number | null;
  thisBrowser: boolean;
};

export type ConnectionRow = {
  startedAt: number;
  endedAt: number | null;
  endReason: string | null;
  network: 'thisNetwork' | 'internet';
  country: string | null;
};

/** The linked devices, this browser first and the rest in the order the phone gave them. */
export function deviceRows(answer: DevicesAnswer): DeviceRow[] {
  const rows = answer.devices.map((device) => ({
    id: device.id,
    name: device.name,
    kind: device.kind,
    rights: device.scope,
    readOnly: device.scope.every((right) => right === 'read'),
    createdAt: device.createdAt,
    lastSeenAt: device.lastSeenAt,
    connectedSince: device.connectedSince,
    thisBrowser: device.id === answer.thisBrowser,
  }));
  return [...rows.filter((row) => row.thisBrowser), ...rows.filter((row) => !row.thisBrowser)];
}

/** One device's connections, newest first. */
export function connectionRows(answer: ConnectionsAnswer, deviceId: string): ConnectionRow[] {
  return answer.connections
    .filter((connection) => connection.deviceId === deviceId)
    .sort((a, b) => b.startedAt - a.startedAt)
    .map((connection) => ({
      startedAt: connection.startedAt,
      endedAt: connection.endedAt,
      endReason: connection.endReason,
      network: connection.thisNetwork ? 'thisNetwork' : 'internet',
      country: connection.country,
    }));
}

/**
 * Whether this browser holds `right`, in the phone's word for it: null until the phone has
 * answered and named which device asked, so a page draws nothing it cannot yet know.
 */
export function browserHolds(answer: DevicesAnswer | undefined, right: string): boolean | null {
  const self = answer?.devices.find((device) => device.id === answer.thisBrowser);
  return self ? self.scope.includes(right) : null;
}
