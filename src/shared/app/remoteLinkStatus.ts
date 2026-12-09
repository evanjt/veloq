import { create } from 'zustand';

interface RemoteLinkStatus {
  /** How many linked browsers are connected now, for the banner that says so. */
  connected: number;
  /** Whether a linked device's import or export is under way, with or without a link. */
  transferUnderWay: boolean;
  /** How many browsers are linked, as the settings row last read it. */
  linked: number;
  /** How many rooms the phone is open in on the relay, waiting for a browser. */
  rooms: number;
}

export const useRemoteLinkStatus = create<RemoteLinkStatus>(() => ({
  connected: 0,
  transferUnderWay: false,
  linked: 0,
  rooms: 0,
}));
