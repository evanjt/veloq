/**
 * What a restore that went through says. It reports a finished change and asks nothing, so it is
 * a notice rather than an alert; a refused restore stays an alert.
 */

import { router } from 'expo-router';
import { settings } from 'veloqrs';
import type { TFunction } from 'i18next';

import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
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

export function showRestoreNotice(outcome: RestoreOutcome, t: TFunction): void {
  if (outcome === 'held') {
    showNotice({ message: t('backup.heldUntilSignIn'), duration: NOTICE_LONG_MS });
    return;
  }
  // A Garmin-only library gets its rides back from Garmin's backfill, which
  // places the restored records as each ride is stored.
  const garminOnly = sourceFor({ authMethod: useAuthStore.getState().authMethod })?.id === 'garmin';
  const restored = garminOnly ? 'backup.recordRestoredGarmin' : 'backup.recordRestored';
  const lines = [t(restored), ...restoreDropLines(outcome, t)];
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
