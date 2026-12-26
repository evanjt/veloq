/**
 * The sealed record another library left on this phone, and the athlete's two answers for it.
 *
 * The record is named on its own, never as the newest backup from some place, so what Restore
 * opens is the record the run is refusing to overwrite.
 */

import type { TFunction } from 'i18next';

import { getEngine } from '@/shared/native/engine';
import { platformRecordUri } from '@/shared/storage/platformRecord';
import {
  answerForeignRecord,
  holdsUnansweredForeignRecord,
  markPlatformRecordAnswered,
} from '../autobackup/autoBackup';
import { backupKey } from './backupKey';
import { readHeldBackupKeyId } from './backupSeal';
import type { RestoreOutcome } from './restoreNotice';
import { restoreFoundBackup } from './restorePrompt';

/**
 * Whether a sealed record from another library waits unanswered. The held key id is read from the
 * keychain first: a key not yet read is unknown, and unknown is not foreign.
 */
export async function holdsForeignRecord(): Promise<boolean> {
  const engine = getEngine();
  if (!engine) return false;
  await backupKey.sealForRun().catch(() => undefined);
  return holdsUnansweredForeignRecord(engine, readHeldBackupKeyId());
}

/** Restore that record, and count the question answered once it has been restored. */
export async function restoreForeignRecord(t: TFunction): Promise<RestoreOutcome | 'declined'> {
  const uri = platformRecordUri(true);
  if (!uri) return 'declined';
  const entry = { id: uri, timestamp: '', sizeBytes: 0, appVersion: '' };
  const outcome = await restoreFoundBackup({ source: 'device', backend: null, entry }, t, () => {});
  if (outcome !== 'declined') {
    answerForeignRecord();
    markPlatformRecordAnswered();
  }
  return outcome;
}

/** Let the next run write over the record. */
export function replaceForeignRecord(): void {
  answerForeignRecord();
}
