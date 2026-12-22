/**
 * The kinds of backup file the app restores, told by the extension a name
 * carries and by the first bytes of each kind.
 *
 * This is the one owner of that fact. The held import, an opened or shared
 * file, the picker's restore and the local folder all read a backup's kind
 * through here, so a kind added here is recognised everywhere at once.
 */

/** The extensions a backup file may carry. */
export type BackupExtension = '.zip' | '.sealed' | '.veloq' | '.veloqdb';

/** The first bytes of each kind, base64, and the extension each is read by. */
const SIGNATURES: readonly { extension: BackupExtension; magic: string }[] = [
  // PK\x03\x04, a zip archive's local file header: a record zip, plain.
  { extension: '.zip', magic: 'UEsDB' },
  // "VQSEAL", the start of the sealed container's ASCII magic VQSEALED.
  { extension: '.sealed', magic: 'VlFTRUFM' },
  // "SQLite format 3", the database file header.
  { extension: '.veloqdb', magic: 'U1FMaXRlIGZvcm1hdCAz' },
  // "{", the start of the JSON settings backup.
  { extension: '.veloq', magic: 'e' },
];

/** The leading bytes a head read takes: enough for the longest magic, the database header's fifteen. */
export const HEAD_BYTES = 16;

/** The extension a file name carries, or null for a name that is not a backup. */
export function backupExtension(name: string): BackupExtension | null {
  return SIGNATURES.find(({ extension }) => name.endsWith(extension))?.extension ?? null;
}

/** Whether a backup file is the sealed, encrypted container rather than a plain one. */
export function isSealedBackupName(name: string): boolean {
  return backupExtension(name) === '.sealed';
}

/** The kind a head of base64 bytes starts with, or null for a head of no known kind. */
export function extensionOfBytes(head: string): BackupExtension | null {
  return SIGNATURES.find(({ magic }) => head.startsWith(magic))?.extension ?? null;
}

/** Whether a head of base64 bytes starts with the magic of this kind. */
export function hasMagic(head: string, extension: BackupExtension): boolean {
  return extensionOfBytes(head) === extension;
}

/**
 * Whether a head of base64 bytes is consistent with the name it came under. A
 * `.sealed` name must carry the sealed magic, since the backup row shows that
 * name as encrypted. Any other name is read by its content, so an archive
 * renamed `.zip` still opens, and is not refused here.
 */
export function headFitsName(name: string, head: string): boolean {
  return !isSealedBackupName(name) || hasMagic(head, '.sealed');
}
