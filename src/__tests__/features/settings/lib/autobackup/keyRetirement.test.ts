/**
 * Scenario: the recovery key was changed, so each destination holds sealed
 * records and objects of the retired key beside the new key's.
 *
 * Expected behaviour: a destination loses everything of the retired key id,
 * and only that, once the new set is confirmed there. Another destination that
 * does not yet hold the new set keeps all of it. A removal cut short carries on
 * from what is left on the next run.
 */

import {
  removeRetiredKeySets,
  resetRetirementReads,
  retiredSealAt,
  type RetirementOptions,
} from '@/features/settings/lib/autobackup/keyRetirement';
import {
  base32Lower,
  readRetiredKeys,
  supersededOwed,
} from '@/features/settings/lib/autobackup/ridePacks';
import type { BackupBackend } from '@/features/settings/lib/autobackup/backends/types';
import { fromHex, toHex } from '@/shared/format/hex';
import { missingObjectFailure } from '@/features/settings/lib/autobackup/backends/errors';
import type { FfiSeal } from 'veloqrs';

const mockFiles = new Map<string, string>();
const mockSettings = new Map<string, string>();

jest.mock('@/shared/storage/cacheFiles', () => ({
  readBackCopyUri: async (name: string) => `file:///cache/${name}`,
}));
jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  deleteAsync: jest.fn(async (uri: string) => {
    mockFiles.delete(uri);
  }),
}));
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    settings: {
      getSetting: (key: string) => mockSettings.get(key) ?? null,
      setSetting: (key: string, value: string) => mockSettings.set(key, value),
      deleteSetting: (key: string) => mockSettings.delete(key),
    },
  })
);

const HELD = 'aabbccddeeff0011';
const RETIRED = '0102030405060708';
const OTHER = '1112131415161718';

const tokenOf = (keyId: string) => base32Lower(fromHex(keyId));
const packName = (keyId: string, month: string) => `veloq-pack-${tokenOf(keyId)}-${month}.sealed`;
const manifestName = (keyId: string) => `veloq-packs-${tokenOf(keyId)}.manifest.sealed`;
const wellnessName = (keyId: string) => `veloq-wellness-${tokenOf(keyId)}.sealed`;
const activityName = (keyId: string) => `veloq-activity-${tokenOf(keyId)}.sealed`;

interface Place {
  records: Map<string, string>;
  objects: Set<string>;
  deletes: string[];
  failDeletesAfter: number;
}

function place(): Place {
  return { records: new Map(), objects: new Set(), deletes: [], failDeletesAfter: Infinity };
}

function carrierOver(id: string, held: Place): BackupBackend {
  const spend = (what: string) => {
    if (held.deletes.length >= held.failDeletesAfter) throw new Error('the place went away');
    held.deletes.push(what);
  };
  return {
    id,
    takes: () => true,
    isAvailable: async () => true,
    putObject: async () => {},
    listBackups: async () =>
      [...held.records.keys()].map((name) => ({
        id: name,
        timestamp: '2026-12-01T00:00:00.000Z',
        sizeBytes: 1,
        appVersion: '',
        sealed: true,
      })),
    download: async (name: string, dest: string) => {
      mockFiles.set(dest, held.records.get(name) ?? '');
    },
    deleteBackup: async (name: string) => {
      spend(name);
      held.records.delete(name);
    },
    listObjects: async (prefix: string) =>
      [...held.objects].filter((n) => n.startsWith(prefix)).map((name) => ({ name, sizeBytes: 1 })),
    fetchObject: async (name: string, dest: string) => {
      if (!held.objects.has(name)) throw new Error(`${name} is not there`);
      mockFiles.set(dest.startsWith('file://') ? dest : `file://${dest}`, name);
    },
    deleteObject: async (name: string) => {
      spend(name);
      held.objects.delete(name);
    },
  } as unknown as BackupBackend;
}

