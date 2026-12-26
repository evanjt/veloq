/**
 * The app's side of the watch session, which lives in the Android process outside any screen.
 * Everything here no-ops without the module, which is every platform but Android.
 */
import { requireOptionalNativeModule } from 'expo';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { useAuthStore } from '@/shared/app/AuthStore';

/** The session's states, as the module names them. */
export type UsbWatchState =
  | 'absent'
  | 'preparing'
  | 'needsTap'
  | 'busy'
  | 'ready'
  | 'reading'
  | 'finished'
  | 'stalled'
  | 'unsupported'
  | 'off';

/** What the connected watch lists, with its serial, in the engine's terms. */
interface UsbWatchListing {
  device: string;
  files: UsbWatchListedFile[];
}

/** The listing as the module holds it, each file with the watch's own `YYYYMMDDThhmmss` stamp or blank. */
interface NativeUsbWatchListing {
  device: string;
  files: { folder: string; name: string; size: number; modified: string }[];
}

interface Subscription {
  remove(): void;
}

interface VeloqUsbWatchModule {
  setEnabled(on: boolean): void;
  wipe(): void;
  state(): UsbWatchState;
  listed(): boolean;
  tap(): void;
  read(): void;
  cancel(): void;
  stagedFiles(): string[];
  watchInfo(): UsbWatchInfo;
  list(): Promise<UsbWatchListedFile[] | null>;
  readNamed(names: string[]): void;
  /** The activity folder as last listed, with the watch's serial, or null before a listing and after unplug. */
  listing(): NativeUsbWatchListing | null;
  /** Copies one listed file into staging and resolves with its staged name, or null. */
  readFile(folder: string, name: string): Promise<string | null>;
  addListener(event: 'onState', listener: (e: { state: UsbWatchState }) => void): Subscription;
  addListener(
    event: 'onProgress',
    listener: (e: { done: number; total: number }) => void
  ): Subscription;
}

const VeloqUsbWatch = requireOptionalNativeModule<VeloqUsbWatchModule>('VeloqUsbWatch');

/** Turns the attach component and the session on or off with the experimental switch. */
export function setUsbWatchEnabled(on: boolean): void {
  useUsbWatchSession.setState({ enabled: on });
  try {
    VeloqUsbWatch?.setEnabled(on);
  } catch {
    // The switch is stored regardless, and the next launch applies it again.
  }
}

/** Stops the session and deletes the staged files, for sign-out and the library wipe. */
export function wipeUsbWatch(): void {
  VeloqUsbWatch?.wipe();
}

/** The session as the screens read it: the state, and the progress of a read in step. */
interface UsbWatchSession {
  /** The experimental switch, as the store last applied it. */
  enabled: boolean;
  state: UsbWatchState;
  progress: { done: number; total: number } | null;
}

export const useUsbWatchSession = create<UsbWatchSession>(() => ({
  enabled: false,
  state: 'absent',
  progress: null,
}));

/** Whether a watch is on the cable: the session holds one in every state but absent. Off, after two faults, still has one plugged in. */
export function watchOnCable(state: UsbWatchState): boolean {
  return state !== 'absent';
}

/** Whether the watch feature shows at all: on, on Android and outside demo. */
export function useUsbWatchActive(): boolean {
  const enabled = useUsbWatchSession((s) => s.enabled);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  return enabled && Platform.OS === 'android' && !isDemoMode;
}

/** Keeps the session store in step with the module while the feature shows. Mount it once. */
export function useUsbWatchSessionSync(): void {
  const active = useUsbWatchActive();
  useEffect(() => {
    const module = VeloqUsbWatch;
    if (!active || !module) {
      useUsbWatchSession.setState({ state: 'absent', progress: null });
      return undefined;
    }
    useUsbWatchSession.setState({ state: module.state(), progress: null });
    const onState = module.addListener('onState', ({ state }) =>
      useUsbWatchSession.setState((prev) => ({
        state,
        progress: state === 'reading' ? prev.progress : null,
      }))
    );
    const onProgress = module.addListener('onProgress', (progress) =>
      useUsbWatchSession.setState({ progress })
    );
    return () => {
      onState.remove();
      onProgress.remove();
    };
  }, [active]);
}

