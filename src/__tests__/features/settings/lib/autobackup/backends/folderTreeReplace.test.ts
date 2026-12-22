/**
 * Scenario: on an Android storage-access folder a month pack of the same name is already held and
 * is replaced, and the write or the process stops part way.
 * Expected behaviour: a readable object with the earlier bytes is still in the folder after a
 * failed write and after a stop between the steps of the swap, and a finished replace leaves only
 * the new bytes and no temporary name.
 */
import { Platform } from 'react-native';

import { folderBackend } from '@/features/settings/lib/autobackup/backends/folderBackend';

const mockTree = {
  files: new Map<string, Uint8Array>(),
  failWriteOf: null as string | null,
  failRenameOf: null as string | null,
  local: new Uint8Array([9, 9, 9]),
};

jest.mock('@/shared/debug/debug', () => {
  const noop = () => {};
  const logger = { log: noop, warn: noop, error: noop };
  return { debug: { ...logger, create: () => logger } };
});

jest.mock('@/shared/format/format', () => ({ safeGetTime: () => 0 }));
jest.mock('@/shared/native/pickDirectory', () => ({ pickDirectory: async () => null }));
jest.mock('@/features/settings/lib/autobackup/backupScopes', () => ({
  readBackupScopes: () => ({ activity: false, wellness: false }),
}));
jest.mock('@/shared/native/backupFolder', () => ({
  heldBackupFolder: () => 'content://tree',
  isSharedBackupFolder: () => false,
  isFolderUnavailableError: () => false,
  forgetBackupFolder: () => {},
  stopBackupFolder: () => {},
}));

jest.mock('expo-file-system', () => {
  class File {
    name: string;
    constructor(nameOrPath: string) {
      this.name = nameOrPath;
    }
    get size() {
      return mockTree.files.get(this.name)?.length ?? null;
    }
    async bytes() {
      return this.name === 'local' ? mockTree.local : (mockTree.files.get(this.name) ?? new Uint8Array());
    }
    write(b: Uint8Array) {
      if (mockTree.failWriteOf === this.name) {
        mockTree.files.set(this.name, b.slice(0, 1));
        throw new Error('write failed');
      }
      mockTree.files.set(this.name, b);
    }
    delete() {
      mockTree.files.delete(this.name);
    }
    rename(newName: string) {
      if (mockTree.failRenameOf === newName) throw new Error('rename refused');
      mockTree.files.set(newName, mockTree.files.get(this.name) ?? new Uint8Array());
      mockTree.files.delete(this.name);
      this.name = newName;
    }
  }
  class Directory {
    exists = true;
    list() {
      return [...mockTree.files.keys()].map((n) => new File(n));
    }
    createFile(name: string) {
      mockTree.files.set(name, new Uint8Array());
      return new File(name);
    }
  }
  return { File, Directory };
});

const bytesOf = (name: string) => mockTree.files.get(name);

beforeEach(() => {
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  mockTree.files = new Map([['pack-2019-06', new Uint8Array([1, 2, 3, 4])]]);
  mockTree.failWriteOf = null;
  mockTree.failRenameOf = null;
  mockTree.local = new Uint8Array([9, 9, 9]);
});

describe('replacing a pack in an Android folder', () => {
  it('keeps the earlier copy when the write of the new one throws', async () => {
    mockTree.failWriteOf = 'pack-2019-06.part';
    await expect(folderBackend.putObject!('pack-2019-06', 'local')).rejects.toThrow('write failed');
    expect(bytesOf('pack-2019-06')).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('keeps a readable copy when the process stops after the old one is set aside', async () => {
    mockTree.failRenameOf = 'pack-2019-06';
    await expect(folderBackend.putObject!('pack-2019-06', 'local')).rejects.toThrow();
    const survivors = [...mockTree.files.values()].map((b) => Array.from(b).join());
    expect(survivors).toEqual(expect.arrayContaining(['9,9,9']));
    expect(bytesOf('pack-2019-06') ?? bytesOf('pack-2019-06.prev')).toBeDefined();
  });

  it('leaves only the new bytes under the name when the replace finishes', async () => {
    await folderBackend.putObject!('pack-2019-06', 'local');
    expect(bytesOf('pack-2019-06')).toEqual(new Uint8Array([9, 9, 9]));
    expect([...mockTree.files.keys()]).toEqual(['pack-2019-06']);
  });

  it('puts back the earlier copy a stopped replace set aside', async () => {
    mockTree.files = new Map([['pack-2019-06.prev', new Uint8Array([1, 2, 3, 4])]]);
    mockTree.failWriteOf = 'pack-2019-06.part';
    await expect(folderBackend.putObject!('pack-2019-06', 'local')).rejects.toThrow();
    expect(bytesOf('pack-2019-06')).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('does not list a temporary name as an object', async () => {
    mockTree.files.set('pack-2019-06.part', new Uint8Array([7]));
    mockTree.files.set('pack-2019-06.prev', new Uint8Array([7]));
    const listed = await folderBackend.listObjects!('pack-');
    expect(listed.map((o) => o.name)).toEqual(['pack-2019-06']);
  });
});