/** A destination holding the retired key's set, an unrelated key's record, and the new key's. */
function withOldSet(held: Place, newSet: 'whole' | 'none') {
  held.records.set('veloq-2026-10-01-000000.sealed', RETIRED);
  held.records.set('veloq-2026-10-02-000000.sealed', OTHER);
  for (const month of ['2026-08', '2026-09', '2026-10']) held.objects.add(packName(RETIRED, month));
  held.objects.add(manifestName(RETIRED));
  held.objects.add(wellnessName(RETIRED));
  held.objects.add(activityName(RETIRED));
  if (newSet === 'whole') {
    held.records.set('veloq-2026-12-01-000000.sealed', HELD);
    held.objects.add(packName(HELD, '2026-10'));
    held.objects.add(manifestName(HELD));
    held.objects.add(wellnessName(HELD));
    held.objects.add(activityName(HELD));
  }
}

const removePlatformKey = jest.fn(async (_keyId: string) => true);
const retargeted = new Set<string>();

/** Ride keys each manifest name lists; a name absent from the map does not open. */
const manifests = new Map<string, string[]>();
/** Rides this phone no longer holds, and rides it owes or has lost the original of. */
const goneFromPhone = new Set<string>();
const heldBack = new Set<string>();
/** Key ids whose platform key this phone still holds. */
const platformKeys = new Set<string>();
/** Seals the app kept in its own keychain when a change retired their key, by key id. */
const keptSeals = new Map<string, FfiSeal>();
const keptSealDeps = {
  readRetiredSeal: async (keyId: string) => keptSeals.get(keyId),
  forgetRetiredSeals: async (stillRetired: (keyId: string) => boolean) => {
    for (const keyId of [...keptSeals.keys()]) if (!stillRetired(keyId)) keptSeals.delete(keyId);
  },
};

const platformKeyOf = (keyId: string) => fromHex(keyId.repeat(4));
const sealOf = (keyId: string) =>
  ({ keyId: fromHex(keyId).buffer, dek: new ArrayBuffer(32) }) as unknown as FfiSeal;
const rideHolds = jest.fn((keys: string[]) => ({
  gone: keys.filter((key) => goneFromPhone.has(key)),
  heldBack: keys.filter((key) => heldBack.has(key)),
}));

/** The content of a file the engine is handed, which it reads only by a plain path. */
function engineFile(path: string): string {
  if (path.startsWith('file://')) throw new Error(`No such file or directory: ${path}`);
  const content = mockFiles.get(`file://${path}`);
  if (content === undefined) throw new Error(`No such file or directory: ${path}`);
  return content;
}

const engine = {
  sealedKeyId: async (path: string) => fromHex(engineFile(path)).buffer as ArrayBuffer,
  readRecordSeal: async (path: string, _secret?: ArrayBuffer, platformKey?: ArrayBuffer) => {
    const keyId = engineFile(path);
    if (!platformKey || toHex(platformKey) !== toHex(platformKeyOf(keyId))) {
      throw new Error('the key opens nothing');
    }
    return sealOf(keyId);
  },
  readManifestRides: async (path: string, seal: FfiSeal) => {
    const name = engineFile(path);
    const rides = manifests.get(name);
    if (!rides || !name.includes(tokenOf(toHex(seal.keyId)))) {
      throw new Error('the manifest does not open');
    }
    return rides;
  },
  rideHolds,
};

function run(
  places: Record<string, Place>,
  options?: RetirementOptions,
  shape: (carrier: BackupBackend) => BackupBackend = (carrier) => carrier
) {
  return removeRetiredKeySets({
    heldKeyId: HELD,
    heldSeal: sealOf(HELD),
    carriers: Object.entries(places).map(([id, held]) => shape(carrierOver(id, held))),
    engine,
    readPlatformKey: async (keyId: string) =>
      platformKeys.has(keyId) ? platformKeyOf(keyId) : undefined,
    removePlatformKey,
    retargeted: (id: string) => retargeted.has(id),
    scopes: { activity: true, wellness: true },
    ...keptSealDeps,
    ...options,
  });
}

