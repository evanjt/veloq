/**
 * What a restore that went through says. It reports a finished change and asks nothing, so it is
 * a notice rather than an alert; a refused restore stays an alert.
 */

import { router } from 'expo-router';
import { settings } from 'veloqrs';
import type { TFunction } from 'i18next';

import type { AdoptOutcome } from './backupKey';
import { libraryOriginNow } from '@/shared/app/source/useLibraryOrigin';
import type { LibraryOrigin } from '@/shared/app/source/libraryOrigin';
import { chooseAction } from '@/shared/ui/dialog';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';

/** What the latest restore gave up on, every pass so far included, as the engine counts it. */
interface RestoreDrops {
  /** History rows left in the backup file because no section here covers their ground. */
  notRestored: number;
  /** Route names whose routes the grouping here merged into one already named. */
  namesNotRestored: number;
}

/** What a restore that went through reports, as the engine answers it. */
export interface RestoreReport extends RestoreDrops {
  /**
   * The file says a home was chosen for export privacy and holds none, as no
   * backup does, so exports stay trimmed until the athlete sets it again or
   * disregards it.
   */
  exportHomeLeftOut: boolean;
  /** What the restore did about this phone's recovery key, when it went through a record. */
  recoveryKey?: AdoptOutcome | undefined;
}

/** `held`: the backup waits for the sign-in that lets it land. Otherwise it is in, with its drops. */
export type RestoreOutcome = 'held' | RestoreReport;

/** One line per kind of row a restore gave up on, empty when it gave up on none. */
export function restoreDropLines(drops: RestoreDrops, t: TFunction): string[] {
  const lines: string[] = [];
  if (drops.namesNotRestored > 0) {
    lines.push(t('backup.namesNotRestored', { count: drops.namesNotRestored }));
  }
  if (drops.notRestored > 0) {
    lines.push(t('backup.historyNotRestored', { count: drops.notRestored }));
  }
  return lines;
}

/**
 * Which connected source sends the rides again. intervals.icu takes the line when both are
 * connected; Garmin's backfill places the restored records as each ride is stored; a library
 * with neither downloads nothing.
 */
function restoredLineKey(
  origin: LibraryOrigin
): 'backup.recordRestored' | 'backup.recordRestoredGarmin' | 'backup.recordRestoredNoRides' {
  if (origin.intervals) return 'backup.recordRestored';
  if (origin.garmin) return 'backup.recordRestoredGarmin';
  // A library whose sources are not listed yet (a held restore landing at the first sign-in) is
  // not known to be one that sends nothing.
  return listedSources() ? 'backup.recordRestoredNoRides' : 'backup.recordRestored';
}

function listedSources(): boolean {
  try {
    return (settings.getLibrarySources()?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

/** The line saying what became of the recovery key, none when a saved key was left alone. */
function recoveryKeyLine(
  outcome: AdoptOutcome | undefined
): 'backup.recoveryKeyStays' | 'backup.recoveryKeyNewOlder' | 'backup.recoveryKeyNew' | null {
  switch (outcome) {
    case 'adopted':
      return 'backup.recoveryKeyStays';
    case 'older':
      return 'backup.recoveryKeyNewOlder';
    case 'platform':
      return 'backup.recoveryKeyNew';
    default:
      return null;
  }
}

/**
 * `alone` marks a sealed record that came as a single file, whose rides and wellness are in files
 * beside it that nothing here can reach.
 */
export function showRestoreNotice(
  outcome: RestoreOutcome,
  t: TFunction,
  { alone = false }: { alone?: boolean } = {}
): void {
  if (outcome === 'held') {
    showNotice({ message: t('backup.heldUntilSignIn'), duration: NOTICE_LONG_MS });
    return;
  }
  const restored = restoredLineKey(libraryOriginNow());
  const lines = [t(restored), ...restoreDropLines(outcome, t)];
  const keyLine = recoveryKeyLine(outcome.recoveryKey);
  if (keyLine) lines.push(t(keyLine));
  if (alone) lines.push(t('backup.restoreSiblingsHint'));
  showNotice({ message: lines.join('\n'), duration: NOTICE_LONG_MS });
  if (outcome.exportHomeLeftOut) askAboutExportHome(t);
}

/** The restore holds no home, and the trim stays on until the athlete chooses one of the two. */
function askAboutExportHome(t: TFunction): void {
  chooseAction({
    title: t('settings.exportPrivacyTitle'),
    message: t('backup.exportHomeLeftOut'),
    actions: [
      {
        label: t('backup.disregardExportHome'),
        destructive: true,
        onPress: () => settings.disregardExportHome(),
      },
      {
        label: t('backup.setExportHome'),
        // The export privacy row sits on the backup screen.
        onPress: () => router.navigate('/backup-settings'),
      },
    ],
  });
}
