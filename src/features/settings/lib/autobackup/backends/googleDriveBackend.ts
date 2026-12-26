/**
 * Veloq's own app data folder in the athlete's Google Drive, on Android.
 *
 * The folder is hidden from the Drive interface and reachable only by Veloq,
 * under the `drive.appdata` scope alone. Each run adds one
 * `veloq-<timestamp>.zip`, named as the folder carrier names them. The folder
 * counts against the account's one shared storage and the athlete cannot open
 * it, so after a run is confirmed the zips outside the retention rule are
 * deleted. A backup's id is its file name, as on every other carrier, since a
 * restore routes on the name; the Drive file id is looked up from it.
 *
 * The athlete signs in once, from the backup screen or the login screen's
 * restore choices. After that every request takes a token from a silent
 * authorisation, and one that would need the consent screen fails the run
 * with the `signin` kind instead of showing it.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { NET_DEADLINE_MS, readWithDeadline } from '@/shared/net/fetchWithDeadline';
import {
  GOOGLE_SIGN_IN_CANCELLED,
  GOOGLE_SIGN_IN_NEEDED,
  authorizeGoogleDrive,
  clearGoogleDriveToken,
  googleAuthorizationCode,
  isGoogleDriveSupported,
} from '@/shared/native/googleDrive';
import { safeGetTime } from '@/shared/format/format';
import { fileUri } from '@/shared/native/plainPath';
import { debug } from '@/shared/debug/debug';
import {
  clearGoogleDriveAccount,
  getGoogleDriveAccount,
  holdGoogleDriveAccount,
  isGoogleDriveAccountUnread,
  loadGoogleDriveAccount,
} from '../googleDriveAccount';
import {
  BackupTransferError,
  classifyStatus,
  missingObjectFailure,
  transportFailure,
} from './errors';
import { backupFileName, backupMimeType, backupNameTimestamp } from './backupName';
import { prunable, type KeyIdOf } from './retention';
import type { BackupBackend, BackupEntry, BackupObject } from './types';

export { getGoogleDriveAccount, isGoogleDriveSupported, loadGoogleDriveAccount };

const log = debug.create('GoogleDriveBackend');

const DRIVE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const APP_DATA = 'appDataFolder';

/** The Drive file id behind each name this process wrote or listed. */
const fileIds = new Map<string, string>();

/** Reasons Drive gives with a 403 for a full Drive rather than a refused grant. */
const QUOTA_REASONS = new Set(['storageQuotaExceeded', 'quotaExceeded']);
/** Reasons Drive gives with a 403 for a rate limit, which passes on its own. */
const RATE_REASONS = new Set(['userRateLimitExceeded', 'rateLimitExceeded']);

/** The first reason Drive's error body names, or null. */
function errorReason(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as {
      error?: { errors?: { reason?: unknown }[]; status?: unknown };
    };
    const reason = parsed.error?.errors?.[0]?.reason;
    return typeof reason === 'string' ? reason : null;
  } catch {
    return null;
  }
}

/**
 * A refusal from Drive as a kind the athlete can act on. 401 is a token Drive
 * no longer takes, so a sign-in. A 403 is a full Drive, a rate limit, or a
 * grant that does not cover the request, which a sign-in also mends.
 */
function driveFailure(operation: string, status: number, body = ''): BackupTransferError {
  let kind = classifyStatus(status);
  if (status === 401) kind = 'signin';
  if (status === 403) {
    const reason = errorReason(body);
    if (reason && QUOTA_REASONS.has(reason)) kind = 'quota';
    else if (reason && RATE_REASONS.has(reason)) kind = 'server';
    else kind = 'signin';
  }
  return new BackupTransferError(operation, kind, `${operation} failed (${status})`, status);
}

/**
 * The held account's address, or null when the held value is the fallback
 * label and not an address. A silent request names it, so a phone with two
 * granted accounts never writes to the other.
 */
function heldAddress(): string | null {
  const held = getGoogleDriveAccount();
  return held !== null && held.includes('@') ? held : null;
}

