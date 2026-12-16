/**
 * Scenario: each carrier a backup run writes to is given a sealed pack and a
 * record file of random bytes over an in-memory stand-in for its transport.
 * Expected behaviour: what is fetched back is byte for byte what was sent, a
 * second write under a name replaces the first, and neither the retention
 * rule nor the removal of plain zips deletes a pack or the manifest.
 */
import { randomBytes } from 'crypto';
import { Platform } from 'react-native';

import { folderBackend } from '@/features/settings/lib/autobackup/backends/folderBackend';
import { googleDriveBackend } from '@/features/settings/lib/autobackup/backends/googleDriveBackend';
import { removePlainBackups } from '@/features/settings/lib/autobackup/backends/plainBackups';
import type { BackupBackend } from '@/features/settings/lib/autobackup/backends/types';
import { webdavBackend } from '@/features/settings/lib/autobackup/backends/webdavBackend';

/** Files on the device, by path. */
const mockDisk = new Map<string, Uint8Array>();
/** The WebDAV server's files, by URL. */
const mockDav = new Map<string, Uint8Array>();
/** The Drive app data folder. */
const mockDrive: { id: string; name: string; createdTime: string; content: Uint8Array }[] = [];
/** The picked folder's files, by name. */
const mockTree = new Map<string, Uint8Array>();
const mockClock = { driveIds: 0, at: Date.UTC(2026, 0, 1) };

const DAV_BASE = 'https://dav.example.com/files/athlete/';

jest.mock('@/shared/debug/debug', () => {
  const noop = () => {};
  const logger = { log: noop, warn: noop, error: noop };
  return { debug: { ...logger, create: () => logger } };
});

jest.mock('@/shared/format/format', () => ({
  safeGetTime: (d: Date) => (Number.isNaN(d.getTime()) ? 0 : d.getTime()),
}));

jest.mock('@/shared/net/fetchWithDeadline', () => ({
  NET_DEADLINE_MS: { transfer: 1000, interactive: 1000 },
  fetchWithDeadline: (url: string, init?: RequestInit) => global.fetch(url, init),
}));

jest.mock('@/features/settings/lib/autobackup/webdavConfig', () => ({
  getWebdavConfig: () => ({ url: DAV_BASE, username: 'athlete', password: 'secret' }),
  webdavConfigProblem: () => null,
}));

jest.mock('@/shared/native/googleDrive', () => ({
  GOOGLE_SIGN_IN_CANCELLED: 'cancelled',
  GOOGLE_SIGN_IN_NEEDED: 'needed',
  authorizeGoogleDrive: async () => 'token',
  clearGoogleDriveToken: async () => {},
  googleAuthorizationCode: () => null,
  isGoogleDriveSupported: () => true,
}));

jest.mock('@/features/settings/lib/autobackup/googleDriveAccount', () => ({
  clearGoogleDriveAccount: async () => {},
  getGoogleDriveAccount: () => 'athlete@example.com',
  holdGoogleDriveAccount: async () => {},
  loadGoogleDriveAccount: async () => 'athlete@example.com',
}));

jest.mock('@/shared/native/pickDirectory', () => ({ pickDirectory: async () => null }));

jest.mock('@/shared/native/backupFolder', () => ({
  backupFolderTarget: () => 'content://tree/backups',
  heldBackupFolder: () => 'content://tree/backups',
  heldBackupFolderName: () => 'backups',
  isSharedBackupFolder: () => false,
  isFolderUnavailableError: () => false,
  holdBackupFolder: () => {},
  forgetBackupFolder: () => {},
  stopBackupFolder: () => {},
}));

jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    treeName: string | null;
    constructor(uri: string, treeName: string | null = null) {
      // A path and its `file://` URI name one file on the device.
      this.uri = uri.replace(/^file:\/\//, '');
      this.treeName = treeName;
    }
    get name(): string {
      return this.treeName ?? this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get size(): number {
      return this.treeName === null
        ? (mockDisk.get(this.uri)?.length ?? 0)
        : (mockTree.get(this.treeName)?.length ?? 0);
    }
    async bytes(): Promise<Uint8Array> {
      const held = this.treeName === null ? mockDisk.get(this.uri) : mockTree.get(this.treeName);
      if (!held) throw new Error(`no file at ${this.uri}`);
      return held;
    }
    write(bytes: Uint8Array): void {
      if (this.treeName === null) mockDisk.set(this.uri, bytes);
      else mockTree.set(this.treeName, bytes);
    }
    delete(): void {
      if (this.treeName === null) mockDisk.delete(this.uri);
      else mockTree.delete(this.treeName);
    }
    async copy(to: File): Promise<void> {
      to.write(await this.bytes());
    }
  }
  class Directory {
    uri: string;
    exists = true;
    constructor(uri: string) {
      this.uri = uri;
    }
    list(): File[] {
      return [...mockTree.keys()].map((name) => new File(`${this.uri}/${name}`, name));
    }
    createFile(name: string): File {
      if (mockTree.has(name)) throw new Error(`${name} is taken`);
      mockTree.set(name, new Uint8Array());
      return new File(`${this.uri}/${name}`, name);
    }
  }
  return { File, Directory };
});

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  FileSystemUploadType: { BINARY_CONTENT: 0 },
  uploadAsync: async (url: string, localPath: string) => {
    const bytes = mockDisk.get(localPath);
    if (!bytes) throw new Error(`no file at ${localPath}`);
    if (url.startsWith('https://dav.example.com/')) {
      mockDav.set(url, bytes);
      return { status: 201, body: '' };
    }
    const id = /\/files\/([^?]+)\?uploadType=media$/.exec(url)?.[1];
    const file = mockDrive.find((f) => f.id === id);
    if (!file) return { status: 404, body: '' };
    file.content = bytes;
    return { status: 200, body: '{}' };
  },
  downloadAsync: async (url: string, destUri: string) => {
    const destPath = destUri.replace(/^file:\/\//, '');
    if (url.startsWith('https://dav.example.com/')) {
      const bytes = mockDav.get(url);
      if (!bytes) return { status: 404 };
      mockDisk.set(destPath, bytes);
      return { status: 200 };
    }
    const id = /\/files\/([^?]+)\?alt=media$/.exec(url)?.[1];
    const file = mockDrive.find((f) => f.id === id);
    if (!file) return { status: 404 };
    mockDisk.set(destPath, file.content);
    return { status: 200 };
  },
}));

function reply(status: number, body = ''): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

function davFetch(url: string, method: string, init: RequestInit): Response {
  if (method === 'MKCOL') return reply(201);
  if (method === 'PROPFIND') {
    const dir = url.replace(/\/+$/, '');
    const responses = [...mockDav.entries()]
      .filter(([held]) => held.startsWith(`${dir}/`))
      .map(
        ([held, bytes]) =>
          `<d:response><d:href>${new URL(held).pathname}</d:href><d:propstat><d:prop>` +
          `<d:getcontentlength>${bytes.length}</d:getcontentlength></d:prop></d:propstat></d:response>`
      )
      .join('');
    return reply(
      207,
      `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${responses}</d:multistatus>`
    );
  }
  if (method === 'PUT') {
    mockDav.set(url, new TextEncoder().encode(String(init.body)));
    return reply(201);
  }
  if (method === 'DELETE') return reply(mockDav.delete(url) ? 204 : 404);
  const held = mockDav.get(url);
  return held ? reply(200, new TextDecoder().decode(held)) : reply(404);
}

function driveFetch(url: string, method: string, init: RequestInit): Response {
  const parsed = new URL(url);
  if (method === 'POST') {
    const { name } = JSON.parse(String(init.body)) as { name: string };
    mockClock.driveIds += 1;
    mockClock.at += 1000;
    const id = `drive-${mockClock.driveIds}`;
    mockDrive.push({
      id,
      name,
      createdTime: new Date(mockClock.at).toISOString(),
      content: new Uint8Array(),
    });
    return reply(200, JSON.stringify({ id }));
  }
  if (method === 'DELETE') {
    const id = decodeURIComponent(parsed.pathname.split('/').pop() ?? '');
    const at = mockDrive.findIndex((f) => f.id === id);
    if (at < 0) return reply(404);
    mockDrive.splice(at, 1);
    return reply(204);
  }
  const named = /^name = '(.*)'$/.exec(parsed.searchParams.get('q') ?? '')?.[1];
  const files = mockDrive
    .filter((f) => named === undefined || f.name === named)
    .sort((a, b) => b.createdTime.localeCompare(a.createdTime))
    .map((f) => ({
      id: f.id,
      name: f.name,
      createdTime: f.createdTime,
      size: `${f.content.length}`,
    }));
  return reply(200, JSON.stringify({ files }));
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockDisk.clear();
  mockDav.clear();
  mockTree.clear();
  mockDrive.length = 0;
  global.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    return url.startsWith('https://dav.example.com/')
      ? davFetch(url, method, init)
      : driveFetch(url, method, init);
  }) as unknown as typeof fetch;
});

function localFile(path: string, size: number): Uint8Array {
  const bytes = new Uint8Array(randomBytes(size));
  mockDisk.set(path, bytes);
  return bytes;
}

