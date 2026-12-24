/** The event the recovery-key reminder carries, which a tap opens the backup screen for. */
export const BACKUP_KEY_REMINDER_EVENT = 'BACKUP_KEY_REMINDER';

/** Whether a notification's data is the recovery-key reminder's. */
export function isBackupKeyReminderData(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as Record<string, unknown>).event_type === BACKUP_KEY_REMINDER_EVENT
  );
}
