import { create } from 'zustand';

interface RemoteLinkStatus {
  /** How many linked devices are connected now, for the banner that says so. */
  connected: number;
  /** Who those devices are, for the banner that names the only one. */
  clients: { name: string; kind: string }[];
  /** Whether a linked device's import or export is under way, with or without a link. */
  transferUnderWay: boolean;
  /** How many browsers are linked, as the settings row last read it. */
  linked: number;
  /** How many rooms the phone is open in on the relay, waiting for a browser. */
  rooms: number;
  /** Whether the system refused this phone local network access, so linked devices connect through the helper server. */
  directRefused: boolean;
}

export const useRemoteLinkStatus = create<RemoteLinkStatus>(() => ({
  connected: 0,
  clients: [],
  transferUnderWay: false,
  linked: 0,
  rooms: 0,
  directRefused: false,
}));
