/**
 * Storage backend interface for auto-backup.
 *
 * Backends handle uploading/downloading record archives to/from
 * cloud or local storage. The orchestration layer (autoBackup.ts)
 * handles scheduling, throttling, and retention.
 */

import type { BackupScopes } from '../backupScopes';
import type { BackupTransferError } from './errors';

export interface BackupEntry {
  /** Unique identifier for this backup (backend-specific) */
  id: string;
  /** ISO 8601 timestamp of when the backup was created, empty when it was not recorded */
  timestamp: string;
  /** Backup file size in bytes */
  sizeBytes: number;
  /** App version that created this backup */
  appVersion: string;
  /** Name the writing device gave itself, absent from backups made before it was recorded */
  deviceName?: string;
  /** Id of the install that wrote it, which tells two phones of one name apart; absent from backups made before it was recorded */
  installId?: string;
  /** Legacy database schema version */
  schemaVersion?: number;
  /** Number of activities in a legacy database backup */
  activityCount?: number;
  /** Athlete ID from a legacy database backup */
  athleteId?: string | null;
  /** Whether the file is the sealed container rather than a plain zip, from its name */
  sealed?: boolean;
}

/**
 * A parsed metadata sidecar as a backup entry, or null when it lacks the
 * string id and timestamp a listing sorts and restores by. A sidecar is read
 * from storage the app does not control, so its shape is checked, not assumed.
 */
export function backupEntryFromSidecar(value: unknown): BackupEntry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const entry = value as Partial<BackupEntry>;
  if (typeof entry.id !== 'string' || typeof entry.timestamp !== 'string') return null;
  return entry as BackupEntry;
}

/** The suffix of the metadata file kept beside a record file. */
export const SIDECAR_SUFFIX = '.meta.json';

/** The name of the sidecar that sits beside the record file `name`. */
export function sidecarName(name: string): string {
  return `${name}${SIDECAR_SUFFIX}`;
}

/**
 * A listing built from a file name and size, with what its sidecar knows of the
 * writer added. The name stays the id, the timestamp and the sealed flag, since
 * the file is what the athlete restores; a missing or unreadable sidecar leaves
 * the entry as listed, with no device.
 */
export function withSidecar(listed: BackupEntry, sidecar: BackupEntry | null): BackupEntry {
  if (!sidecar) return listed;
  const entry = { ...listed };
  if (typeof sidecar.deviceName === 'string' && sidecar.deviceName)
    entry.deviceName = sidecar.deviceName;
  if (typeof sidecar.installId === 'string' && sidecar.installId)
    entry.installId = sidecar.installId;
  if (typeof sidecar.appVersion === 'string' && sidecar.appVersion)
    entry.appVersion = sidecar.appVersion;
  return entry;
}

/** An object kept beside the record, by name. */
export interface BackupObject {
  name: string;
  sizeBytes: number;
}

export interface BackupBackend {
  /** Unique backend identifier (e.g., 'local', 'webdav') */
  id: string;
  /** Display name for the UI. */
  name: string;

  /**
   * Whether `upload` needs the network at the moment it is called. Local
   * writes to a directory on the device. WebDAV needs a radio to transfer.
   */
  isRemote: boolean;

  /**
   * Whether the carrier may hold a backup with these scopes. Every carrier
   * takes any scopes but Veloq's iCloud container, which takes the metadata
   * record alone.
   */
  takes(scopes: BackupScopes): boolean;

  /**
   * Read, before a run asks `takes`, whatever the carrier's answer depends on
   * and cannot give at once, such as where a held folder sits.
   */
  settle?(): Promise<void>;

  /**
   * Moves a stored address to a safer form of the same server before the run
   * sends a credential to it. Returns the move made, so the run can carry what is
   * keyed on the old address, or null when nothing moved. `holdsBackups` says an earlier run
   * wrote a backup at the stored address, so the safer form is taken only when it lists backups
   * of its own.
   */
  upgradeAddress?(options?: {
    holdsBackups?: boolean;
  }): Promise<{ from: string; to: string } | null>;

  /**
   * The failure to show the athlete when `takes` is false for a reason they can
   * change, or null when the carrier is simply not the place for these scopes.
   */
  scopeRefusal?(scopes: BackupScopes): BackupTransferError | null;

  /** Check if this backend is available on the current device/platform. */
  isAvailable(): Promise<boolean>;

  /**
   * Whether the carrier holds a stored setup that is unavailable only because
   * its address may not carry the credential. A run records that as a failure
   * the athlete sees, rather than skipping the carrier as not set up.
   */
  addressProblem?(): boolean;

  /**
   * Whether the carrier's stored setup could not be read after `settle`, so it
   * may be set up and is not known to be absent. A run owes it the copy.
   */
  unread?(): boolean;

  /**
   * Whether the carrier holds a setup a debt to it could still be paid from, when that differs
   * from `isAvailable`, which can be false for the scopes chosen now while the setup stands.
   */
  isSetUp?(): Promise<boolean>;

  /** List all existing backups, newest first. */
  listBackups(): Promise<BackupEntry[]>;

  /**
   * Upload a backup file, resolving with the id `download` fetches it back by.
   */
  upload(localPath: string, metadata: Omit<BackupEntry, 'id'>): Promise<string>;

  /**
   * Delete the record zips the retention rule no longer keeps, once `writtenId`
   * is confirmed written. Only a carrier the athlete cannot browse implements it.
   * `keyIdOf` reads the key id of a sealed record, or null when it cannot be read.
   */
  prune?(writtenId: string, keyIdOf?: (backupId: string) => Promise<string | null>): Promise<void>;

  /**
   * Delete the record file `backupId` and anything kept only for it. Only the
   * removal of plain zips left by an older build uses it, so a carrier that
   * cannot delete leaves it out.
   */
  deleteBackup?(backupId: string): Promise<void>;

  /**
   * Delete the whole-database snapshots an older build left where this carrier
   * kept them out of sight of `listBackups`, those in `own` whose sidecar
   * names `athleteId`. A snapshot this install did not write or restore stays,
   * whoever it names. A failure is the next run's to retry.
   */
  removeOlderBuildCopies?(athleteId: string, own: readonly string[]): Promise<void>;

  /**
   * Download a backup file to a local path.
   */
  download(backupId: string, destPath: string): Promise<void>;

  /**
   * Store the file at `localPath` under exactly `name`, beside the record and
   * never as one: `listBackups` does not return it. An object of that name
   * already there is replaced, not duplicated.
   */
  putObject(name: string, localPath: string): Promise<void>;

  /**
   * Delete the object `name`. An object already gone is a success, so a
   * removal that was cut short is repeated safely.
   */
  deleteObject?(name: string): Promise<void>;

  /** The objects whose names start with `prefix`, in no particular order. */
  listObjects(prefix: string): Promise<BackupObject[]>;

  /** Copy the object `name` to a local path, replacing what is there. */
  fetchObject(name: string, destPath: string): Promise<void>;
}

/**
 * A place an automatic run writes the record to. One that may hold ride packs
 * and the wellness object has `putObject`; Veloq's iCloud container does not.
 */
export type BackupCarrier = Omit<BackupBackend, 'putObject'> & {
  putObject?: BackupBackend['putObject'];
};

/**
 * What a restore reads from a place: list, fetch and name. A place a run no
 * longer writes to is only this, so nothing can send it a copy or delete one.
 */
export type RestoreSource = Pick<
  BackupBackend,
  | 'id'
  | 'name'
  | 'isAvailable'
  | 'listBackups'
  | 'download'
  | 'listObjects'
  | 'fetchObject'
  | 'deleteBackup'
>;
