/**
 * The app's side of the watch session, which lives in the Android process outside any screen.
 * Everything here no-ops without the module, which is every platform but Android.
 */
import { requireOptionalNativeModule } from 'expo';

interface VeloqUsbWatchModule {
  setEnabled(on: boolean): void;
  wipe(): void;
}

const VeloqUsbWatch = requireOptionalNativeModule<VeloqUsbWatchModule>('VeloqUsbWatch');

/** Turns the attach component and the session on or off with the experimental switch. */
export function setUsbWatchEnabled(on: boolean): void {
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
