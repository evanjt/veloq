/**
 * WebDAV/Nextcloud backup backend.
 *
 * Pure fetch() with WebDAV HTTP methods - no external library needed.
 * User provides server URL + credentials, stored in SecureStore.
 * Backups stored in a /Veloq/ directory on the server.
 */

import * as FileSystem from 'expo-file-system/legacy';
import { backupFileName, backupNameTimestamp } from './backupName';
import {
  backupEntryFromSidecar,
  type BackupBackend,
  type BackupEntry,
  type BackupObject,
} from './types';
import {
  ensureWebdavConfigRead,
  getWebdavConfig,
  isPlainHttp,
  isWebdavConfigUnread,
  moveWebdavUrl,
  webdavCandidates,
  webdavConfigProblem,
  type WebdavConfig,
  type WebdavUrlProblem,
} from '../webdavConfig';
import { addressFailure, transferFailure, transportFailure } from './errors';
import {
  NET_DEADLINE_MS,
  fetchWithDeadline,
  isFetchTimeout,
  readWithDeadline,
} from '@/shared/net/fetchWithDeadline';
import { basicAuthHeader } from '@/shared/net/basicAuth';
import { fileUri } from '@/shared/native/plainPath';
import { debug } from '@/shared/debug/debug';

const log = debug.create('WebdavBackend');

const REMOTE_DIR = 'Veloq';

/** Sidecar reads a listing keeps in flight at once: one copy a day makes a year of them. */
const SIDECAR_CONCURRENCY = 6;

/** `fn` over `items` with at most `limit` running at once, results in the order of `items`. */
async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** The stored config, or the reason nothing may be sent to it. */
function requireConfig(operation: string): WebdavConfig {
  const problem = webdavConfigProblem();
  if (problem) throw addressFailure(operation, problem);
  return getWebdavConfig() as WebdavConfig;
}

/**
 * A request whose body is read here. A dropped connection is reported as
 * transient rather than as a server verdict, and the ceiling covers the body as
 * well as the headers.
 *
 * The transfer ceiling, not the interactive one: a PROPFIND over a directory or a
 * metadata sidecar on a NAS that has just woken up is slower than a sign-in, and
 * the file transfers themselves go through `uploadAsync` and `downloadAsync`,
 * which take no signal and are not bounded here.
 */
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

function authHeaders(username: string, password: string): Record<string, string> {
  return { Authorization: basicAuthHeader(username, password) };
}