/** Whether the phone's own device list holds a watch the matcher accepts. Sends nothing to it. */
export function usbWatchListed(): boolean {
  try {
    return VeloqUsbWatch?.listed() === true;
  } catch {
    return false;
  }
}

/** The athlete's tap: asks for the permission if needed, then connects. */
export function tapUsbWatch(): void {
  VeloqUsbWatch?.tap();
}

export function readUsbWatch(): void {
  VeloqUsbWatch?.read();
}

/** Takes effect after the file now being copied. */
export function cancelUsbWatch(): void {
  VeloqUsbWatch?.cancel();
}

/** One file the watch lists, in the engine's terms. The size and time are numbers of bytes and Unix seconds. */
export interface UsbWatchListedFile {
  folder: string;
  name: string;
  size: number;
  modified?: number;
}

/** The watch's own name and id from its USB descriptor, and where its copies are staged. */
export interface UsbWatchInfo {
  name: string | null;
  serial: string | null;
  staging: string;
}

/** The watch the session holds, or null without the module. */
export function usbWatchInfo(): UsbWatchInfo | null {
  return VeloqUsbWatch?.watchInfo() ?? null;
}

/** The watch's activity files while the session is ready, else null. Sends nothing the athlete did not ask for. */
export async function listUsbWatchFiles(): Promise<UsbWatchListedFile[] | null> {
  return (await VeloqUsbWatch?.list()) ?? null;
}

/** Copies only the named files. The session's state events say how it went. */
export function readUsbWatchFiles(names: string[]): void {
  VeloqUsbWatch?.readNamed(names);
}

/** Calls `listener` with each session state, such as `ready`, `reading` or `finished`. */
export function onUsbWatchState(listener: (state: UsbWatchState) => void): () => void {
  const subscription = VeloqUsbWatch?.addListener('onState', ({ state }) => listener(state));
  return () => subscription?.remove();
}

/**
 * The watch's `YYYYMMDDThhmmss[.s][Z|±hhmm]` stamp in Unix seconds, or undefined when blank or
 * unreadable. A stamp with no zone is the watch's local time, taken as the phone's.
 */
function watchStampSeconds(stamp: string): number | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(?:\.\d+)?(Z|[+-]\d{4})?$/.exec(
    stamp.trim()
  );
  if (!m) return undefined;
  const [y = 0, mo = 1, d = 1, h = 0, mi = 0, se = 0] = m.slice(1, 7).map(Number);
  const zone = m[7];
  let ms: number;
  if (zone == null) {
    ms = new Date(y, mo - 1, d, h, mi, se).getTime();
  } else {
    ms = Date.UTC(y, mo - 1, d, h, mi, se);
    if (zone !== 'Z') {
      const sign = zone.startsWith('-') ? -1 : 1;
      ms -= sign * (+zone.slice(1, 3) * 60 + +zone.slice(3, 5)) * 60_000;
    }
  }
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

/** What the plugged-in watch holds, or null before a listing, after unplug, or when the module cannot say. */
export function usbWatchListing(): UsbWatchListing | null {
  try {
    const held = VeloqUsbWatch?.listing() ?? null;
    if (!held) return null;
    return {
      device: held.device,
      files: held.files.map((file) => {
        const modified = watchStampSeconds(file.modified);
        return {
          folder: file.folder,
          name: file.name,
          size: file.size,
          ...(modified == null ? {} : { modified }),
        };
      }),
    };
  } catch {
    return null;
  }
}

/** Copies one listed file into staging and resolves with its staged name, or null when it could not. Sends nothing to the watch but the read of that file. */
export async function readUsbWatchFile(folder: string, name: string): Promise<string | null> {
  try {
    return (await VeloqUsbWatch?.readFile(folder, name)) ?? null;
  } catch {
    return null;
  }
}
