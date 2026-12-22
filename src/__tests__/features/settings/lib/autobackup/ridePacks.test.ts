/**
 * Scenario: a carrier's putObject resolves but the carrier stored fewer bytes
 * than were sent.
 *
 * Expected behaviour: the object stays owed to that carrier, its staged file
 * stays, the engine is not told the carrier holds the pack, and a carrier that
 * kept the bytes whole is marked; once the bytes are whole, the next run clears
 * the owed entry.
 */

import { carryOwedObjects, carryStagedPacks } from '@/features/settings/lib/autobackup/ridePacks';
import type { BackupBackend } from '@/features/settings/lib/autobackup/backends/types';

const PACK = 'veloq-pack-k-2026-11.sealed';
const MANIFEST = 'veloq-manifest.sealed';
const DIR = 'file:///docs/veloq-ride-packs/';

const mockFiles = new Map<string, string>();
const mockSettings = new Map<string, string>();
const mockMarkPackCarried = jest.fn();
const mockNoticeOwed = jest.fn((_outside: number, _connecting?: unknown): string[] => []);

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  makeDirectoryAsync: jest.fn(async () => {}),
  deleteAsync: jest.fn(async (uri: string) => {
    mockFiles.delete(uri);
  }),
}));
jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get size() {
      return (mockFiles.get(this.uri) ?? '').length;
    }
    async digest() {
      return `H${mockFiles.get(this.uri)}`;
    }
  },
}));
jest.mock('@/shared/storage/cacheFiles', () => ({
  readBackCopyUri: async (name: string) => `file:///cache/${name}`,
}));
jest.mock('@/shared/native/backupExclusion', () => ({ excludeFromBackup: () => true }));
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({ markPackCarried: mockMarkPackCarried }),
}));
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    settings: {
      getSetting: (key: string) => mockSettings.get(key) ?? null,
      setSetting: (key: string, value: string) => mockSettings.set(key, value),
      deleteSetting: (key: string) => mockSettings.delete(key),
      healthBackupNoticeOwed: (outside: number, connecting?: unknown) =>
        mockNoticeOwed(outside, connecting),
    },
  })
);

/** A carrier that keeps `keep` of the bytes it is handed. */
function carrier(id: string, keep: { fraction: number }): BackupBackend {
  const stored = new Map<string, string>();
  return {
    id,
    takes: () => true,
    putObject: async (name: string, path: string) => {
      const bytes = mockFiles.get(path) ?? '';
      stored.set(name, bytes.slice(0, Math.ceil(bytes.length * keep.fraction)));
    },
    fetchObject: async (name: string, dest: string) => {
      mockFiles.set(dest, stored.get(name) ?? '');
    },
  } as unknown as BackupBackend;
}

const stage = async () => ({ staged: [{ name: PACK }, { name: MANIFEST }] });

beforeEach(() => {
  mockFiles.clear();
  mockSettings.clear();
  mockMarkPackCarried.mockClear();
  mockNoticeOwed.mockReset();
  mockNoticeOwed.mockReturnValue([]);
  mockFiles.set(`${DIR}${PACK}`, 'pack-bytes-0123456789');
  mockFiles.set(`${DIR}${MANIFEST}`, 'manifest-bytes');
});

describe('carrying staged packs', () => {
  it('leaves a short-stored pack owed and its staged file in place', async () => {
    const whole = carrier('whole', { fraction: 1 });
    const short = carrier('short', { fraction: 0.5 });
    await carryStagedPacks(stage, {} as never, [whole, short], [], () => true);

    expect(mockMarkPackCarried).toHaveBeenCalledWith(PACK, ['whole'], ['short']);
    expect(mockFiles.has(`${DIR}${PACK}`)).toBe(true);
    expect(mockFiles.has(`${DIR}${MANIFEST}`)).toBe(true);
    const owed = JSON.parse(mockSettings.get('__backup_owed_objects') ?? '{}');
    expect(owed.short).toEqual({ packs: [PACK], manifest: MANIFEST });
    expect(owed.whole).toBeUndefined();
  });

  it('marks the carrier and clears the owed entry once the bytes are whole', async () => {
    const keep = { fraction: 0.5 };
    const flaky = carrier('flaky', keep);
    await carryStagedPacks(stage, {} as never, [flaky], [], () => true);
    expect(mockMarkPackCarried).not.toHaveBeenCalled();

    keep.fraction = 1;
    await carryOwedObjects([flaky], () => true);

    expect(mockMarkPackCarried).toHaveBeenCalledWith(PACK, ['flaky'], []);
    expect(mockSettings.get('__backup_owed_objects')).toBe('');
    expect(mockFiles.has(`${DIR}${PACK}`)).toBe(false);
  });

  it('keeps an object owed when the carrier cannot be read back', async () => {
    const unreadable = carrier('unreadable', { fraction: 1 });
    unreadable.fetchObject = async () => {
      throw new Error('404');
    };
    await carryStagedPacks(stage, {} as never, [unreadable], [], () => true);

    expect(mockMarkPackCarried).not.toHaveBeenCalled();
    expect(mockFiles.has(`${DIR}${PACK}`)).toBe(true);
  });

  it('sends no object to an outside carrier while the health notice is owed, and owes it all', async () => {
    mockNoticeOwed.mockReturnValue(['health_connect']);
    const put = jest.fn();
    const outside = { ...carrier('outside', { fraction: 1 }), putObject: put } as BackupBackend;
    await carryStagedPacks(stage, {} as never, [outside], ['absent'], () => true);

    expect(mockNoticeOwed).toHaveBeenCalledWith(2, undefined);
    expect(put).not.toHaveBeenCalled();
    expect(mockMarkPackCarried).not.toHaveBeenCalled();
    const owed = JSON.parse(mockSettings.get('__backup_owed_objects') ?? '{}');
    expect(owed.outside).toEqual({ packs: [PACK], manifest: MANIFEST });
    expect(owed.absent).toEqual({ packs: [PACK], manifest: MANIFEST });
    expect(mockFiles.has(`${DIR}${PACK}`)).toBe(true);
  });

  it('carries what was held back once the notice is accepted', async () => {
    mockNoticeOwed.mockReturnValue(['health_connect']);
    const outside = carrier('outside', { fraction: 1 });
    await carryStagedPacks(stage, {} as never, [outside], [], () => true);

    mockNoticeOwed.mockReturnValue([]);
    await carryOwedObjects([outside], () => true);

    expect(mockMarkPackCarried).toHaveBeenCalledWith(PACK, ['outside'], []);
    expect(mockSettings.get('__backup_owed_objects')).toBe('');
  });

  it('holds objects back when the engine cannot say whether the notice is owed', async () => {
    mockNoticeOwed.mockImplementation(() => {
      throw new Error('closed');
    });
    const put = jest.fn();
    const outside = { ...carrier('outside', { fraction: 1 }), putObject: put } as BackupBackend;
    await carryStagedPacks(stage, {} as never, [outside], [], () => true);

    expect(put).not.toHaveBeenCalled();
  });

  it('owes a carrier its packs and manifest before its first upload is confirmed', async () => {
    const stuck = {
      ...carrier('stuck', { fraction: 1 }),
      putObject: () => new Promise<void>(() => {}),
    } as BackupBackend;
    void carryStagedPacks(stage, {} as never, [stuck], [], () => true);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const owed = JSON.parse(mockSettings.get('__backup_owed_objects') ?? '{}');
    expect(owed.stuck).toEqual({ packs: [PACK], manifest: MANIFEST });
  });
});
