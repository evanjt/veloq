// The phone facts the formatter reads. This file is what the web page and Node scripts load, so it
// imports no React Native. Metro takes `hostEnv.native.ts` in its place on the phone.

/** True when the interface runs right to left. */
export const isRtl = (): boolean => false;

/** Calls `onForeground` each time the app comes to the foreground. */
export function onAppForeground(_onForeground: () => void): void {}

/** The system clock setting, or null when the platform does not say. */
export function uses24hourClock(): boolean | null {
  const cycle = new Intl.DateTimeFormat().resolvedOptions().hourCycle;
  return cycle === undefined ? null : cycle === 'h23' || cycle === 'h24';
}
