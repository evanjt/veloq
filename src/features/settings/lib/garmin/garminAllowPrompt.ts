import { create } from 'zustand';

/** The Allow question for a linked browser's Garmin key, while one is on screen. */
interface GarminAllowPromptState {
  browser: string | null;
  /** Settles the question that is up; a second call does nothing. */
  settle: ((allowed: boolean) => void) | null;
}

export const useGarminAllowPrompt = create<GarminAllowPromptState>(() => ({
  browser: null,
  settle: null,
}));

/**
 * Puts the Allow question up and resolves with the athlete's choice. It is taken down, and
 * resolves false, when `ended` aborts, which is how the app withdraws a question whose ask the
 * engine has finished with.
 */
export function askGarminAllow(browser: string, ended: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (allowed: boolean) => {
      if (settled) return;
      settled = true;
      ended.removeEventListener('abort', withdraw);
      // Only clear a prompt this question put up, never the next one's.
      if (useGarminAllowPrompt.getState().settle === settle) {
        useGarminAllowPrompt.setState({ browser: null, settle: null });
      }
      resolve(allowed);
    };
    const withdraw = () => settle(false);
    if (ended.aborted) {
      resolve(false);
      return;
    }
    ended.addEventListener('abort', withdraw);
    useGarminAllowPrompt.setState({ browser, settle });
  });
}