function joinUrl(base: string, ...parts: string[]): string {
  const trimmed = base.replace(/\/+$/, '');
  const joined = parts.map((p) => p.replace(/^\/+|\/+$/g, '')).join('/');
  return `${trimmed}/${joined}`;
}

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>`;

/**
 * Normalise a WebDAV URL: ensure trailing slash, handle common Nextcloud paths.
 * Exported for testing.
 */
export function normaliseWebdavUrl(url: string): string {
  let normalised = url.trim();
  // Strip trailing whitespace/slashes first for consistent handling
  normalised = normalised.replace(/\/+$/, '');

  // Common Nextcloud pattern: user gives base URL without /remote.php/dav/files/USER/
  // If URL ends with /remote.php/dav or similar incomplete path, leave it as-is
  // (the user likely knows their path).
  // But if they just give https://cloud.example.com, don't guess - they need to provide the path.

  // Ensure trailing slash (WebDAV collections should end with /)
  normalised += '/';

  return normalised;
}

async function ensureRemoteDir(baseUrl: string, headers: Record<string, string>): Promise<void> {
  const dirUrl = joinUrl(baseUrl, REMOTE_DIR);
  // MKCOL creates the directory - 201 = created, 405 = already exists, both are fine
  const res = await request('Create remote directory', dirUrl, { method: 'MKCOL', headers });
  if (res.status !== 201 && res.status !== 405 && res.status !== 301) {
    // 301 is sometimes returned for existing collections
    if (res.status === 401 || res.status === 403) {
      throw transferFailure('Create remote directory', res.status);
    }
    // Check if it already exists with PROPFIND
    const check = await request('Create remote directory', dirUrl, {
      method: 'PROPFIND',
      headers: { ...headers, Depth: '0', 'Content-Type': 'application/xml' },
      body: PROPFIND_BODY,
    });
    if (!check.ok && check.status !== 207) {
      throw transferFailure('Create remote directory', res.status);
    }
  }
}

/**
 * What a connection test found, as a kind the screen words in the athlete's
 * language. `ok` names the address that answered, which is the https form when
 * https answered and the typed address otherwise.
 */
export type WebdavTestOutcome =
  | { kind: 'ok'; url: string; viaHttps: boolean }
  | { kind: 'urlProblem'; problem: WebdavUrlProblem }
  | { kind: 'unauthorised' }
  | { kind: 'methodNotAllowed' }
  | { kind: 'status'; code: number }
  | { kind: 'certificate' }
  | { kind: 'transport' };

/**
 * The platform's wording of a TLS handshake it refused over the server's
 * certificate: an issuer the phone does not trust, a name that does not match,
 * or a certificate out of date. Android names the Java exception, and iOS gives
 * the system's description, which reads this way in English only, so on iOS in
 * another language a certificate failure stays a connection failure.
 */
const CERTIFICATE_FAILURE =
  /certificate|CertPathValidator|SSLPeerUnverified|trust anchor for certification path/i;

/** Whether a rejected request failed on the server's certificate rather than on reaching it. */
function isCertificateFailure(error: unknown): boolean {
  return error instanceof Error && CERTIFICATE_FAILURE.test(error.message);
}

/** A request that never reached the server, as the kind the test reports. */
function unreachedOutcome(error: unknown): WebdavTestOutcome {
  return { kind: isCertificateFailure(error) ? 'certificate' : 'transport' };
}

/** A PROPFIND on the directory at `url`, with the headers given, at the interactive ceiling. */
async function propfindAt(url: string, headers: Record<string, string>): Promise<Response> {
  return fetchWithDeadline(
    normaliseWebdavUrl(url),
    {
      method: 'PROPFIND',
      headers: { ...headers, Depth: '0', 'Content-Type': 'application/xml' },
      body: PROPFIND_BODY,
    },
    NET_DEADLINE_MS.interactive
  );
}

/**
 * Whether an https address answers as WebDAV to a PROPFIND that carries no
 * credential, as null when it does, else the outcome to report. A WebDAV server
 * asks for one with 401, or accepts the request with 207. Any other answer, or
 * none, means the password is not sent to it.
 */
async function probeWebdav(url: string): Promise<WebdavTestOutcome | null> {
  try {
    const res = await propfindAt(url, {});
    return res.status === 401 || res.status === 207 ? null : { kind: 'transport' };
  } catch (error) {
    return unreachedOutcome(error);
  }
}

/** One candidate address tried with the credentials given. */
async function testAddress(url: string, config: WebdavConfig): Promise<WebdavTestOutcome> {
  try {
    const res = await propfindAt(url, authHeaders(config.username, config.password));
    if (res.status === 207 || res.ok) {
      return { kind: 'ok', url, viaHttps: /^https:/i.test(url) };
    }
    if (res.status === 401) return { kind: 'unauthorised' };
    if (res.status === 405) return { kind: 'methodNotAllowed' };
    return { kind: 'status', code: res.status };
  } catch (e) {
    log.warn('connection test failed', e instanceof Error ? e.message : e);
    return unreachedOutcome(e);
  }
}

/**
 * Asks the server whether these credentials are accepted, trying each address of
 * `webdavCandidates` in turn: an http address is first tried over https, and the
 * credential goes to that https form only once it has answered as WebDAV. The
 * config given is tried as it is and nothing is stored; without one, the stored
 * config is tried.
 */
export async function testWebdavConnection(candidate?: WebdavConfig): Promise<WebdavTestOutcome> {
  const config = candidate ?? getWebdavConfig();
  if (!config) return { kind: 'urlProblem', problem: 'empty' };

  // A bare address is checked as its first candidate, the https form.
  const candidates = webdavCandidates(config.url);
  const problem = webdavConfigProblem({ ...config, url: candidates[0] ?? config.url });
  if (problem) return { kind: 'urlProblem', problem };

  let answer: WebdavTestOutcome = { kind: 'transport' };
  for (const [index, url] of candidates.entries()) {
    const gated = candidates.length > 1 && index === 0 && /^https:/i.test(url);
    let outcome: WebdavTestOutcome;
    if (gated) {
      const refused = await probeWebdav(url);
      // A server that answered the probe as WebDAV has answered for this address: whatever it
      // says to the credential is the outcome, and the password is never sent to the http form.
      outcome = refused ?? (await testAddress(url, config));
      if (!refused) return outcome;
    } else {
      outcome = await testAddress(url, config);
    }
    if (outcome.kind === 'ok') return outcome;
    // A server that answered, or a certificate it showed, beats a connection that failed,
    // so the screen names what was found.
    if (outcome.kind !== 'transport' || answer.kind === 'transport') answer = outcome;
  }
  return answer;
}

/**
 * A stored http server whose https form answers, switched to that form before
 * the password is next sent. The https address is taken only after it answers an
 * unauthenticated PROPFIND as WebDAV and then accepts the stored credential with a
 * 207; nothing is sent over http, and a failed probe leaves the stored address as
 * it was. Returns the move made, or null.
 */
export async function upgradeStoredHttpAddress(
  options: { holdsBackups?: boolean } = {}
): Promise<{ from: string; to: string } | null> {
  const config = getWebdavConfig();
  if (!config || webdavConfigProblem(config) || !isPlainHttp(config.url)) return null;
  const secure = webdavCandidates(config.url)[0];
  if (!secure || !/^https:/i.test(secure)) return null;
  if (await probeWebdav(secure)) return null;
  try {
    const res = await propfindAt(secure, authHeaders(config.username, config.password));
    if (res.status !== 207) return null;
  } catch {
    return null;
  }
  // The two addresses can be different shares. Backups were written at the stored address, so
  // the https form is taken only when its own Veloq folder lists backups, which is read over
  // https and never sends the password in the clear.
  if (options.holdsBackups && !(await listsBackups(secure, config))) return null;
  // A run that began on a config another save has since replaced moves nothing.
  if (getWebdavConfig()?.url !== config.url) return null;
  await moveWebdavUrl(secure);
  return { from: config.url, to: secure };
}

/** Whether the Veloq folder at `base` lists at least one backup by name. */
async function listsBackups(base: string, config: WebdavConfig): Promise<boolean> {
  try {
    const res = await request('List backups', joinUrl(base, REMOTE_DIR), {
      method: 'PROPFIND',
      headers: {
        ...authHeaders(config.username, config.password),
        Depth: '1',
        'Content-Type': 'application/xml',
      },
      body: PROPFIND_BODY,
    });
    if (res.status !== 207 && !res.ok) return false;
    return extractHrefs(res.body).some((href) => {
      const name = href.replace(/\/+$/, '').split('/').pop() ?? '';
      return backupNameTimestamp(decodeURIComponent(name)) !== null;
    });
  } catch {
    return false;
  }
}

async function downloadNamed(operation: string, name: string, destPath: string): Promise<void> {
  const config = requireConfig(operation);
  const headers = authHeaders(config.username, config.password);
  const fileUrl = joinUrl(config.url, REMOTE_DIR, name);

  let result;
  try {
    result = await FileSystem.downloadAsync(fileUrl, fileUri(destPath), { headers });
  } catch (error) {
    throw transportFailure(operation, error);
  }
  if (result.status !== 200) {
    throw transferFailure(operation, result.status);
  }
}

export const webdavBackend: BackupBackend = {
  id: 'webdav',
  name: 'WebDAV',
  isRemote: true,
  takes: () => true,

  async settle(): Promise<void> {
    await ensureWebdavConfigRead();
  },

  upgradeAddress: upgradeStoredHttpAddress,

  unread(): boolean {
    return isWebdavConfigUnread();
  },

  async isAvailable(): Promise<boolean> {
    return webdavConfigProblem() === null;
  },

  addressProblem(): boolean {
    return getWebdavConfig() !== null && webdavConfigProblem() !== null;
  },

  async listBackups(): Promise<BackupEntry[]> {
    const config = requireConfig('List backups');

    const headers = authHeaders(config.username, config.password);
    const dirUrl = joinUrl(config.url, REMOTE_DIR);

    const res = await request('List backups', dirUrl, {
      method: 'PROPFIND',
      headers: { ...headers, Depth: '1', 'Content-Type': 'application/xml' },
      body: `<?xml version="1.0" encoding="UTF-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:displayname/>
    <d:getcontentlength/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>`,
    });

    // 404 means the directory has not been created yet, which is an empty list
    // rather than a fault. Everything else the server rejects is reported, so
    // a wrong password cannot read as "no backups".
    if (res.status === 404) return [];
    if (!res.ok && res.status !== 207) throw transferFailure('List backups', res.status);

    const xml = res.body;
    const entries: BackupEntry[] = [];

    const hrefs = extractHrefs(xml);
    // A sidecar whose backup file is not in the same reply describes a backup
    // that is gone, left behind when files were removed by hand.
    const present = new Set(hrefs.map(hrefName));
    const sidecarSuffix = '.meta.json';
    const sidecarHrefs = hrefs.filter((href) => {
      if (!href.endsWith(sidecarSuffix)) return false;
      return present.has(hrefName(href).slice(0, -sidecarSuffix.length));
    });
    const sidecars = await mapBounded(
      sidecarHrefs,
      SIDECAR_CONCURRENCY,
      async (metaHref) => {
        try {
          const metaUrl = resolveHref(config.url, metaHref);
          if (!metaUrl) return null;
          return await readWithDeadline(
            metaUrl,
            { headers },
            NET_DEADLINE_MS.transfer,
            async (metaRes) => (metaRes.ok ? backupEntryFromSidecar(await metaRes.json()) : null)
          );
        } catch (error) {
          // A sidecar that stalls is a listing that cannot be read, not a corrupt one.
          if (isFetchTimeout(error)) throw transportFailure('List backups', error);
          // Skip corrupt metadata
          return null;
        }
      }
    );
    for (const meta of sidecars) if (meta) entries.push(meta);

    // A zip with no sidecar a listing could read, one the athlete put in the
    // folder among them, lists by the instant its name carries.
    const listed = new Set(entries.map((entry) => entry.id));
    for (const href of hrefs) {
      if (!resolveHref(config.url, href)) continue;
      const name = hrefName(href);
      const timestamp = backupNameTimestamp(name);
      if (!timestamp || listed.has(name)) continue;
      listed.add(name);
      entries.push({
        id: name,
        timestamp,
        sizeBytes: 0,
        appVersion: '',
        sealed: name.endsWith('.sealed'),
      });
    }

    entries.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return entries;
  },

  async upload(localPath: string, metadata: Omit<BackupEntry, 'id'>): Promise<string> {
    const config = requireConfig('Upload backup');

    const headers = authHeaders(config.username, config.password);
    await ensureRemoteDir(config.url, headers);

    const filename = backupFileName(metadata.timestamp, metadata.sealed);
    const fileUrl = joinUrl(config.url, REMOTE_DIR, filename);

    // uploadAsync resolves with the status instead of rejecting, so an
    // unchecked call reports a rejected write as a completed backup.
    let uploadResult;
    try {
      uploadResult = await FileSystem.uploadAsync(fileUrl, localPath, {
        httpMethod: 'PUT',
        headers,
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      });
    } catch (error) {
      throw transportFailure('Upload backup', error);
    }
    if (uploadResult.status < 200 || uploadResult.status >= 300) {
      throw transferFailure('Upload backup', uploadResult.status);
    }

    // Upload metadata sidecar. Without it the backup is invisible to
    // listBackups, so a rejected sidecar is a failed backup too.
    const entry: BackupEntry = { ...metadata, id: filename };
    const metaUrl = `${fileUrl}.meta.json`;
    const metaRes = await request('Upload backup metadata', metaUrl, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(entry, null, 2),
    });
    if (!metaRes.ok) {
      throw transferFailure('Upload backup metadata', metaRes.status);
    }
    return filename;
  },

  async deleteBackup(backupId: string): Promise<void> {
    const operation = 'Delete backup';
    const config = requireConfig(operation);
    const headers = authHeaders(config.username, config.password);
    const fileUrl = joinUrl(config.url, REMOTE_DIR, backupId);
    // The sidecar goes first: a zip with no sidecar still lists by its name, so
    // a failed second delete leaves the zip to be removed on the next run.
    for (const url of [`${fileUrl}.meta.json`, fileUrl]) {
      const res = await request(operation, url, { method: 'DELETE', headers });
      if (!res.ok && res.status !== 404) throw transferFailure(operation, res.status);
    }
  },

  async download(backupId: string, destPath: string): Promise<void> {
    await downloadNamed('Download backup', backupId, destPath);
  },

  /** One PUT, which replaces an object of the same name. The manifest is the listing, so no sidecar. */
  async putObject(name: string, localPath: string): Promise<void> {
    const operation = 'Upload backup object';
    const config = requireConfig(operation);
    const headers = authHeaders(config.username, config.password);
    await ensureRemoteDir(config.url, headers);

    let result;
    try {
      result = await FileSystem.uploadAsync(joinUrl(config.url, REMOTE_DIR, name), localPath, {
        httpMethod: 'PUT',
        headers,
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      });
    } catch (error) {
      throw transportFailure(operation, error);
    }
    if (result.status < 200 || result.status >= 300) {
      throw transferFailure(operation, result.status);
    }
  },

  async deleteObject(name: string): Promise<void> {
    const operation = 'Delete backup object';
    const config = requireConfig(operation);
    const headers = authHeaders(config.username, config.password);
    const res = await request(operation, joinUrl(config.url, REMOTE_DIR, name), {
      method: 'DELETE',
      headers,
    });
    if (!res.ok && res.status !== 404) throw transferFailure(operation, res.status);
  },

  async listObjects(prefix: string): Promise<BackupObject[]> {
    const operation = 'List backup objects';
    const config = requireConfig(operation);
    const headers = authHeaders(config.username, config.password);
    const res = await request(operation, joinUrl(config.url, REMOTE_DIR), {
      method: 'PROPFIND',
      headers: { ...headers, Depth: '1', 'Content-Type': 'application/xml' },
      body: PROPFIND_SIZE_BODY,
    });
    // 404 is a directory not created yet, which is an empty list.
    if (res.status === 404) return [];
    if (!res.ok && res.status !== 207) throw transferFailure(operation, res.status);

    const objects: BackupObject[] = [];
    for (const { href, sizeBytes } of extractResponses(res.body)) {
      if (!resolveHref(config.url, href)) continue;
      const name = href.replace(/\/+$/, '').split('/').pop() ?? '';
      if (name.startsWith(prefix)) objects.push({ name, sizeBytes });
    }
    return objects;
  },

  async fetchObject(name: string, destPath: string): Promise<void> {
    await downloadNamed('Download backup object', name, destPath);
  },
};

const PROPFIND_SIZE_BODY = `<?xml version="1.0" encoding="UTF-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/></d:prop></d:propfind>`;