function same(a: Uint8Array | undefined, b: Uint8Array): boolean {
  return a !== undefined && Buffer.from(a).equals(Buffer.from(b));
}

const KEY = 'mfrggzdfmztwq2lk';
const MANIFEST = `veloq-packs-${KEY}.manifest.sealed`;
const pack = (month: string) => `veloq-pack-${KEY}-${month}.sealed`;

const carriers: [string, BackupBackend][] = [
  ['webdav', webdavBackend],
  ['googleDrive', googleDriveBackend],
  ['folder', folderBackend],
];

describe.each(carriers)('%s moves a backup unchanged', (_id, carrier) => {
  it('returns a large pack byte for byte', async () => {
    const sent = localFile('/staged/pack', 24 * 1024 * 1024 + 7);
    await carrier.putObject(pack('2026-11'), '/staged/pack');
    await carrier.fetchObject(pack('2026-11'), '/fetched/pack');
    expect(same(mockDisk.get('/fetched/pack'), sent)).toBe(true);
    expect(await carrier.listObjects('veloq-pack-')).toEqual([
      { name: pack('2026-11'), sizeBytes: sent.length },
    ]);
  });

  it('returns an empty pack and a one-byte pack as they were', async () => {
    for (const size of [0, 1]) {
      const sent = localFile('/staged/small', size);
      await carrier.putObject(pack('2026-10'), '/staged/small');
      await carrier.fetchObject(pack('2026-10'), '/fetched/small');
      expect(mockDisk.get('/fetched/small')?.length).toBe(size);
      expect(same(mockDisk.get('/fetched/small'), sent)).toBe(true);
    }
  });

  it('replaces a pack written again under its name', async () => {
    localFile('/staged/first', 4096);
    await carrier.putObject(pack('2026-12'), '/staged/first');
    const second = localFile('/staged/second', 8192);
    await carrier.putObject(pack('2026-12'), '/staged/second');
    await carrier.fetchObject(pack('2026-12'), '/fetched/pack');
    expect(same(mockDisk.get('/fetched/pack'), second)).toBe(true);
    expect(await carrier.listObjects('veloq-pack-')).toEqual([
      { name: pack('2026-12'), sizeBytes: 8192 },
    ]);
  });

  it('returns a record file byte for byte and lists it, never a pack', async () => {
    localFile('/staged/pack', 512);
    await carrier.putObject(pack('2026-11'), '/staged/pack');
    localFile('/staged/manifest', 128);
    await carrier.putObject(MANIFEST, '/staged/manifest');
    const sent = localFile('/staged/record', 300 * 1024);
    const id = await carrier.upload('/staged/record', {
      timestamp: new Date(2026, 10, 14, 7, 30, 5).toISOString(),
      sizeBytes: sent.length,
      appVersion: '0.5.0',
      sealed: true,
    });
    await carrier.download(id, '/fetched/record');
    expect(same(mockDisk.get('/fetched/record'), sent)).toBe(true);
    expect((await carrier.listBackups()).map((entry) => entry.id)).toEqual([id]);
  });

  it('keeps every pack and the manifest through retention and plain zip removal', async () => {
    const months = Array.from({ length: 30 }, (_, i) => {
      const at = new Date(2024, 6 + i, 1);
      return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`;
    });
    const held = new Map<string, Uint8Array>();
    for (const month of months) {
      held.set(pack(month), localFile('/staged/pack', 256));
      await carrier.putObject(pack(month), '/staged/pack');
    }
    held.set(MANIFEST, localFile('/staged/manifest', 64));
    await carrier.putObject(MANIFEST, '/staged/manifest');

    // Three records a week over thirty months, plain and sealed, then a run.
    let written = '';
    for (let day = 0; day < 900; day += 2) {
      const at = new Date(2024, 6, 1 + day, 6, 0, day % 60);
      localFile('/staged/record', 32);
      written = await carrier.upload('/staged/record', {
        timestamp: at.toISOString(),
        sizeBytes: 32,
        appVersion: '0.5.0',
        sealed: day % 3 !== 0,
      });
    }
    const before = (await carrier.listBackups()).length;
    await carrier.prune?.(written);
    await removePlainBackups(carrier);
    const after = (await carrier.listBackups()).length;
    expect(after).toBeLessThan(before);

    const listed = await carrier.listObjects('veloq-pack');
    expect(listed.map((object) => object.name).sort()).toEqual([...held.keys()].sort());
    for (const [name, bytes] of held) {
      await carrier.fetchObject(name, '/fetched/object');
      expect(same(mockDisk.get('/fetched/object'), bytes)).toBe(true);
    }
  });
});
