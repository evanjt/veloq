/**
 * Scenario: a carrier's putObject resolves but the carrier stored fewer bytes
 * than were sent.
 *
 * Expected behaviour: the object stays owed to that carrier, its staged file
 * stays, the engine is not told the carrier holds the pack, and a carrier that
 * kept the bytes whole is marked; once the bytes are whole, the next run clears
 * the owed entry.
 */

import {
  carryOwedObjects,
  getRidePackProgress,
  requestRidePackStop,
  ridePackStopRequested,
  beginRidePackRun,
  subscribeRidePackProgress,
  carryStagedPacks,
  dropOwedUnderKey,
  forgetOwedObjectsOutside,
  readRetiredKeys,
  retireBackupKey,
  chooseDeleteAnyway,
  dropRetiredKey,
  readDeleteAnyway,
  readRetirementHolds,
  strikeRetiredDestination,
  writeRetirementHolds,
} from '@/features/settings/lib/autobackup/ridePacks';
import type { BackupBackend } from '@/features/settings/lib/autobackup/backends/types';

const PACK = 'veloq-pack-k-2026-11.sealed';
const MANIFEST = 'veloq-manifest.sealed';
const DIR = 'file:///docs/veloq-ride-packs/';
/** The magic a sealed container opens with, so a staged file reads as sealed. */
const SEALED = 'VQSEALED';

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
  readAsStringAsync: jest.fn(
    async (uri: string, options: { position?: number; length?: number }) => {
      const start = options.position ?? 0;
      const bytes = (mockFiles.get(uri) ?? '').slice(start, start + (options.length ?? Infinity));
      return Buffer.from(bytes, 'latin1').toString('base64');
    }
  ),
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
  mockFiles.set(`${DIR}${PACK}`, `${SEALED}pack-bytes-0123456789`);
  mockFiles.set(`${DIR}${MANIFEST}`, `${SEALED}manifest-bytes`);
});

