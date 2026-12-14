/**
 * Which scopes an automatic backup carries beside the metadata record.
 *
 * The engine owns the choice and reads it back through the backup screen read.
 * A run reads it once at its start and works from that answer, so a switch
 * flipped mid-run takes effect on the next run.
 */
import { settings, FfiBackupScope } from 'veloqrs';

export interface BackupScopes {
  activity: boolean;
  wellness: boolean;
}

/** The scopes the engine says a backup carries. Nothing but the record when the read fails. */
export function readBackupScopes(): BackupScopes {
  try {
    const scopes = settings.getBackupScreenData()?.scopes ?? [];
    return {
      activity: scopes.includes(FfiBackupScope.Activity),
      wellness: scopes.includes(FfiBackupScope.Wellness),
    };
  } catch {
    return { activity: false, wellness: false };
  }
}

/** Turn activity data or wellness on or off for this install. */
export function setBackupScope(scope: 'activity' | 'wellness', on: boolean): void {
  settings.setBackupScope(
    scope === 'activity' ? FfiBackupScope.Activity : FfiBackupScope.Wellness,
    on
  );
}

const SETTING_ACTIVITY_SCOPE = '__backup_scope_activity';
const SETTING_WELLNESS_SCOPE = '__backup_scope_wellness';

/** Drop the choice with the destinations, so the next athlete starts from the platform's defaults. */
export function forgetBackupScopes(): void {
  settings.deleteSetting(SETTING_ACTIVITY_SCOPE);
  settings.deleteSetting(SETTING_WELLNESS_SCOPE);
}
