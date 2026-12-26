import type { UsbWatchState } from '@/shared/native/usbWatch';

/** How long a watch may stay getting ready before the page says how to reseat it. */
export const PREPARING_SLOW_MS = 60_000;

type WatchImportLineKey =
  | 'preparing'
  | 'preparingSlow'
  | 'needsTap'
  | 'busy'
  | 'ready'
  | 'reading'
  | 'finished'
  | 'stalled'
  | 'unsupported'
  | 'off';

/** The one line each state of the session says, and the same line for every state in its fixed cell. */
export function watchImportLineKey(
  state: UsbWatchState,
  preparingSlow: boolean
): WatchImportLineKey | null {
  switch (state) {
    case 'absent':
      return null;
    case 'preparing':
      return preparingSlow ? 'preparingSlow' : 'preparing';
    default:
      return state;
  }
}

/** The action a state offers, if any. */
type WatchImportAction = 'connect' | 'read' | 'cancel' | 'turnOn' | null;

export function watchImportAction(state: UsbWatchState): WatchImportAction {
  switch (state) {
    case 'needsTap':
      return 'connect';
    case 'ready':
    case 'finished':
      return 'read';
    case 'reading':
      return 'cancel';
    case 'off':
      return 'turnOn';
    default:
      return null;
  }
}
