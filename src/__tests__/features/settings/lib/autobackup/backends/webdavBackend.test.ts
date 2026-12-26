import * as FileSystem from 'expo-file-system/legacy';
import {
  testWebdavConnection,
  upgradeStoredHttpAddress,
  webdavBackend,
} from '@/features/settings/lib/autobackup/backends/webdavBackend';
import { isBackupTransferError } from '@/features/settings/lib/autobackup/backends/errors';
import type { BackupEntry } from '@/features/settings/lib/autobackup/backends/types';
import {
  getWebdavConfig,
  setWebdavConfig,
  clearWebdavConfig,
} from '@/features/settings/lib/autobackup/webdavConfig';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { NET_DEADLINE_MS } from '@/shared/net/fetchWithDeadline';

jest.mock('@/shared/debug/debug', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/debug/debug', [
    () => {
      const noop = () => {};
      const logger = { log: noop, warn: (...args: unknown[]) => mockWarn(...args), error: noop };
      return { debug: { ...logger, create: () => logger } };
    },
    () => jest.requireActual('@/shared/debug/debug'),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      uploadAsync: jest.fn(),
      downloadAsync: jest.fn(),
      FileSystemUploadType: { BINARY_CONTENT: 0 },
    }),
    () => jest.requireActual('expo-file-system/legacy'),
  ])
);

const mockWarn = jest.fn();

const SERVER = 'https://cloud.example.com/remote.php/dav/files/athlete/';

const uploadAsync = FileSystem.uploadAsync as jest.Mock;

const downloadAsync = FileSystem.downloadAsync as jest.Mock;

function response(status: number, body = ''): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

/** Headers that arrive, and a body that never does. */
function stalledResponse(status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => new Promise<string>(() => {}),
    json: () => new Promise<unknown>(() => {}),
  } as unknown as Response;
}