/** Each response of a PROPFIND reply: its decoded href and its content length, 0 when absent. */
function extractResponses(xml: string): { href: string; sizeBytes: number }[] {
  const responses: { href: string; sizeBytes: number }[] = [];
  const block = /<(?:[\w.-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?response>/gi;
  let match;
  while ((match = block.exec(xml)) !== null) {
    const inner = match[1] ?? '';
    const [href] = extractHrefs(inner);
    if (href === undefined) continue;
    const length = /<(?:[\w.-]+:)?getcontentlength\b[^>]*>\s*(\d+)\s*</i.exec(inner);
    responses.push({ href, sizeBytes: length ? Number(length[1]) : 0 });
  }
  return responses;
}

/**
 * Extract href values from a PROPFIND XML response. The server picks the
 * prefix it binds DAV: to, so any prefix matches. An href that does not
 * decode is skipped rather than failing the whole listing.
 */
function extractHrefs(xml: string): string[] {
  const hrefs: string[] = [];
  const regex = /<(?:[\w.-]+:)?href\b[^>]*>([^<]+)<\/(?:[\w.-]+:)?href>/gi;
  let match;
  while ((match = regex.exec(xml)) !== null) {
    try {
      hrefs.push(decodeURIComponent(match[1] ?? ''));
    } catch {
      // Malformed percent-encoding names no file this app wrote.
    }
  }
  return hrefs;
}

/** The file name an href ends in, without a trailing slash. */
function hrefName(href: string): string {
  return href.replace(/\/+$/, '').split('/').pop() ?? '';
}

/**
 * Resolve an href against the server base URL, or null when it names another
 * origin. The credential goes only to the address the athlete configured.
 */
function resolveHref(baseUrl: string, href: string): string | null {
  let base: URL;
  let resolved: URL;
  try {
    base = new URL(baseUrl);
    resolved = new URL(href, base);
  } catch {
    return null;
  }
  return resolved.origin === base.origin ? resolved.href : null;
}