const left = (held: Place) => ({
  records: [...held.records.values()].sort(),
  objects: [...held.objects].filter((n) => n.includes(tokenOf(RETIRED))),
});

beforeEach(() => {
  resetRetirementReads();
  mockFiles.clear();
  mockSettings.clear();
  removePlatformKey.mockClear();
  retargeted.clear();
  manifests.clear();
  goneFromPhone.clear();
  heldBack.clear();
  platformKeys.clear();
  platformKeys.add(RETIRED);
  keptSeals.clear();
  rideHolds.mockClear();
  manifests.set(manifestName(RETIRED), ['ride-a', 'ride-b']);
  manifests.set(manifestName(HELD), ['ride-a', 'ride-b']);
  mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav', 'folder'] }));
});

describe('removing a retired key from the destinations', () => {
  it('clears the destination holding the new set and keeps the one that lacks a part of it', async () => {
    const dav = place();
    const folder = place();
    withOldSet(dav, 'whole');
    withOldSet(folder, 'whole');
    folder.objects.delete(manifestName(HELD));
    mockSettings.set(
      '__backup_owed_objects',
      JSON.stringify({ folder: { packs: [], manifest: manifestName(HELD) } })
    );

    await run({ dav, folder });

    expect(left(dav)).toEqual({ records: [HELD, OTHER].sort(), objects: [] });
    expect(left(folder).objects).toHaveLength(6);
    expect(left(folder).records).toEqual([HELD, OTHER, RETIRED].sort());
    expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['folder'] });
    expect(removePlatformKey).not.toHaveBeenCalled();

    mockSettings.set('__backup_owed_objects', '');
    folder.objects.add(manifestName(HELD));
    await run({ dav, folder });

    expect(left(folder)).toEqual({ records: [HELD, OTHER].sort(), objects: [] });
    expect(readRetiredKeys(null)).toEqual({});
    expect(removePlatformKey).toHaveBeenCalledWith(RETIRED);
  });

  it('clears a destination past a listed record the server no longer holds', async () => {
    const dav = place();
    withOldSet(dav, 'whole');
    const ghost = 'veloq-2026-09-01-000000.sealed';
    dav.records.set(ghost, RETIRED);
    mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));

    await run({ dav }, undefined, (carrier) => ({
      ...carrier,
      download: async (name: string, dest: string) => {
        if (name === ghost) throw missingObjectFailure('Download', name);
        return carrier.download(name, dest);
      },
    }));

    expect(dav.objects.has(manifestName(RETIRED))).toBe(false);
    expect(readRetiredKeys(null)).toEqual({});
    expect(removePlatformKey).toHaveBeenCalledWith(RETIRED);
  });

  it('keeps a destination when a record fails to download for another reason', async () => {
    const dav = place();
    withOldSet(dav, 'whole');
    mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));

    await run({ dav }, undefined, (carrier) => ({
      ...carrier,
      download: async () => {
        throw new Error('the connection dropped');
      },
    })).catch(() => {});

    expect(dav.deletes).toEqual([]);
    expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['dav'] });
  });

  it('removes nothing from a destination that holds no record under the held key', async () => {
    const dav = place();
    withOldSet(dav, 'none');
    mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));

    await run({ dav });

    expect(dav.deletes).toEqual([]);
    expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['dav'] });
  });

  it('carries on from what is left after a removal cut short', async () => {
    const dav = place();
    withOldSet(dav, 'whole');
    mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));
    dav.failDeletesAfter = 2;

    await run({ dav });

    expect(dav.deletes).toHaveLength(2);
    expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['dav'] });
    expect(removePlatformKey).not.toHaveBeenCalled();

    dav.failDeletesAfter = Infinity;
    await run({ dav });

    expect(left(dav)).toEqual({ records: [HELD, OTHER].sort(), objects: [] });
    expect(readRetiredKeys(null)).toEqual({});
    expect(removePlatformKey).toHaveBeenCalledWith(RETIRED);
  });

  it('keeps a destination whose setup is unread on the record, and the platform key that opens its copies', async () => {
    const dav = place();
    withOldSet(dav, 'whole');
    mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));

    await run({ dav }, undefined, (carrier) => ({
      ...carrier,
      isAvailable: async () => false,
      unread: () => true,
    }));

    expect(dav.deletes).toEqual([]);
    expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['dav'] });
    expect(removePlatformKey).not.toHaveBeenCalled();

    await run({ dav });

    expect(readRetiredKeys(null)).toEqual({});
    expect(removePlatformKey).toHaveBeenCalledWith(RETIRED);
  });

  it('strikes a destination retargeted since the change without deleting there', async () => {
    const dav = place();
    withOldSet(dav, 'whole');
    mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));
    retargeted.add('dav');

    await run({ dav });

    expect(dav.deletes).toEqual([]);
    expect(readRetiredKeys(null)).toEqual({});
    expect(removePlatformKey).toHaveBeenCalledWith(RETIRED);
  });

  describe('while the old manifest names an activity the new set does not cover', () => {
    async function runOnWhole() {
      const dav = place();
      withOldSet(dav, 'whole');
      mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));
      await run({ dav });
      return dav;
    }

    it('leaves the destination untouched when the new manifest lacks an old activity this phone holds', async () => {
      manifests.set(manifestName(HELD), ['ride-a']);

      const dav = await runOnWhole();

      expect(dav.deletes).toEqual([]);
      expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['dav'] });
      expect(removePlatformKey).not.toHaveBeenCalled();
    });

    it('clears it when the missing activity was deleted on this phone', async () => {
      manifests.set(manifestName(HELD), ['ride-a']);
      goneFromPhone.add('ride-b');

      const dav = await runOnWhole();

      expect(left(dav).objects).toEqual([]);
      expect(readRetiredKeys(null)).toEqual({});
    });

    it('holds while an old-set activity is owing or has lost its original, even when the new set lists it', async () => {
      heldBack.add('ride-a');

      const dav = await runOnWhole();

      expect(dav.deletes).toEqual([]);
      expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['dav'] });
    });

    it('holds when the old manifest cannot be read', async () => {
      manifests.delete(manifestName(RETIRED));

      const dav = await runOnWhole();

      expect(dav.deletes).toEqual([]);
      expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['dav'] });
    });

    it('holds when the new manifest cannot be read', async () => {
      manifests.delete(manifestName(HELD));

      const dav = await runOnWhole();

      expect(dav.deletes).toEqual([]);
    });

    it('holds when this phone no longer holds the platform key that opens the old manifest', async () => {
      platformKeys.delete(RETIRED);

      const dav = await runOnWhole();

      expect(dav.deletes).toEqual([]);
      expect(readRetiredKeys(null)).toEqual({ [RETIRED]: ['dav'] });
    });

    it('clears the destination with the seal kept at the change when no platform key was ever held', async () => {
      platformKeys.delete(RETIRED);
      keptSeals.set(RETIRED, sealOf(RETIRED));
      keptSeals.set(OTHER, sealOf(OTHER));

      const dav = await runOnWhole();

      expect(left(dav)).toEqual({ records: [HELD, OTHER].sort(), objects: [] });
      expect(readRetiredKeys(null)).toEqual({});
      expect([...keptSeals.keys()]).toEqual([]);
    });

    it('asks the phone once where every old-set activity stands', async () => {
      manifests.set(manifestName(RETIRED), ['ride-a', 'ride-b', 'ride-a']);

      await runOnWhole();

      expect(rideHolds).toHaveBeenCalledTimes(1);
      expect([...rideHolds.mock.calls[0][0]].sort()).toEqual(['ride-a', 'ride-b']);
    });
  });
  describe('naming what holds a destination, and acting on it', () => {
    async function holdWithTwoMissing(options?: RetirementOptions) {
      const dav = place();
      withOldSet(dav, 'whole');
      mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));
      manifests.set(manifestName(RETIRED), ['ride-a', 'ride-b', 'ride-c']);
      manifests.set(manifestName(HELD), ['ride-a']);
      const report = await run({ dav }, options);
      return { dav, report };
    }

    it('reports how many activities hold a destination', async () => {
      const { report } = await holdWithTwoMissing();

      expect(report.holds).toEqual([
        { keyId: RETIRED, destination: 'dav', reason: 'missing', count: 2 },
      ]);
    });

    it('reads each record and manifest once while the destination stays held', async () => {
      const dav = place();
      withOldSet(dav, 'whole');
      dav.records.set('veloq-2026-10-03-000000.sealed', RETIRED);
      mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));
      manifests.set(manifestName(RETIRED), ['ride-a', 'ride-b']);
      manifests.set(manifestName(HELD), ['ride-a']);
      const carrier = carrierOver('dav', dav);
      const download = jest.spyOn(carrier, 'download');
      const fetchObject = jest.spyOn(carrier, 'fetchObject');
      const again = () =>
        removeRetiredKeySets({
          heldKeyId: HELD,
          heldSeal: sealOf(HELD),
          carriers: [carrier],
          engine,
          readPlatformKey: async (keyId: string) =>
            platformKeys.has(keyId) ? platformKeyOf(keyId) : undefined,
          removePlatformKey,
          retargeted: () => false,
          scopes: { activity: true, wellness: true },
          ...keptSealDeps,
        });

      const first = await again();
      const downloaded = download.mock.calls.length;
      const fetched = fetchObject.mock.calls.length;
      const second = await again();

      expect(downloaded).toBe(dav.records.size);
      expect(second.holds).toEqual(first.holds);
      expect(second.holds).toEqual([
        { keyId: RETIRED, destination: 'dav', reason: 'missing', count: 1 },
      ]);
      expect(download.mock.calls.length).toBe(downloaded);
      expect(fetchObject.mock.calls.length).toBe(fetched);
    });

    it('still sees an activity that became owing between two held passes', async () => {
      const first = await holdWithTwoMissing();
      expect(first.report.holds[0].reason).toBe('missing');
      heldBack.add('ride-b');

      const second = await run({ dav: first.dav });

      expect(second.holds[0]).toMatchObject({ reason: 'owing' });
    });

    it('reports an unreadable manifest and an owing activity as their own reasons', async () => {
      platformKeys.delete(RETIRED);
      const first = await holdWithTwoMissing();
      expect(first.report.holds.map((h) => h.reason)).toEqual(['unreadable']);

      platformKeys.add(RETIRED);
      heldBack.add('ride-a');
      const second = await holdWithTwoMissing();
      expect(second.report.holds).toEqual([
        { keyId: RETIRED, destination: 'dav', reason: 'owing', count: 1 },
      ]);
    });

    it('reports nothing for a destination that is cleared', async () => {
      const dav = place();
      withOldSet(dav, 'whole');
      mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));

      expect((await run({ dav })).holds).toEqual([]);
    });

    it('removes the old set where the athlete chose Delete anyway, and only there', async () => {
      const { dav, report } = await holdWithTwoMissing({
        deleteAnyway: [{ keyId: RETIRED, destination: 'dav' }],
      });

      expect(left(dav)).toEqual({ records: [HELD, OTHER].sort(), objects: [] });
      expect(report.holds).toEqual([]);
      expect(readRetiredKeys(null)).toEqual({});
    });

    it('does not delete anyway where the new set is not confirmed', async () => {
      const dav = place();
      withOldSet(dav, 'none');
      mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));

      await run({ dav }, { deleteAnyway: [{ keyId: RETIRED, destination: 'dav' }] });

      expect(dav.deletes).toEqual([]);
    });
  });

  describe('objects the new run supersedes', () => {
    const stale = packName(HELD, '2026-07');

    it('deletes a superseded name at a confirmed destination and keeps it at one that is not', async () => {
      const dav = place();
      const folder = place();
      withOldSet(dav, 'whole');
      withOldSet(folder, 'whole');
      dav.objects.add(stale);
      folder.objects.add(stale);
      folder.objects.delete(manifestName(HELD));
      mockSettings.set(
        '__backup_owed_objects',
        JSON.stringify({ folder: { packs: [], manifest: manifestName(HELD) } })
      );
      mockSettings.set('__backup_retired_keys', '');

      await run({ dav, folder }, { superseded: [stale] });

      expect(dav.objects.has(stale)).toBe(false);
      expect(folder.objects.has(stale)).toBe(true);
    });

    it('deletes a name an earlier run recorded, which this run is not told of, and strikes it', async () => {
      const dav = place();
      withOldSet(dav, 'whole');
      dav.objects.add(stale);
      mockSettings.set('__backup_retired_keys', '');
      mockSettings.set('__backup_superseded_objects', JSON.stringify({ dav: [stale] }));

      await run({ dav });

      expect(dav.objects.has(stale)).toBe(false);
      expect(supersededOwed('dav')).toEqual([]);
    });

    it('keeps a recorded name where the destination still owes objects', async () => {
      const dav = place();
      withOldSet(dav, 'whole');
      dav.objects.add(stale);
      mockSettings.set('__backup_retired_keys', '');
      mockSettings.set(
        '__backup_owed_objects',
        JSON.stringify({ dav: { packs: [], manifest: manifestName(HELD) } })
      );
      mockSettings.set('__backup_superseded_objects', JSON.stringify({ dav: [stale] }));

      await run({ dav });

      expect(dav.objects.has(stale)).toBe(true);
      expect(supersededOwed('dav')).toEqual([stale]);
    });

    it('keeps a retired key pack named as superseded at a destination the check holds', async () => {
      const dav = place();
      withOldSet(dav, 'whole');
      mockSettings.set('__backup_retired_keys', JSON.stringify({ [RETIRED]: ['dav'] }));
      manifests.set(manifestName(RETIRED), ['ride-a', 'ride-b', 'ride-c']);
      manifests.set(manifestName(HELD), ['ride-a']);
      const oldPack = packName(RETIRED, '2026-08');

      const report = await run({ dav }, { superseded: [oldPack] });

      expect(report.holds).toHaveLength(1);
      expect(dav.objects.has(oldPack)).toBe(true);
    });

    it('keeps a retired key pack named as superseded even where nothing holds it', async () => {
      const dav = place();
      withOldSet(dav, 'whole');
      mockSettings.set('__backup_retired_keys', '');
      const oldPack = packName(RETIRED, '2026-08');

      await run({ dav }, { superseded: [oldPack, stale] });

      expect(dav.objects.has(oldPack)).toBe(true);
      expect(dav.objects.has(stale)).toBe(false);
    });
  });
});

