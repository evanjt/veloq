import * as FileSystem from 'expo-file-system/legacy';

import { getEngine, getRouteDbPath } from '@/shared/native/engine';
import { engineErrorTag } from '@/shared/native/engineError';

import { excludeSetAsideCopies, recoverPanicLog } from './databaseSidecars';
import { postQuarantineWarning } from './quarantineWarning';

/**
 * Read what the open just salvaged, warn when it lost something owned, and keep every copy of the library set
 * aside out of the device backup. Called after every foreground open, which
 * comes after the App Group move sets a library aside. The engine marks the
 * files it makes itself, in whichever process opens the library; this is the
 * check that a mark took and the mark for a copy an earlier build left. Documents is read too, because
 * every build before the App Group move quarantined there and the move takes
 * only the database.
 */
export function captureQuarantineReport(): void {
  try {
    const report = getEngine()?.takeQuarantineReport();
    if (report) {
      // The engine hands the report over once, so it is acted on here and kept nowhere.
      void postQuarantineWarning(report).catch((error: unknown) => {
        console.warn('[Quarantine] Could not post the warning:', engineErrorTag(error) ?? error);
      });
    }
  } catch (error) {
    // The copies set aside below are still marked; only the counts are lost.
    console.warn('[Quarantine] Could not read the report:', engineErrorTag(error) ?? error);
  }
  const documents = FileSystem.documentDirectory?.replace(/^file:\/\//, '');
  const beside = new Set([getRouteDbPath(), documents ? `${documents}routes.db` : null]);
  for (const dbPath of beside) {
    if (dbPath) void excludeSetAsideCopies(dbPath);
    if (dbPath) void recoverPanicLog(dbPath);
  }
}
