import { openSheet } from '@/shared/app/sheetRequest';

export interface RecoveryKeySheetInput {
  /**
   * Called with each key typed. False keeps the sheet open and says the key
   * does not open the backup. True closes it.
   */
  attempt: (typed: string) => Promise<boolean>;
}

/** Ask for the recovery key in its sheet. False when the athlete cancels. */
export async function askRecoveryKey(attempt: RecoveryKeySheetInput['attempt']): Promise<boolean> {
  const result = await openSheet<RecoveryKeySheetInput, void>('sheets/recovery-key', { attempt });
  return result.kind === 'selected';
}