describe('carrying staged packs', () => {
  it('refuses a staged pack that is not a sealed container, and sends it to no carrier', async () => {
    mockFiles.set(`${DIR}${PACK}`, 'PK\u0003\u0004plain-zip-bytes');
    const put = jest.fn();
    const held = { ...carrier('held', { fraction: 1 }), putObject: put } as BackupBackend;
    await carryStagedPacks(stage, {} as never, [held], [], () => true);

    expect(put).not.toHaveBeenCalled();
    expect(mockMarkPackCarried).not.toHaveBeenCalled();
    expect(mockFiles.has(`${DIR}${PACK}`)).toBe(true);
    const owed = JSON.parse(mockSettings.get('__backup_owed_objects') ?? '{}');
    expect(owed.held).toEqual({ packs: [PACK], manifest: MANIFEST });
  });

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

  it('sends a month only to the carriers the run names as lacking it', async () => {
    const holds = carrier('holds', { fraction: 1 });
    const repointed = carrier('repointed', { fraction: 1 });
    const putHolds = jest.fn();
    holds.putObject = putHolds;
    const restage = async () => ({
      staged: [{ name: PACK, onlyFor: ['repointed'] }, { name: MANIFEST }],
    });
    await carryStagedPacks(restage, {} as never, [holds, repointed], ['away'], () => true);

    expect(putHolds).not.toHaveBeenCalledWith(PACK, expect.anything());
    expect(putHolds).toHaveBeenCalledWith(MANIFEST, expect.anything());
    expect(mockMarkPackCarried).toHaveBeenCalledWith(PACK, ['repointed'], []);
    const owed = JSON.parse(mockSettings.get('__backup_owed_objects') ?? '{}');
    expect(owed.away?.packs ?? []).toEqual([]);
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

describe('objects owed to a destination that was removed', () => {
  it('drops them and the staged files nothing else is owed', async () => {
    mockSettings.set(
      '__backup_owed_objects',
      JSON.stringify({ gone: { packs: [PACK], manifest: MANIFEST } })
    );
    mockFiles.set(`${DIR}${PACK}`, 'x');
    await forgetOwedObjectsOutside({ activity: true, wellness: true }, [
      carrier('dav', { fraction: 1 }),
    ]);
    expect(mockSettings.get('__backup_owed_objects') ?? '').toBe('');
    expect(mockFiles.has(`${DIR}${PACK}`)).toBe(false);
  });
});

describe('dropping what a retired key sealed', () => {
  const OLD_PACK = 'veloq-pack-aebagbafaydqq-2026-11.sealed';
  const OLD_MANIFEST = 'veloq-packs-aebagbafaydqq.manifest.sealed';
  const NEW_PACK = 'veloq-pack-zzzzzzzzzzzzz-2026-11.sealed';

  it('leaves no object named for the old key owed or staged, and keeps the rest', async () => {
    mockSettings.set(
      '__backup_owed_objects',
      JSON.stringify({
        dav: { packs: [OLD_PACK, NEW_PACK], manifest: OLD_MANIFEST },
        folder: { packs: [OLD_PACK], manifest: null },
      })
    );
    for (const name of [OLD_PACK, OLD_MANIFEST, NEW_PACK]) mockFiles.set(`${DIR}${name}`, 'x');

    await dropOwedUnderKey('0102030405060708');

    const owed = JSON.parse(mockSettings.get('__backup_owed_objects') ?? '{}');
    expect(owed).toEqual({ dav: { packs: [NEW_PACK], manifest: null } });
    expect(mockFiles.has(`${DIR}${OLD_PACK}`)).toBe(false);
    expect(mockFiles.has(`${DIR}${OLD_MANIFEST}`)).toBe(false);
    expect(mockFiles.has(`${DIR}${NEW_PACK}`)).toBe(true);
  });

  it('changes nothing when nothing is owed under the key', async () => {
    mockSettings.set(
      '__backup_owed_objects',
      JSON.stringify({ dav: { packs: [NEW_PACK], manifest: null } })
    );
    await dropOwedUnderKey('0102030405060708');
    expect(JSON.parse(mockSettings.get('__backup_owed_objects')!)).toEqual({
      dav: { packs: [NEW_PACK], manifest: null },
    });
  });
});

describe('retired keys', () => {
  const available = (id: string, up = true) =>
    ({ ...carrier(id, { fraction: 1 }), isAvailable: async () => up }) as BackupBackend;

  it('records the old key id with every destination set up, and drops what it owed', async () => {
    mockSettings.set(
      '__backup_owed_objects',
      JSON.stringify({
        dav: { packs: ['veloq-pack-aebagbafaydqq-2026-11.sealed'], manifest: null },
      })
    );
    await retireBackupKey('0102030405060708', [available('dav'), available('folder', false)]);
    expect(readRetiredKeys(null)).toEqual({ '0102030405060708': ['dav'] });
    expect(mockSettings.get('__backup_owed_objects')).toBe('');
  });

  it('records a destination whose setup is still unread, since it may hold copies', async () => {
    const unread = {
      ...carrier('dav', { fraction: 1 }),
      isAvailable: async () => false,
      unread: () => true,
    } as BackupBackend;
    await retireBackupKey('0102030405060708', [unread]);
    expect(readRetiredKeys(null)).toEqual({ '0102030405060708': ['dav'] });
  });

  it('keeps both ids when a second change comes before the first is settled', async () => {
    await retireBackupKey('aa', [available('dav')]);
    await retireBackupKey('bb', [available('dav')]);
    expect(Object.keys(readRetiredKeys('cc')).sort()).toEqual(['aa', 'bb']);
  });

  it('drops an id equal to the held key id, which a kill between the writes left', async () => {
    await retireBackupKey('aa', [available('dav')]);
    await retireBackupKey('bb', [available('dav')]);
    expect(readRetiredKeys('bb')).toEqual({ aa: ['dav'] });
    expect(readRetiredKeys(null)).toEqual({ aa: ['dav'] });
  });
});

describe('what a retired key still holds', () => {
  const hold = { keyId: 'aa', destination: 'dav', reason: 'missing', count: 3 } as const;

  it('keeps the held destinations until the destination leaves the retired record', () => {
    mockSettings.set('__backup_retired_keys', JSON.stringify({ aa: ['dav', 'folder'] }));
    writeRetirementHolds([hold]);
    expect(readRetirementHolds()).toEqual([hold]);

    strikeRetiredDestination('aa', 'dav');

    expect(readRetirementHolds()).toEqual([]);
  });

  it('keeps a Delete anyway choice once, and forgets it with its destination', () => {
    mockSettings.set('__backup_retired_keys', JSON.stringify({ aa: ['dav'] }));
    chooseDeleteAnyway('aa', 'dav');
    chooseDeleteAnyway('aa', 'dav');
    expect(readDeleteAnyway()).toEqual([{ keyId: 'aa', destination: 'dav' }]);

    dropRetiredKey('aa');

    expect(readDeleteAnyway()).toEqual([]);
  });

  it('reads nothing from a damaged record', () => {
    mockSettings.set('__backup_delete_anyway', '{not json');
    mockSettings.set('__backup_retirement_holds', '[1]');
    expect(readDeleteAnyway()).toEqual([]);
    expect(readRetirementHolds()).toEqual([]);
  });
});

describe('a key change while months upload', () => {
  const OLD = (m: string) => `veloq-pack-aebagbafaydqq-${m}.sealed`;
  const OLD_MANIFEST = 'veloq-packs-aebagbafaydqq.manifest.sealed';
  const stageOld = async () => ({
    staged: [OLD('m1'), OLD('m2'), OLD_MANIFEST].map((name) => ({ name })),
  });

  beforeEach(() => {
    for (const name of [OLD('m1'), OLD('m2'), OLD_MANIFEST]) {
      mockFiles.set(`${DIR}${name}`, `${SEALED}bytes-${name}`);
    }
  });

  async function retireWhileFirstPutIsHeld(fail: boolean) {
    let current = true;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const base = carrier('dav', { fraction: 1 });
    const slow = {
      ...base,
      isAvailable: async () => true,
      putObject: async (name: string, path: string) => {
        await gate;
        if (fail) throw new Error('refused');
        await base.putObject!(name, path);
      },
    } as BackupBackend;
    const run = carryStagedPacks(stageOld, {} as never, [slow], [], () => current);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await retireBackupKey('0102030405060708', [slow]);
    current = false;
    release();
    await run;
  }

  it.each([false, true])(
    'writes no retired-key name back to the ledger when the put in hand fails: %s',
    async (fail) => {
      await retireWhileFirstPutIsHeld(fail);
      expect(mockSettings.get('__backup_owed_objects') ?? '').toBe('');
    }
  );

  it('drops owed names under a retired key before planning', async () => {
    mockSettings.set('__backup_retired_keys', JSON.stringify({ '0102030405060708': ['dav'] }));
    mockSettings.set(
      '__backup_owed_objects',
      JSON.stringify({ dav: { packs: [OLD('m1')], manifest: null } })
    );
    const base = carrier('dav', { fraction: 1 });
    const put = jest.fn(base.putObject);
    const dav = { ...base, putObject: put } as BackupBackend;
    const failures = await carryStagedPacks(
      async () => ({ staged: [{ name: PACK }, { name: MANIFEST }] }),
      {} as never,
      [dav],
      [],
      () => true
    );
    expect(failures).toEqual({});
    expect(put).not.toHaveBeenCalledWith(OLD('m1'), expect.anything());
    expect(mockSettings.get('__backup_owed_objects') ?? '').toBe('');
  });
});

describe('stopping a run that is carrying months', () => {
  const months = ['m1', 'm2', 'm3'].map((m) => `veloq-pack-k-${m}.sealed`);
  const stageMonths = async () => ({
    staged: [...months, MANIFEST].map((name) => ({ name })),
  });

  beforeEach(() => {
    for (const name of months) mockFiles.set(`${DIR}${name}`, `${SEALED}bytes-${name}`);
  });

  it('sends no month after the stop and leaves the rest owed', async () => {
    const sent: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const base = carrier('slow', { fraction: 1 });
    const slow = {
      ...base,
      putObject: async (name: string, path: string) => {
        sent.push(name);
        if (sent.length === 2) await gate;
        await base.putObject!(name, path);
      },
    } as BackupBackend;
    const run = carryStagedPacks(stageMonths, {} as never, [slow], [], () => true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toHaveLength(2);

    expect(requestRidePackStop()).toBe(true);
    release();
    await run;

    expect(sent).toHaveLength(2);
    const owed = JSON.parse(mockSettings.get('__backup_owed_objects') ?? '{}');
    expect(owed.slow).toEqual({ packs: [months[2]], manifest: MANIFEST });
  });

  it('leaves the stop flag set after a stopped pass until the next run begins', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const base = carrier('slow', { fraction: 1 });
    const slow = {
      ...base,
      putObject: async (name: string, path: string) => {
        await gate;
        await base.putObject!(name, path);
      },
    } as BackupBackend;
    const run = carryStagedPacks(stageMonths, {} as never, [slow], [], () => true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requestRidePackStop()).toBe(true);
    release();
    await run;
    expect(ridePackStopRequested()).toBe(true);

    beginRidePackRun();

    expect(ridePackStopRequested()).toBe(false);
  });

  it('does not carry a stop over into the next run', async () => {
    requestRidePackStop();
    const sent: string[] = [];
    const base = carrier('quick', { fraction: 1 });
    const quick = {
      ...base,
      putObject: async (name: string, path: string) => {
        sent.push(name);
        await base.putObject!(name, path);
      },
    } as BackupBackend;
    await carryStagedPacks(stageMonths, {} as never, [quick], [], () => true);
    expect(sent).toHaveLength(4);
  });

  it('tells a subscriber the count after each month lands', async () => {
    const seen: string[] = [];
    const off = subscribeRidePackProgress(() => {
      const p = getRidePackProgress();
      seen.push(p ? `${p.done}/${p.total}` : 'none');
    });
    await carryStagedPacks(
      stageMonths,
      {} as never,
      [carrier('c', { fraction: 1 })],
      [],
      () => true
    );
    off();
    expect(seen).toEqual(['0/3', '1/3', '2/3', '3/3', 'none']);
  });
});