function routeFetch(routes: Record<string, (url: string) => Response>) {
  const fetchMock = jest.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const handler = routes[method];
    if (!handler) throw new Error(`Unexpected ${method} ${url}`);
    return handler(url);
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const METADATA: Omit<BackupEntry, 'id'> = {
  timestamp: new Date(2026, 7, 5, 10, 0, 0).toISOString(),
  sizeBytes: 4096,
  appVersion: '0.4.0',
  schemaVersion: 14,
  activityCount: 312,
  athleteId: 'i12345',
};

function propfind(hrefs: string[]): string {
  const entries = hrefs
    .map((href, index) =>
      index % 2 === 0
        ? `<d:response><d:href>${href}</d:href></d:response>`
        : `<D:response><D:href>${href}</D:href></D:response>`
    )
    .join('');
  return `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${entries}</d:multistatus>`;
}

/** A listing of these sidecars, each beside the backup file it describes. */
function propfindWithFiles(hrefs: string[]): string {
  return propfind([...hrefs, ...hrefs.map((href) => href.replace(/\.meta\.json$/, ''))]);
}

function entryJson(id: string, timestamp: string): string {
  return JSON.stringify({ ...METADATA, id, timestamp });
}

afterAll(settleVariants);

describe('webdavBackend', () => {
  beforeAll(() => {
    useVariant('@/shared/debug/debug', 0);
    useVariant('expo-file-system/legacy', 0);
  });

  /**
   * Scenario: the WebDAV backend talks to a server that can reject any write.
   * Expected behaviour: a rejected write is a failed backup, carrying a kind the
   * settings screen can turn into advice. Only auth, quota and path problems are
   * permanent, so a 5xx or a dropped connection stays retryable.
   */

  // The factory runs before the const above is initialised, so warn delegates lazily

  /** Route responses by HTTP method, with the MKCOL that every upload starts with. */

  beforeEach(async () => {
    jest.clearAllMocks();
    await setWebdavConfig(SERVER, 'athlete', 'app-password');
  });

  afterEach(async () => {
    await clearWebdavConfig();
  });

  describe('webdavBackend.upload', () => {
    it('names a record upload as a zip archive', async () => {
      uploadAsync.mockResolvedValue({ status: 201 });
      routeFetch({ MKCOL: () => response(405), PUT: () => response(201) });

      await webdavBackend.upload('/docs/veloq-decisions.zip', METADATA);

      expect(uploadAsync.mock.calls[0][0]).toMatch(/\.zip$/);
    });
    it('writes the record archive and its sidecar when the server accepts both', async () => {
      uploadAsync.mockResolvedValue({ status: 201 });
      const fetchMock = routeFetch({
        MKCOL: () => response(405),
        PUT: () => response(201),
      });

      await expect(webdavBackend.upload('/docs/veloq-decisions.zip', METADATA)).resolves.toBe(
        'veloq-backup-2026-08-05-100000.zip'
      );

      const [fileUrl, localPath, options] = uploadAsync.mock.calls[0];
      expect(fileUrl).toBe(`${SERVER}Veloq/veloq-backup-2026-08-05-100000.zip`);
      expect(localPath).toBe('/docs/veloq-decisions.zip');
      expect(options.httpMethod).toBe('PUT');
      expect(options.headers.Authorization).toMatch(/^Basic /);

      const sidecar = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
      expect(sidecar?.[0]).toMatch(/\.zip\.meta\.json$/);
      expect(JSON.parse(String(sidecar?.[1]?.body)).id).toBe('veloq-backup-2026-08-05-100000.zip');
    });

    it('fails when the database PUT is rejected with 401', async () => {
      uploadAsync.mockResolvedValue({ status: 401 });
      const fetchMock = routeFetch({ MKCOL: () => response(405), PUT: () => response(201) });

      const error = await webdavBackend.upload('/cache/snapshot.veloqdb', METADATA).catch((e) => e);

      expect(isBackupTransferError(error)).toBe(true);
      expect(error.kind).toBe('auth');
      expect(error.status).toBe(401);
      expect(error.permanent).toBe(true);
      // The sidecar must not be written for a database that never landed
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    });

    it('fails when the sidecar PUT is rejected with 401', async () => {
      uploadAsync.mockResolvedValue({ status: 201 });
      routeFetch({ MKCOL: () => response(405), PUT: () => response(401) });

      const error = await webdavBackend.upload('/cache/snapshot.veloqdb', METADATA).catch((e) => e);

      expect(isBackupTransferError(error)).toBe(true);
      expect(error.kind).toBe('auth');
      expect(error.permanent).toBe(true);
      expect(uploadAsync).toHaveBeenCalledTimes(1);
    });

    it('reports 507 as a permanent quota failure', async () => {
      uploadAsync.mockResolvedValue({ status: 507 });
      routeFetch({ MKCOL: () => response(405), PUT: () => response(201) });

      const error = await webdavBackend.upload('/cache/snapshot.veloqdb', METADATA).catch((e) => e);

      expect(error.kind).toBe('quota');
      expect(error.status).toBe(507);
      expect(error.permanent).toBe(true);
    });

    it('reports 503 as a transient server failure', async () => {
      uploadAsync.mockResolvedValue({ status: 503 });
      routeFetch({ MKCOL: () => response(405), PUT: () => response(201) });

      const error = await webdavBackend.upload('/cache/snapshot.veloqdb', METADATA).catch((e) => e);

      expect(error.kind).toBe('server');
      expect(error.permanent).toBe(false);
    });

    it('reports a dropped connection as transient rather than as a server verdict', async () => {
      uploadAsync.mockRejectedValue(new Error('Network request failed'));
      routeFetch({ MKCOL: () => response(405) });

      const error = await webdavBackend.upload('/cache/snapshot.veloqdb', METADATA).catch((e) => e);

      expect(error.kind).toBe('transport');
      expect(error.permanent).toBe(false);
    });
  });

  describe('webdavBackend.listBackups', () => {
    it('reads sidecars from a 207 with mixed namespace prefixes and relative hrefs', async () => {
      const xml = propfindWithFiles([
        '/remote.php/dav/files/athlete/Veloq/veloq-old.veloqdb.meta.json',
        'https://cloud.example.com/remote.php/dav/files/athlete/Veloq/veloq-new.veloqdb.meta.json',
      ]);
      const fetchMock = routeFetch({
        PROPFIND: () => response(207, xml),
        GET: (url) =>
          url.includes('veloq-old')
            ? response(200, entryJson('veloq-old.veloqdb', '2026-08-01T10:00:00.000Z'))
            : response(200, entryJson('veloq-new.veloqdb', '2026-08-05T10:00:00.000Z')),
      });

      const entries = await webdavBackend.listBackups();

      expect(entries.map((e) => e.id)).toEqual(['veloq-new.veloqdb', 'veloq-old.veloqdb']);
      const fetched = fetchMock.mock.calls.filter(([, init]) => !init?.method).map(([url]) => url);
      expect(fetched).toContain(
        'https://cloud.example.com/remote.php/dav/files/athlete/Veloq/veloq-old.veloqdb.meta.json'
      );
    });

    it('reads a long run of sidecars with a bounded number in flight, in listing order', async () => {
      const base = '/remote.php/dav/files/athlete/Veloq/';
      const days = Array.from({ length: 200 }, (_, i) => i);
      const names = days.map((i) => `veloq-d${String(i).padStart(3, '0')}.veloqdb`);
      const xml = propfindWithFiles(names.map((name) => `${base}${name}.meta.json`));
      let inFlight = 0;
      let peak = 0;
      const fetchMock = jest.fn(async (url: string, init: RequestInit = {}) => {
        if (init.method === 'PROPFIND') return response(207, xml);
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 0));
        inFlight -= 1;
        const name = /veloq-d\d+\.veloqdb/.exec(url)?.[0] ?? '';
        const day = Number(name.slice(7, 10));
        return response(200, entryJson(name, new Date(Date.UTC(2026, 0, 1 + day)).toISOString()));
      });
      global.fetch = fetchMock as unknown as typeof fetch;

      const entries = await webdavBackend.listBackups();

      expect(entries).toHaveLength(200);
      expect(entries[0]?.id).toBe('veloq-d199.veloqdb');
      expect(entries[199]?.id).toBe('veloq-d000.veloqdb');
      expect(peak).toBeGreaterThan(1);
      expect(peak).toBeLessThanOrEqual(8);
    });

    it('lists no backup for a sidecar whose backup file is not in the listing', async () => {
      const base = '/remote.php/dav/files/athlete/Veloq/';
      const xml = propfind([`${base}veloq-backup-2026-03-14-073005.sealed.meta.json`]);
      const fetchMock = routeFetch({
        PROPFIND: () => response(207, xml),
        GET: () =>
          response(
            200,
            entryJson('veloq-backup-2026-03-14-073005.sealed', '2026-03-14T07:30:05.000Z')
          ),
      });

      await expect(webdavBackend.listBackups()).resolves.toEqual([]);
      expect(fetchMock.mock.calls.filter(([, init]) => !init?.method)).toEqual([]);
    });

    it('lists a zip that has no sidecar by the instant its name carries', async () => {
      const base = '/remote.php/dav/files/athlete/Veloq/';
      const xml = propfind([
        base,
        `${base}veloq-backup-2026-10-10.zip`,
        `${base}veloq-sidecar.veloqdb.meta.json`,
        `${base}veloq-sidecar.veloqdb`,
        `${base}holiday.jpg`,
      ]);
      const fetchMock = routeFetch({
        PROPFIND: () => response(207, xml),
        GET: () => response(200, entryJson('veloq-sidecar.veloqdb', '2026-08-05T10:00:00.000Z')),
      });

      const entries = await webdavBackend.listBackups();

      expect(entries.map((e) => [e.id, e.timestamp])).toEqual([
        ['veloq-backup-2026-10-10.zip', new Date(2026, 9, 10).toISOString()],
        ['veloq-sidecar.veloqdb', '2026-08-05T10:00:00.000Z'],
      ]);
      const gets = fetchMock.mock.calls.filter(([, init]) => !init?.method).map(([url]) => url);
      expect(gets).toEqual([`${SERVER}Veloq/veloq-sidecar.veloqdb.meta.json`]);
    });

    it('lists a zip once when its sidecar is there as well', async () => {
      const base = '/remote.php/dav/files/athlete/Veloq/';
      const name = 'veloq-backup-2026-10-10-184512.zip';
      const xml = propfind([`${base}${name}`, `${base}${name}.meta.json`]);
      routeFetch({
        PROPFIND: () => response(207, xml),
        GET: () => response(200, entryJson(name, '2026-10-10T16:45:12.000Z')),
      });

      const entries = await webdavBackend.listBackups();

      expect(entries.map((e) => [e.id, e.appVersion])).toEqual([[name, '0.4.0']]);
    });

    it('lists a zip by its name when its sidecar does not parse', async () => {
      const base = '/remote.php/dav/files/athlete/Veloq/';
      const name = 'veloq-backup-2026-10-10-184512.zip';
      const xml = propfind([`${base}${name}`, `${base}${name}.meta.json`]);
      routeFetch({ PROPFIND: () => response(207, xml), GET: () => response(200, 'not json') });

      const entries = await webdavBackend.listBackups();

      expect(entries.map((e) => [e.id, e.timestamp])).toEqual([
        [name, new Date(2026, 9, 10, 18, 45, 12).toISOString()],
      ]);
    });

    it('sends no credential to an absolute href on another scheme or host', async () => {
      const xml = propfindWithFiles([
        SERVER.replace('https:', 'http:') + 'Veloq/veloq-plain.veloqdb.meta.json',
        'https://other.example.org/dav/Veloq/veloq-foreign.veloqdb.meta.json',
        new URL(SERVER).pathname + 'Veloq/veloq-ok.veloqdb.meta.json',
      ]);
      const fetchMock = routeFetch({
        PROPFIND: () => response(207, xml),
        GET: () => response(200, entryJson('veloq-ok.veloqdb', '2026-08-05T10:00:00.000Z')),
      });

      const entries = await webdavBackend.listBackups();

      const gets = fetchMock.mock.calls.filter(([, init]) => !init?.method).map(([url]) => url);
      expect(gets).toEqual([`${SERVER}Veloq/veloq-ok.veloqdb.meta.json`]);
      expect(entries.map((e) => e.id)).toEqual(['veloq-ok.veloqdb']);
    });

    it('reports a rejected PROPFIND instead of returning an empty list', async () => {
      routeFetch({ PROPFIND: () => response(401) });

      const error = await webdavBackend.listBackups().catch((e) => e);

      expect(isBackupTransferError(error)).toBe(true);
      expect(error.kind).toBe('auth');
      expect(error.permanent).toBe(true);
    });

    it('treats a missing remote directory as an empty list', async () => {
      routeFetch({ PROPFIND: () => response(404) });

      await expect(webdavBackend.listBackups()).resolves.toEqual([]);
    });

    it('skips a corrupt sidecar without losing the rest of the listing', async () => {
      const xml = propfindWithFiles([
        '/remote.php/dav/files/athlete/Veloq/veloq-broken.veloqdb.meta.json',
        '/remote.php/dav/files/athlete/Veloq/veloq-good.veloqdb.meta.json',
      ]);
      routeFetch({
        PROPFIND: () => response(207, xml),
        GET: (url) =>
          url.includes('veloq-broken')
            ? response(200, 'not json at all')
            : response(200, entryJson('veloq-good.veloqdb', '2026-08-05T10:00:00.000Z')),
      });

      const entries = await webdavBackend.listBackups();

      expect(entries.map((e) => e.id)).toEqual(['veloq-good.veloqdb']);
    });

    it('keeps every valid backup past an undecodable href, a foreign DAV prefix and a null sidecar', async () => {
      const base = '/remote.php/dav/files/athlete/Veloq/';
      const xml =
        '<?xml version="1.0"?><ns0:multistatus xmlns:ns0="DAV:" xmlns:d="DAV:">' +
        `<ns0:response><ns0:href>${base}100%-done.veloqdb.meta.json</ns0:href></ns0:response>` +
        `<ns0:response><ns0:href xmlns:ns0="DAV:">${base}veloq-prefixed.veloqdb.meta.json</ns0:href></ns0:response>` +
        `<d:response><d:href>${base}veloq-null.veloqdb.meta.json</d:href></d:response>` +
        `<d:response><d:href>${base}veloq-plain.veloqdb.meta.json</d:href></d:response>` +
        ['100%-done', 'veloq-prefixed', 'veloq-null', 'veloq-plain']
          .map((n) => `<d:response><d:href>${base}${n}.veloqdb</d:href></d:response>`)
          .join('') +
        '</ns0:multistatus>';
      routeFetch({
        PROPFIND: () => response(207, xml),
        GET: (url) => {
          if (url.includes('veloq-null')) return response(200, 'null');
          if (url.includes('veloq-prefixed')) {
            return response(200, entryJson('veloq-prefixed.veloqdb', '2026-08-09T10:00:00.000Z'));
          }
          return response(200, entryJson('veloq-plain.veloqdb', '2026-08-02T10:00:00.000Z'));
        },
      });

      const entries = await webdavBackend.listBackups();

      expect(entries.map((e) => e.id)).toEqual(['veloq-prefixed.veloqdb', 'veloq-plain.veloqdb']);
    });

    it('skips a sidecar that parses but lacks a string id or timestamp', async () => {
      const xml = propfindWithFiles([
        '/remote.php/dav/files/athlete/Veloq/veloq-array.veloqdb.meta.json',
        '/remote.php/dav/files/athlete/Veloq/veloq-numeric.veloqdb.meta.json',
        '/remote.php/dav/files/athlete/Veloq/veloq-good.veloqdb.meta.json',
      ]);
      routeFetch({
        PROPFIND: () => response(207, xml),
        GET: (url) => {
          if (url.includes('veloq-array')) return response(200, '[1, 2]');
          if (url.includes('veloq-numeric')) {
            return response(200, JSON.stringify({ ...METADATA, id: 7, timestamp: 0 }));
          }
          return response(200, entryJson('veloq-good.veloqdb', '2026-08-05T10:00:00.000Z'));
        },
      });

      const entries = await webdavBackend.listBackups();

      expect(entries.map((e) => e.id)).toEqual(['veloq-good.veloqdb']);
    });

    it('fails the listing when a sidecar stalls after its headers, rather than skipping it', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      try {
        const xml = propfindWithFiles([
          '/remote.php/dav/files/athlete/Veloq/veloq-stalled.veloqdb.meta.json',
        ]);
        routeFetch({ PROPFIND: () => response(207, xml), GET: () => stalledResponse() });

        const listing = webdavBackend.listBackups().catch((e) => e);
        await jest.advanceTimersByTimeAsync(NET_DEADLINE_MS.transfer);

        expect((await listing).kind).toBe('transport');
      } finally {
        jest.useRealTimers();
      }
    });

    it('fails the listing with a transport failure when its body stalls after the headers', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      try {
        routeFetch({ PROPFIND: () => stalledResponse(207) });

        const listing = webdavBackend.listBackups().catch((e) => e);
        await jest.advanceTimersByTimeAsync(NET_DEADLINE_MS.transfer);

        expect((await listing).kind).toBe('transport');
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('webdavBackend.download', () => {
    it('fails on a non-200 response', async () => {
      downloadAsync.mockResolvedValue({ status: 404 });

      const error = await webdavBackend.download('veloq-old.veloqdb', '/cache/out').catch((e) => e);

      expect(isBackupTransferError(error)).toBe(true);
      expect(error.status).toBe(404);
      expect(error.kind).toBe('path');
    });

    it('resolves on 200', async () => {
      downloadAsync.mockResolvedValue({ status: 200 });

      await expect(
        webdavBackend.download('veloq-old.veloqdb', '/cache/out')
      ).resolves.toBeUndefined();
    });
  });

  describe('webdavBackend credentials', () => {
    it('lists with a UTF-8 Basic header for a password outside Latin-1', async () => {
      await setWebdavConfig(SERVER, 'athlete', 'pałac');
      const fetchMock = routeFetch({
        PROPFIND: () => response(207, propfind([])),
      });

      await webdavBackend.listBackups();

      const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(
        `Basic ${Buffer.from('athlete:pałac', 'utf8').toString('base64')}`
      );
    });
  });

  describe('testWebdavConnection', () => {
    it('tries the credentials given and not the stored ones, and stores nothing', async () => {
      const fetchMock = routeFetch({
        PROPFIND: () => response(207, propfind([])),
      });

      const outcome = await testWebdavConnection({
        url: 'https://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'ok', url: 'https://other.example/dav/', viaHttps: true });
      expect(fetchMock.mock.calls[0][0]).toContain('other.example');
      const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(
        `Basic ${Buffer.from('keeper:lighthouse', 'utf8').toString('base64')}`
      );
      expect(fetchMock.mock.calls).toHaveLength(1);
    });

    /** Requests a fake server receives, by scheme and whether they carry a credential. */
    function serverFetch(answer: (url: string, init: RequestInit) => Response | Error) {
      const sent: { url: string; method: string; authorization: string | undefined }[] = [];
      const fetchMock = jest.fn(async (url: string, init: RequestInit = {}) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        sent.push({
          url,
          method: (init.method ?? 'GET').toUpperCase(),
          authorization: headers.Authorization,
        });
        const reply = answer(url, init);
        if (reply instanceof Error) throw reply;
        return reply;
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      return sent;
    }

    it('sends no credential over http when the https form of a typed http address answers', async () => {
      const sent = serverFetch((url, init) => {
        if (!url.startsWith('https://')) return response(207, propfind([]));
        if ((init.headers as Record<string, string>).Authorization)
          return response(207, propfind([]));
        return response(401);
      });

      const outcome = await testWebdavConnection({
        url: 'http://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'ok', url: 'https://other.example/dav/', viaHttps: true });
      expect(sent.filter((r) => r.url.startsWith('http://') && r.authorization)).toEqual([]);
    });

    it('reports a mistyped password as unauthorised and sends nothing to the http form', async () => {
      const sent = serverFetch((url) =>
        url.startsWith('https://') ? response(401) : response(207, propfind([]))
      );

      const outcome = await testWebdavConnection({
        url: 'http://other.example/dav/',
        username: 'keeper',
        password: 'lighthous',
      });

      expect(outcome).toEqual({ kind: 'unauthorised' });
      expect(sent.filter((r) => r.url.startsWith('http://'))).toEqual([]);
    });

    it('reports the status of an https server that passed the probe and then failed the credential', async () => {
      const sent = serverFetch((url, init) => {
        if (!url.startsWith('https://')) return response(207, propfind([]));
        return (init.headers as Record<string, string>).Authorization
          ? response(503)
          : response(401);
      });

      const outcome = await testWebdavConnection({
        url: 'http://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'status', code: 503 });
      expect(sent.filter((r) => r.url.startsWith('http://'))).toEqual([]);
    });

    it('falls back to the typed http address, and says so, when https does not answer', async () => {
      const sent = serverFetch((url) => {
        if (url.startsWith('https://')) return new Error('TLS handshake failed');
        return response(207, propfind([]));
      });

      const outcome = await testWebdavConnection({
        url: 'http://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'ok', url: 'http://other.example/dav/', viaHttps: false });
      expect(sent.filter((r) => r.url.startsWith('https://') && r.authorization)).toEqual([]);
    });

    it('sends no credential to an https server that is not WebDAV, and reads the typed http address', async () => {
      const sent = serverFetch((url) => {
        if (url.startsWith('https://')) return response(404);
        return response(207, propfind([]));
      });

      const outcome = await testWebdavConnection({
        url: 'http://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'ok', url: 'http://other.example/dav/', viaHttps: false });
      expect(sent.filter((r) => r.url.startsWith('https://') && r.authorization)).toEqual([]);
    });

    it('tries a bare address over https first, and reads it there without touching http', async () => {
      const sent = serverFetch((url, init) => {
        if (!url.startsWith('https://')) return response(207, propfind([]));
        if ((init.headers as Record<string, string>).Authorization)
          return response(207, propfind([]));
        return response(401);
      });

      const outcome = await testWebdavConnection({
        url: 'other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'ok', url: 'https://other.example/dav/', viaHttps: true });
      expect(sent.filter((r) => r.url.startsWith('http://'))).toEqual([]);
    });

    it('keeps the connection failure for a bare address that answers on neither scheme, and stores nothing', async () => {
      serverFetch(() => new Error('connection refused'));

      const outcome = await testWebdavConnection({
        url: 'other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'transport' });
      expect(getWebdavConfig()?.url).toBe(SERVER);
    });

    /** A rejection the way the platform fetch words a handshake it refused. */
    const UNTRUSTED_CERTIFICATES = [
      'fetch failed: javax.net.ssl.SSLHandshakeException: java.security.cert.CertPathValidatorException: Trust anchor for certification path not found.',
      'fetch failed: javax.net.ssl.SSLPeerUnverifiedException: Hostname other.example not verified',
      'fetch failed: javax.net.ssl.SSLHandshakeException: java.security.cert.CertificateExpiredException: Certificate expired at Tue Jan 01 00:00:00 GMT 2030',
      'fetch failed: The certificate for this server is invalid. You might be connecting to a server that is pretending to be “other.example”.',
    ];

    it.each(UNTRUSTED_CERTIFICATES)(
      'names a certificate the phone does not trust as its own outcome: %s',
      async (message) => {
        serverFetch(() => new Error(message));

        const outcome = await testWebdavConnection({
          url: 'https://other.example/dav/',
          username: 'keeper',
          password: 'lighthouse',
        });

        expect(outcome).toEqual({ kind: 'certificate' });
      }
    );

    it('keeps a handshake that failed for another reason as a connection failure', async () => {
      serverFetch(
        () =>
          new Error('fetch failed: javax.net.ssl.SSLHandshakeException: Connection closed by peer')
      );

      const outcome = await testWebdavConnection({
        url: 'https://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'transport' });
    });

    it('names the certificate when the https form of an http address is refused for it and http does not answer', async () => {
      const sent = serverFetch((url) =>
        url.startsWith('https://')
          ? new Error(UNTRUSTED_CERTIFICATES[0])
          : new Error('connection refused')
      );

      const outcome = await testWebdavConnection({
        url: 'http://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'certificate' });
      expect(sent.filter((r) => r.url.startsWith('https://') && r.authorization)).toEqual([]);
    });

    it('reads the typed http address when its https form has a certificate the phone does not trust', async () => {
      serverFetch((url) =>
        url.startsWith('https://')
          ? new Error(UNTRUSTED_CERTIFICATES[0])
          : response(207, propfind([]))
      );

      const outcome = await testWebdavConnection({
        url: 'http://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'ok', url: 'http://other.example/dav/', viaHttps: false });
    });

    it('reports a bare address that is not a server address as invalid, before any request', async () => {
      const fetchMock = routeFetch({});

      const outcome = await testWebdavConnection({
        url: 'my nas/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'urlProblem', problem: 'invalid' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refuses a candidate address that is not http or https before any request', async () => {
      const fetchMock = routeFetch({});

      const outcome = await testWebdavConnection({
        url: 'ftp://other.example/dav/',
        username: 'keeper',
        password: 'lighthouse',
      });

      expect(outcome).toEqual({ kind: 'urlProblem', problem: 'not-http' });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('upgradeStoredHttpAddress', () => {
    const PLAIN = 'http://other.example/dav/';
    const SECURE = 'https://other.example/dav/';

    function dualServer(secure: (init: RequestInit) => Response | Error) {
      const sent: { url: string; authorization: string | undefined }[] = [];
      global.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        sent.push({ url, authorization: headers.Authorization });
        if (!url.startsWith('https://')) return response(207, propfind([]));
        const reply = secure(init);
        if (reply instanceof Error) throw reply;
        return reply;
      }) as unknown as typeof fetch;
      return sent;
    }

    const answersBoth = (init: RequestInit) =>
      response((init.headers as Record<string, string>).Authorization ? 207 : 401, propfind([]));

    beforeEach(async () => {
      await setWebdavConfig(PLAIN, 'keeper', 'lighthouse');
    });

    it('stores the https address and sends no credential over http when https answers', async () => {
      const sent = dualServer(answersBoth);

      const moved = await upgradeStoredHttpAddress();

      expect(moved).toEqual({ from: PLAIN, to: SECURE });
      expect(getWebdavConfig()?.url).toBe(SECURE);
      expect(sent.filter((r) => r.url.startsWith('http://'))).toEqual([]);
    });

    it('leaves the stored address alone when https does not answer', async () => {
      dualServer(() => new Error('TLS handshake failed'));

      expect(await upgradeStoredHttpAddress()).toBeNull();
      expect(getWebdavConfig()?.url).toBe(PLAIN);
    });

    it('leaves the stored address alone when https rejects the credential', async () => {
      const sent = dualServer((init) =>
        response((init.headers as Record<string, string>).Authorization ? 403 : 401)
      );

      expect(await upgradeStoredHttpAddress()).toBeNull();
      expect(getWebdavConfig()?.url).toBe(PLAIN);
      expect(sent.filter((r) => r.url.startsWith('http://'))).toEqual([]);
    });

    it('sends no credential to an https server that is not WebDAV', async () => {
      const sent = dualServer(() => response(404));

      expect(await upgradeStoredHttpAddress()).toBeNull();
      expect(sent.filter((r) => r.authorization)).toEqual([]);
    });

    describe('when backups were written at the stored address', () => {
      /** https answers the root as WebDAV, and its Veloq folder as `folder` says. */
      function secureWith(folder: (init: RequestInit) => Response) {
        return dualServer((init) => {
          const keyed = (init.headers as Record<string, string>).Authorization;
          if (!keyed) return response(401);
          return (init.headers as Record<string, string>).Depth === '1'
            ? folder(init)
            : response(207, propfind([]));
        });
      }

      it('leaves the stored address alone when the https Veloq folder is missing', async () => {
        secureWith(() => response(404));

        expect(await upgradeStoredHttpAddress({ holdsBackups: true })).toBeNull();
        expect(getWebdavConfig()?.url).toBe(PLAIN);
      });

      it('leaves the stored address alone when the https Veloq folder holds other files', async () => {
        const sent = secureWith(() =>
          response(207, propfind(['/dav/Veloq/', '/dav/Veloq/notes.txt']))
        );

        expect(await upgradeStoredHttpAddress({ holdsBackups: true })).toBeNull();
        expect(getWebdavConfig()?.url).toBe(PLAIN);
        expect(sent.filter((r) => r.url.startsWith('http://'))).toEqual([]);
      });

      it('moves to https once its own Veloq folder lists a backup', async () => {
        secureWith(() =>
          response(
            207,
            propfind(['/dav/Veloq/', '/dav/Veloq/veloq-backup-2026-03-13-073005.sealed'])
          )
        );

        expect(await upgradeStoredHttpAddress({ holdsBackups: true })).toEqual({
          from: PLAIN,
          to: SECURE,
        });
      });
    });

    it('does nothing for a stored https address', async () => {
      await setWebdavConfig(SECURE, 'keeper', 'lighthouse');
      const sent = dualServer(answersBoth);

      expect(await upgradeStoredHttpAddress()).toBeNull();
      expect(sent).toEqual([]);
    });
  });

  describe('webdavBackend sealed pack objects', () => {
    const BASE = '/remote.php/dav/files/athlete/Veloq/';
    const PACK = 'veloq-pack-abcd-2024-05.sealed';

    function sizedListing(files: Record<string, number>): string {
      const rows = Object.entries(files)
        .map(
          ([name, size]) =>
            `<d:response><d:href>${BASE}${encodeURIComponent(name)}</d:href><d:propstat><d:prop><d:getcontentlength>${size}</d:getcontentlength></d:prop></d:propstat></d:response>`
        )
        .join('');
      return `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>${BASE}</d:href></d:response>${rows}</d:multistatus>`;
    }

    it('puts an object with one PUT and no sidecar', async () => {
      uploadAsync.mockResolvedValue({ status: 201 });
      const fetchMock = routeFetch({ MKCOL: () => response(405) });

      await webdavBackend.putObject(PACK, '/cache/pack');

      expect(uploadAsync.mock.calls).toHaveLength(1);
      const [url, local, options] = uploadAsync.mock.calls[0];
      expect(url).toBe(`${SERVER}Veloq/${PACK}`);
      expect(local).toBe('/cache/pack');
      expect(options.httpMethod).toBe('PUT');
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toEqual([]);
    });

    it('reports a rejected object write as a failure', async () => {
      uploadAsync.mockResolvedValue({ status: 507 });
      routeFetch({ MKCOL: () => response(405) });

      const error = await webdavBackend.putObject(PACK, '/cache/pack').catch((e) => e);

      expect(isBackupTransferError(error)).toBe(true);
      expect(error.kind).toBe('quota');
    });

    it('lists the objects whose names start with the prefix, with their sizes', async () => {
      routeFetch({
        PROPFIND: () =>
          response(
            207,
            sizedListing({
              [PACK]: 4096,
              'veloq-pack-abcd-2024-06.sealed': 10,
              'veloq-pack-zzzz-2024-05.sealed': 7,
              'veloq-backup-2026-08-05-100000.zip': 99,
            })
          ),
      });

      await expect(webdavBackend.listObjects('veloq-pack-abcd-')).resolves.toEqual([
        { name: PACK, sizeBytes: 4096 },
        { name: 'veloq-pack-abcd-2024-06.sealed', sizeBytes: 10 },
      ]);
    });

    it('lists no object for a directory not yet created, and reports a rejected listing', async () => {
      routeFetch({ PROPFIND: () => response(404) });
      await expect(webdavBackend.listObjects('veloq-pack-')).resolves.toEqual([]);

      routeFetch({ PROPFIND: () => response(401) });
      await expect(webdavBackend.listObjects('veloq-pack-')).rejects.toMatchObject({
        kind: 'auth',
      });
    });

    it('keeps an object out of the record listing', async () => {
      routeFetch({ PROPFIND: () => response(207, sizedListing({ [PACK]: 4096 })) });

      await expect(webdavBackend.listBackups()).resolves.toEqual([]);
    });

    it('fetches an object by name and fails on a non-200', async () => {
      downloadAsync.mockResolvedValueOnce({ status: 200 });
      await expect(webdavBackend.fetchObject(PACK, '/cache/out')).resolves.toBeUndefined();
      expect(downloadAsync.mock.calls[0][0]).toBe(`${SERVER}Veloq/${PACK}`);
      expect(downloadAsync.mock.calls[0][1]).toBe('file:///cache/out');

      downloadAsync.mockResolvedValueOnce({ status: 404 });
      await expect(webdavBackend.fetchObject(PACK, '/cache/out')).rejects.toMatchObject({
        kind: 'path',
      });
    });
  });
});
