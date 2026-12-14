/**
 * Resumes the ride packs a consented restore left owed, once the radio is up.
 *
 * The resume module reaches the platform key, which needs a native module the backup suites do
 * not load, so it is required only when an owed, consented run exists.
 */

import * as Network from 'expo-network';
import { deviceOwedLedger } from '../backup/owedPackLedger';

async function isRadioUp(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return state.isConnected !== false && state.isInternetReachable !== false;
  } catch {
    // empty-on-error: an unreadable network state counts as up, so a run is tried.
    return true;
  }
}

let running: Promise<void> | null = null;

/** Runs a consented owed pack restore without the restore screen. Never throws. */
export function resumeConsentedOwedPacks(): Promise<void> {
  if (running) return running;
  if (!deviceOwedLedger.read()?.consented) return Promise.resolve();
  running = (async () => {
    try {
      if (!(await isRadioUp())) return;
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { resumeOwedPacksOnDevice } = require('../backup/owedPackResume');
      await resumeOwedPacksOnDevice();
    } catch {
      // empty-on-error: the owed offer stays for the next trigger.
    } finally {
      running = null;
    }
  })();
  return running;
}
