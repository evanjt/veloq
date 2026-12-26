/**
 * What a restore that went through says. It reports a finished change and asks nothing, so it is
 * a notice rather than an alert; a refused restore stays an alert.
 */

import { router } from 'expo-router';
import { FfiBackupScope, settings } from 'veloqrs';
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
  /**
   * Scopes the backed-up library sent that this phone's own choice does not. The restore never
   * changes the choice, so these only say what a later file or recording will not reach.
   */
  widerScopes?: FfiBackupScope[] | undefined;
  /** Rows of a table a newer Veloq wrote that this restore skipped. */
  unknownRows?: number | undefined;
  /** What the restore did about this phone's recovery key, when it went through a record. */
  recoveryKey?: AdoptOutcome | undefined;
  /**
   * The file was a copy of an older database. Its record is restored, but its activities are not
   * in it, so they are not brought in by this restore.
   */
  databaseCopy?: boolean | undefined;
  /**
   * Items the file lists that this build could not read, activities and any other kind. They stay
   * in the file.
   */
  ridesRefused?: number | undefined;
  /**
   * The record is restored but storing the file's activities stopped part way. Importing the same
   * file again carries on.
   */
  activitiesStopped?: boolean | undefined;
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

/**
 * What a database copy's restore says of its activities, which the file still holds but the
 * restore does not bring in. They download again only where the restored line says the rides
 * come back, so the two lines agree.
 */
function databaseCopyLineKey(
  origin: LibraryOrigin
): 'backup.databaseCopyActivities' | 'backup.databaseCopyNoActivities' {
  return restoredLineKey(origin) === 'backup.recordRestored'
    ? 'backup.databaseCopyActivities'
    : 'backup.databaseCopyNoActivities';
}

/** The line saying what became of the recovery key, none when a saved key was left alone. */
function recoveryKeyLine(
  outcome: AdoptOutcome | undefined
):
  | 'backup.recoveryKeyStays'
  | 'backup.recoveryKeyNewOlder'
  | 'backup.recoveryKeyNewUnlisted'
  | 'backup.recoveryKeyNew'
  | null {
  switch (outcome) {
    case 'adopted':
      return 'backup.recoveryKeyStays';
    case 'older':
      return 'backup.recoveryKeyNewOlder';
    case 'unlisted':
      return 'backup.recoveryKeyNewUnlisted';
    case 'platform':
      return 'backup.recoveryKeyNew';
    default:
      return null;
  }
}

/** The line saying what the last phone backed up that this one does not, none when nothing. */
function widerScopesLine(
  scopes: FfiBackupScope[] | undefined
): 'backup.widerScopesBoth' | 'backup.widerScopesActivity' | 'backup.widerScopesWellness' | null {
  const activity = scopes?.includes(FfiBackupScope.Activity) ?? false;
  const wellness = scopes?.includes(FfiBackupScope.Wellness) ?? false;
  if (activity && wellness) return 'backup.widerScopesBoth';
  if (activity) return 'backup.widerScopesActivity';
  if (wellness) return 'backup.widerScopesWellness';
  return null;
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
  const origin = libraryOriginNow();
  const lines = [t(restoredLineKey(origin)), ...restoreDropLines(outcome, t)];
  if (outcome.unknownRows) {
    lines.push(t('backup.unknownRowsNotRestored', { count: outcome.unknownRows }));
  }
  if (outcome.databaseCopy) lines.push(t(databaseCopyLineKey(origin)));
  if (outcome.ridesRefused) lines.push(t('backup.itemsNotRead', { count: outcome.ridesRefused }));
  if (outcome.activitiesStopped) lines.push(t('backup.activitiesStopped'));
  const keyLine = recoveryKeyLine(outcome.recoveryKey);
  if (keyLine) lines.push(t(keyLine));
  if (alone) lines.push(t('backup.restoreSiblingsHint'));
  const widerLine = widerScopesLine(outcome.widerScopes);
  if (widerLine) lines.push(t(widerLine));
  showNotice({
    message: lines.join('\n'),
    duration: NOTICE_LONG_MS,
    ...(widerLine && {
      action: {
        label: t('backup.sectionDestinations'),
        onPress: () => router.navigate('/backup-destinations'),
      },
    }),
  });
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
        // The export privacy row sits on the export screen, not the settings summary.
        onPress: () => router.navigate('/backup-export'),
      },
    ],
  });
}