/** A token for a request in a run, which never shows the consent screen. */
async function accessToken(operation: string): Promise<string> {
  try {
    return await authorizeGoogleDrive(false, heldAddress());
  } catch (error) {
    if (googleAuthorizationCode(error) === GOOGLE_SIGN_IN_NEEDED) {
      throw new BackupTransferError(
        operation,
        'signin',
        `${operation} failed: Google needs the athlete to sign in again`
      );
    }
    throw transportFailure(operation, error);
  }
}

/**
 * A refused token is dropped from Play services' cache, so the next request
 * asks for a fresh one rather than being handed the same one again.
 */
function forgetRefusedToken(token: string, failure: BackupTransferError): void {
  if (failure.kind !== 'signin') return;
  clearGoogleDriveToken(token).catch(() => {});
}

/** A request to Drive with its body read, a dropped connection reported as passing. */
async function request(
  operation: string,
  url: string,
  init: RequestInit,
  ms: number = NET_DEADLINE_MS.transfer
): Promise<{ status: number; ok: boolean; body: string }> {
  try {
    return await readWithDeadline(url, init, ms, async (res) => ({
      status: res.status,
      ok: res.ok,
      body: await res.text(),
    }));
  } catch (error) {
    throw transportFailure(operation, error);
  }
}

/** One authorised call that has to succeed, its JSON body parsed. */
async function driveCall<T>(
  operation: string,
  url: string,
  init: RequestInit = {},
  token?: string
): Promise<T> {
  const bearer = token ?? (await accessToken(operation));
  const res = await request(operation, url, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${bearer}` },
  });
  if (!res.ok) {
    const failure = driveFailure(operation, res.status, res.body);
    forgetRefusedToken(bearer, failure);
    throw failure;
  }
  if (!res.body) return {} as T;
  try {
    return JSON.parse(res.body) as T;
  } catch {
    // A body that is not JSON came from something between the device and Drive.
    throw new BackupTransferError(operation, 'server', `${operation} failed: unreadable reply`);
  }
}

interface DriveFile {
  id: string;
  name: string;
  createdTime?: string;
  size?: string;
  /** Key-value labels the app put on the file when it created it. */
  appProperties?: Record<string, string>;
}

/** Every file in the app data folder, newest first, optionally only those of one name. */
async function listAppData(operation: string, name?: string): Promise<DriveFile[]> {
  const token = await accessToken(operation);
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      spaces: APP_DATA,
      fields: 'nextPageToken,files(id,name,createdTime,size,appProperties)',
      orderBy: 'createdTime desc',
      pageSize: '100',
    });
    if (name) params.set('q', `name = '${name.replace(/['\\]/g, '\\$&')}'`);
    if (pageToken) params.set('pageToken', pageToken);
    const page = await driveCall<{ files?: DriveFile[]; nextPageToken?: string }>(
      operation,
      `${DRIVE}/files?${params.toString()}`,
      {},
      token
    );
    for (const file of page.files ?? []) {
      fileIds.set(file.name, file.id);
      files.push(file);
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

/** The Drive file id of a backup by its name. */
async function fileIdOf(operation: string, name: string): Promise<string> {
  const known = fileIds.get(name);
  if (known) return known;
  const [file] = await listAppData(operation, name);
  if (!file) throw missingObjectFailure(operation, name);
  return file.id;
}

/**
 * Show Google's account picker and consent screen for the app data folder and
 * hold the account chosen. Returns its email address, or null when the athlete
 * dismissed the picker, in which case the account held before stays as it was.
 */
export async function signInToGoogleDrive(): Promise<string | null> {
  if (!isGoogleDriveSupported()) throw new Error('Google Drive is not available on this device');
  let token: string;
  try {
    token = await authorizeGoogleDrive(true, null);
  } catch (error) {
    if (googleAuthorizationCode(error) === GOOGLE_SIGN_IN_CANCELLED) return null;
    throw error;
  }
  // The address is only the row's label, so a lookup that fails still signs in.
  let email = 'Google Drive';
  try {
    const about = await driveCall<{ user?: { emailAddress?: string } }>(
      'Sign in to Google Drive',
      `${DRIVE}/about?fields=user(emailAddress)`,
      {},
      token
    );
    email = about.user?.emailAddress || email;
  } catch (error) {
    log.warn(
      'Could not read the Google account address:',
      error instanceof Error ? error.message : error
    );
  }
  await holdGoogleDriveAccount(email);
  return email;
}

/**
 * Forget the account. The grant stays with Google until the athlete removes
 * Veloq in their Google account, and the backups in the folder stay with it.
 * The account is forgotten at once; the token Play services cached for it is
 * dropped afterwards, and a failure there is logged and never thrown.
 */
export function forgetGoogleDrive(): Promise<void> {
  const address = heldAddress();
  const held = getGoogleDriveAccount() !== null;
  const cleared = clearGoogleDriveAccount().catch(() => {});
  if (!held || !isGoogleDriveSupported()) return cleared;
  const dropped = (async () => {
    const token = await authorizeGoogleDrive(false, address);
    await clearGoogleDriveToken(token);
  })().catch((error) => {
    log.warn(
      'Could not drop the cached Google Drive token:',
      error instanceof Error ? error.message : error
    );
  });
  fileIds.clear();
  return Promise.all([cleared, dropped]).then(() => undefined);
}

/**
 * Create a file in the app data folder, then send its content from disk. A
 * content upload that fails takes the empty file it created with it.
 * `appProperties` labels the file with the phone that wrote it.
 */
async function createWithContent(
  operation: string,
  name: string,
  localPath: string,
  mimeType: string,
  appProperties?: Record<string, string>
): Promise<void> {
  const token = await accessToken(operation);
  const created = await driveCall<{ id: string }>(
    operation,
    `${DRIVE}/files?fields=id`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        parents: [APP_DATA],
        mimeType,
        ...(appProperties && Object.keys(appProperties).length ? { appProperties } : {}),
      }),
    },
    token
  );
  const failure = await sendContent(operation, token, created.id, localPath, mimeType);
  if (failure) {
    await request('Delete partial backup', `${DRIVE}/files/${encodeURIComponent(created.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
    throw failure;
  }
  fileIds.set(name, created.id);
}

/** Send a file's bytes to an existing Drive file, answering the failure or null. */
async function sendContent(
  operation: string,
  token: string,
  id: string,
  localPath: string,
  mimeType: string
): Promise<BackupTransferError | null> {
  try {
    const result = await FileSystem.uploadAsync(
      `${DRIVE_UPLOAD}/files/${encodeURIComponent(id)}?uploadType=media`,
      localPath,
      {
        httpMethod: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeType },
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      }
    );
    if (result.status < 200 || result.status >= 300) {
      const failure = driveFailure(operation, result.status, result.body);
      forgetRefusedToken(token, failure);
      return failure;
    }
    return null;
  } catch (error) {
    return transportFailure(operation, error);
  }
}

/** Download the file named `name` from the app data folder to `destPath`. */
async function fetchContent(operation: string, name: string, destPath: string): Promise<void> {
  const token = await accessToken(operation);
  const id = await fileIdOf(operation, name);
  let result;
  try {
    result = await FileSystem.downloadAsync(
      `${DRIVE}/files/${encodeURIComponent(id)}?alt=media`,
      fileUri(destPath),
      { headers: { Authorization: `Bearer ${token}` } }
    );
  } catch (error) {
    throw transportFailure(operation, error);
  }
  if (result.status !== 200) {
    if (result.status === 404) fileIds.delete(name);
    const failure = driveFailure(operation, result.status);
    forgetRefusedToken(token, failure);
    throw failure;
  }
}

const OBJECT_MIME_TYPE = 'application/octet-stream';

export const googleDriveBackend: BackupBackend = {
  id: 'googleDrive',
  name: 'Google Drive',
  isRemote: true,
  takes: () => true,

  unread(): boolean {
    return isGoogleDriveAccountUnread();
  },

  async isAvailable(): Promise<boolean> {
    if (!isGoogleDriveSupported()) return false;
    return (await loadGoogleDriveAccount()) !== null;
  },

  async listBackups(): Promise<BackupEntry[]> {
    const files = await listAppData('List backups');
    const entries: BackupEntry[] = [];
    for (const file of files) {
      const timestamp = backupNameTimestamp(file.name);
      if (timestamp) {
        entries.push({
          id: file.name,
          timestamp,
          sizeBytes: Number(file.size) || 0,
          appVersion: '',
          ...(file.appProperties?.deviceName ? { deviceName: file.appProperties.deviceName } : {}),
          ...(file.appProperties?.installId ? { installId: file.appProperties.installId } : {}),
          sealed: file.name.endsWith('.sealed'),
        });
      }
    }
    entries.sort((a, b) => safeGetTime(new Date(b.timestamp)) - safeGetTime(new Date(a.timestamp)));
    return entries;
  },

  /**
   * Create the file's metadata in the app data folder, then send its content
   * from disk, so the zip streams from the file rather than through memory. A
   * content upload that fails takes this run's empty file with it.
   */
  async upload(localPath: string, metadata: Omit<BackupEntry, 'id'>): Promise<string> {
    const operation = 'Upload backup';
    const name = backupFileName(metadata.timestamp, metadata.sealed);
    await createWithContent(
      operation,
      name,
      localPath,
      backupMimeType(metadata.sealed),
      {
        ...(metadata.deviceName ? { deviceName: metadata.deviceName } : {}),
        ...(metadata.installId ? { installId: metadata.installId } : {}),
      }
    );
    return name;
  },

  /**
   * Delete the zips the retention rule drops. The listing is read after the
   * write, so a zip that did not land deletes nothing.
   */
  async prune(writtenId: string, keyIdOf?: KeyIdOf, protectedId?: string): Promise<void> {
    const operation = 'Delete old backups';
    const doomed = await prunable(
      await googleDriveBackend.listBackups(),
      writtenId,
      keyIdOf,
      protectedId
    );
    if (doomed.length === 0) return;
    const token = await accessToken(operation);
    for (const name of doomed) {
      const id = fileIds.get(name);
      if (!id) continue;
      const res = await request(operation, `${DRIVE}/files/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok && res.status !== 404) throw driveFailure(operation, res.status, res.body);
      fileIds.delete(name);
    }
  },

  async deleteBackup(backupId: string): Promise<void> {
    const operation = 'Delete backup';
    const token = await accessToken(operation);
    // A record this process never listed, such as one a killed upload left behind, is found by
    // name. A name Drive does not hold is already gone.
    const id =
      fileIds.get(backupId) ??
      (await listAppData(operation, backupId)).find((file) => file.name === backupId)?.id;
    if (!id) return;
    const res = await request(operation, `${DRIVE}/files/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok && res.status !== 404) throw driveFailure(operation, res.status, res.body);
    fileIds.delete(backupId);
  },

  async download(backupId: string, destPath: string): Promise<void> {
    await fetchContent('Download backup', backupId, destPath);
  },

  /**
   * An object of the same name is found by name, not from memory, and its
   * content replaced in place, so the current month's pack is rewritten rather
   * than duplicated and a failed rewrite leaves the earlier content.
   */
  async putObject(name: string, localPath: string): Promise<void> {
    const operation = 'Upload backup object';
    const [existing] = await listAppData(operation, name);
    if (!existing) {
      await createWithContent(operation, name, localPath, OBJECT_MIME_TYPE);
      return;
    }
    const token = await accessToken(operation);
    const failure = await sendContent(operation, token, existing.id, localPath, OBJECT_MIME_TYPE);
    if (failure) throw failure;
  },

  async deleteObject(name: string): Promise<void> {
    const operation = 'Delete backup object';
    const token = await accessToken(operation);
    for (const file of await listAppData(operation, name)) {
      if (file.name !== name) continue;
      const res = await request(operation, `${DRIVE}/files/${encodeURIComponent(file.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok && res.status !== 404) throw driveFailure(operation, res.status, res.body);
    }
    fileIds.delete(name);
  },

  /**
   * The app data folder is listed whole and filtered here: a search by name
   * matches whole words, which a prefix ending in a hyphen is not.
   */
  async listObjects(prefix: string): Promise<BackupObject[]> {
    const files = await listAppData('List backup objects');
    return files
      .filter((file) => file.name.startsWith(prefix))
      .map((file) => ({ name: file.name, sizeBytes: Number(file.size) || 0 }));
  },

  async fetchObject(name: string, destPath: string): Promise<void> {
    await fetchContent('Download backup object', name, destPath);
  },
};
