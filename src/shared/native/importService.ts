/**
 * The Android foreground service an import holds while it runs.
 *
 * Android freezes a backgrounded app that holds no foreground service, and the import's thread
 * with it, so the service keeps the process running with a progress notification for as long as
 * the engine's job runs. No JavaScript timer fires out of the foreground, so the service reads
 * the job itself, draws its counts, and when the job ends with the app not in front, posts the
 * outcome and stops. It starts only while the app is in front, which is where every import
 * starts. iOS has no service: its `VeloqImport` module keeps these texts and, when the app leaves
 * the front with the job running, requests a background processing task that carries the job on
 * and posts the outcome. Where neither module exists `requireOptionalNativeModule` answers null.
 */

import { requireOptionalNativeModule } from 'expo-modules-core';

import { i18n } from '@/i18n';

/** The notification's text, in the athlete's language. `{stored}` and `{seen}` are the counts. */
interface ImportNoticeTexts {
  channel: string;
  running: string;
  done: string;
  stopped: string;
  counts: string;
}

interface VeloqImportModule {
  keepRunning(texts: ImportNoticeTexts): boolean;
}

/** The texts the service draws, with the counts left as markers it fills in. */
function importNoticeTexts(): ImportNoticeTexts {
  return {
    channel: i18n.t('importCollection.channelName'),
    running: i18n.t('importCollection.runningTitle'),
    done: i18n.t('importCollection.doneTitle'),
    stopped: i18n.t('importCollection.stoppedTitle'),
    counts: i18n.t('importCollection.storedOfSeen', { stored: '{stored}', seen: '{seen}' }),
  };
}

/**
 * Hold the service for the import the engine is running. False when there is no service on this
 * platform or Android refused it; the import runs either way, only not out of the foreground.
 */
export function keepImportRunning(): boolean {
  try {
    return (
      requireOptionalNativeModule<VeloqImportModule>('VeloqImport')?.keepRunning(
        importNoticeTexts()
      ) ?? false
    );
  } catch {
    return false;
  }
}