describe('opening the retired key at one destination', () => {
  const depsFor = (places: Record<string, Place>) => ({
    heldKeyId: HELD,
    heldSeal: sealOf(HELD),
    carriers: Object.entries(places).map(([id, held]) => carrierOver(id, held)) as never,
    engine,
    readPlatformKey: async (keyId: string) =>
      platformKeys.has(keyId) ? platformKeyOf(keyId) : undefined,
    removePlatformKey,
    retargeted: () => false,
    scopes: { activity: true, wellness: true },
    ...keptSealDeps,
  });

  it('gives the seal a record of the retired key opens there, and nothing where none is held', async () => {
    const dav = place();
    const folder = place();
    withOldSet(dav, 'whole');
    folder.records.set('veloq-2026-12-01-000000.sealed', HELD);

    const seal = await retiredSealAt(depsFor({ dav, folder }), RETIRED, 'dav');

    expect(toHex(seal!.keyId)).toBe(RETIRED);
    expect(await retiredSealAt(depsFor({ dav, folder }), RETIRED, 'folder')).toBeNull();
  });

  it('gives nothing when this phone no longer holds the platform key', async () => {
    const dav = place();
    withOldSet(dav, 'whole');
    platformKeys.delete(RETIRED);

    expect(await retiredSealAt(depsFor({ dav }), RETIRED, 'dav')).toBeNull();
  });
});
