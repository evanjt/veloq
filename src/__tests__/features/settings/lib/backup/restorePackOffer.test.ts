/**
 * Scenario: a sealed record restored from a carrier that also holds a manifest and two month packs.
 *
 * Expected behaviour: the record's key is opened (platform key first), the offer carries the
 * manifest's ride count and size before any pack moves, accepting fetches each pack and hands the
 * engine each once, and a carrier that cannot be reached leaves the offer owed, to be run when it
 * answers again. An activity object the carrier did not answer for keeps the offer owed though
 * every month landed. A plain record offers nothing.
 */

import {
  acceptPackOffer,
  declineHeldPacks,
  offerRestoredPacks,
  resumeOwedPackOffer,
  type PackOfferEngine,
} from '@/features/settings/lib/backup/restorePackOffer';
import { settings } from 'veloqrs';
import { queryClient } from '@/shared/query/QueryProvider';
import type { StagedFiles } from '@/features/settings/lib/backup/packRestore';
import type { OwedPackLedger } from '@/features/settings/lib/backup/owedPackLedger';

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  deleteAsync: jest.fn(),
}));
jest.mock('@/shared/query/QueryProvider', () => ({
  queryClient: { invalidateQueries: jest.fn(async () => {}) },
}));
jest.mock('@/features/settings/lib/backup/backupKey', () => ({ backupKey: {} }));
jest.mock('@/shared/storage/cacheFiles', () => ({ restoreCopyUri: jest.fn() }));

const SEAL = { keyId: new ArrayBuffer(8) } as never;
const SEAL_KEY_ID = '0000000000000000';
const MANIFEST = 'veloq-packs-key.manifest.sealed';
const OFFER = {
  rides: 3,
  bytes: 3000,
  packs: [
    { name: 'p-2024-02.sealed', month: '2024-02', bytes: 1000, rides: 1 },
    { name: 'p-2024-01.sealed', month: '2024-01', bytes: 2000, rides: 2 },
  ],
};

const files: StagedFiles = {
  uri: async (name) => `file:///stage/${name}`,
  remove: async () => {},
};

function engine(keyId: ArrayBuffer | null = new ArrayBuffer(8)) {
  const imported: string[] = [];
  const opened: string[] = [];
  const e: PackOfferEngine = {
    sealedKeyId: async () => keyId ?? undefined,
    readRecordSeal: async (_p, secret, key) => {
      if (!secret && !key) throw new Error('This backup is sealed and needs its secret');
      opened.push(key ? 'platform' : 'secret');
      return SEAL;
    },
    packManifestName: () => MANIFEST,
    packNamePrefix: () => 'veloq-pack-key-',
    packOfferFromListing: () => OFFER,
    wellnessObjectName: () => 'veloq-wellness-key.sealed',
    importWellness: async () => 0,
    importActivityObject: async () => 0,
    readPackOffer: async () => OFFER,
    importPack: async (path) => {
      imported.push(path);
      return { stored: 1, skipped: 0, refused: 0 };
    },
  };
  return { e, imported, opened };
}

function carrier(down = false) {
  const fetched: string[] = [];
  return {
    fetched,
    id: 'webdav',
    listObjects: async () => {
      if (down) throw new Error('offline');
      return [{ name: MANIFEST, sizeBytes: 1 }];
    },
    fetchObject: async (name: string) => {
      if (down) throw new Error('offline');
      fetched.push(name);
    },
    download: async () => {},
  };
}

function store(): OwedPackLedger & { value: unknown } {
  const s = {
    value: null as unknown,
    read: () => s.value as never,
    write: (v: unknown) => {
      s.value = v;
    },
  };
  return s as never;
}

const dismissedPrompt = {
  openWithRecoveryKey: async () => {
    throw new Error('the recovery key was not given');
  },
};

const platform = {
  open: async <T>(_id: string, o: { withPlatformKey: (k: Uint8Array) => Promise<T> }) =>
    o.withPlatformKey(new Uint8Array(32)),
};

const noPlatformKey = {
  open: async <T>(_id: string, o: { withRecoveryKey: () => Promise<T> }) => o.withRecoveryKey(),
};
const typedRecoveryKey = {
  openWithRecoveryKey: async <T>(_id: string, open: (secret: ArrayBuffer) => Promise<T>) =>
    open(new TextEncoder().encode('abcd-efgh').buffer as ArrayBuffer),
};

describe('offerRestoredPacks', () => {
  it('offers the packs from a fresh install that holds only the typed recovery key', async () => {
    const { e, opened } = engine();
    const result = await offerRestoredPacks({
      engine: e,
      carrier: carrier(),
      entryId: 'rec.sealed',
      recordPath: '/r',
      files,
      platformKey: noPlatformKey,
      recoveryKey: typedRecoveryKey,
      owed: store(),
    });
    expect(result?.offer.rides).toBe(3);
    expect(opened).toEqual(['secret']);
  });

  it('shows the ride count and size, with nothing fetched but the manifest', async () => {
    const { e, imported, opened } = engine();
    const c = carrier();
    const result = await offerRestoredPacks({
      engine: e,
      carrier: c,
      entryId: 'rec.sealed',
      recordPath: '/r',
      files,
      platformKey: platform,
      owed: store(),
    });
    expect(result?.offer.rides).toBe(3);
    expect(result?.offer.bytes).toBe(3000);
    expect(opened).toEqual(['platform']);
    expect(c.fetched).toEqual([MANIFEST]);
    expect(imported).toEqual([]);
  });

  it('offers nothing for a plain record', async () => {
    const { e } = engine(null);
    expect(
      await offerRestoredPacks({
        engine: e,
        carrier: carrier(),
        entryId: 'rec.zip',
        recordPath: '/r',
        files,
        platformKey: platform,
        owed: store(),
      })
    ).toBeNull();
  });

  it('leaves the offer owed when the carrier cannot be reached', async () => {
    const { e } = engine();
    const owed = store();
    const result = await offerRestoredPacks({
      engine: e,
      carrier: carrier(true),
      entryId: 'rec.sealed',
      recordPath: '/r',
      files,
      platformKey: platform,
      owed,
    });
    expect(result).toBeNull();
    expect(owed.value).toEqual({ carrierId: 'webdav', entryId: 'rec.sealed', consented: false });
  });
});

it('owes the offer when the key prompt is dismissed beside a restored record', async () => {
  const { e } = engine();
  const owed = store();
  const result = await offerRestoredPacks({
    engine: e,
    carrier: carrier(),
    entryId: 'rec.sealed',
    recordPath: '/r',
    files,
    platformKey: noPlatformKey,
    recoveryKey: dismissedPrompt,
    owed,
  });
  expect(result).toBeNull();
  expect(owed.value).toEqual({ carrierId: 'webdav', entryId: 'rec.sealed', consented: false });
});

function gatedFetch(c: ReturnType<typeof carrier>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  c.fetchObject = async (name: string) => {
    await gate;
    c.fetched.push(name);
  };
  return release;
}

describe('acceptPackOffer', () => {
  it('stops at the next pack and writes nothing owed once the library is wiped under the run', async () => {
    const { e, imported } = engine();
    const owed = store();
    const c = carrier();
    let install = 1;
    (settings.engineInstall as jest.Mock).mockImplementation(() => install);
    e.importPack = async (path) => {
      imported.push(path);
      install += 1;
      owed.write(null);
      return { stored: 1, skipped: 0, refused: 0 };
    };
    const summary = await acceptPackOffer({
      engine: e,
      carrier: c,
      entryId: 'rec.sealed',
      pending: { seal: SEAL, offer: OFFER },
      files,
      owed,
    });
    (settings.engineInstall as jest.Mock).mockReset();
    expect(imported).toHaveLength(1);
    expect(c.fetched).toEqual([MANIFEST, 'p-2024-02.sealed']);
    expect(summary.wellness).toBe('owed');
    expect(owed.value).toBeNull();
  });

  it('writes the consented owed offer before the first fetch returns', async () => {
    const { e } = engine();
    const owed = store();
    const c = carrier();
    const release = gatedFetch(c);
    const run = acceptPackOffer({
      engine: e,
      carrier: c,
      entryId: 'rec.sealed',
      pending: { seal: SEAL, offer: OFFER },
      files,
      owed,
    });
    expect(owed.value).toEqual({
      carrierId: 'webdav',
      entryId: 'rec.sealed',
      consented: true,
      keyId: SEAL_KEY_ID,
    });
    release();
    await run;
    expect(owed.value).toBeNull();
  });

  it('shares one run between two callers accepting the same offer', async () => {
    const { e, imported } = engine();
    const owed = store();
    const c = carrier();
    const release = gatedFetch(c);
    const args = {
      engine: e,
      carrier: c,
      entryId: 'rec.sealed',
      pending: { seal: SEAL, offer: OFFER },
      files,
      owed,
    };
    const first = acceptPackOffer(args);
    const second = acceptPackOffer(args);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(b).toBe(a);
    expect(c.fetched).toEqual([MANIFEST, 'p-2024-02.sealed', 'p-2024-01.sealed']);
    expect(imported).toHaveLength(2);
  });

  it('takes back the entry its own run wrote when the run throws', async () => {
    const { e } = engine();
    const owed = store();
    const failing: StagedFiles = {
      uri: async () => {
        throw new Error('disk full');
      },
      remove: async () => {},
    };
    await expect(
      acceptPackOffer({
        engine: e,
        carrier: carrier(),
        entryId: 'rec.sealed',
        pending: { seal: SEAL, offer: OFFER },
        files: failing,
        owed,
      })
    ).rejects.toThrow('disk full');
    expect(owed.value).toBeNull();
  });

  it('refetches every cached read once the rides are stored', async () => {
    const { e } = engine();
    (queryClient.invalidateQueries as jest.Mock).mockClear();
    await acceptPackOffer({
      engine: e,
      carrier: carrier(),
      entryId: 'rec.sealed',
      pending: { seal: SEAL, offer: OFFER },
      files,
      owed: store(),
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
  });

  it('imports each pack once and clears the owed offer', async () => {
    const { e, imported } = engine();
    const owed = store();
    owed.value = { carrierId: 'webdav', entryId: 'rec.sealed', consented: false };
    const summary = await acceptPackOffer({
      engine: e,
      carrier: carrier(),
      entryId: 'rec.sealed',
      pending: { seal: SEAL, offer: OFFER },
      files,
      owed,
    });
    expect(imported).toHaveLength(2);
    expect(summary.stored).toBe(2);
    expect(owed.value).toBeNull();
  });

  it('keeps the offer owed, consented, when months were not reached', async () => {
    const { e } = engine();
    const owed = store();
    const c = carrier();
    c.fetchObject = async () => {
      throw new Error('offline');
    };
    const summary = await acceptPackOffer({
      engine: e,
      carrier: c,
      entryId: 'rec.sealed',
      pending: { seal: SEAL, offer: OFFER },
      files,
      owed,
    });
    expect(summary.owedMonths).toEqual(['2024-02', '2024-01']);
    expect(owed.value).toEqual({
      carrierId: 'webdav',
      entryId: 'rec.sealed',
      consented: true,
      keyId: SEAL_KEY_ID,
      parts: { months: ['2024-02', '2024-01'], activity: false },
    });
  });

  it('keeps the offer owed, consented, when the activity object was not fetched', async () => {
    const { e } = engine();
    const owed = store();
    const c = carrier();
    const fetch = c.fetchObject;
    c.fetchObject = async (name: string) => {
      if (name === 'veloq-activity-key.sealed') throw new Error('offline');
      await fetch(name);
    };
    const summary = await acceptPackOffer({
      engine: e,
      carrier: c,
      entryId: 'rec.sealed',
      pending: {
        seal: SEAL,
        offer: { ...OFFER, activity: { name: 'veloq-activity-key.sealed', bytes: 10 } },
      },
      files,
      owed,
    });
    expect(summary).toMatchObject({ owedMonths: [], activity: 'owed' });
    expect(owed.value).toEqual({
      carrierId: 'webdav',
      entryId: 'rec.sealed',
      consented: true,
      keyId: SEAL_KEY_ID,
      parts: { months: [], activity: true },
    });
  });

  it('keeps the offer owed, consented, when every pack landed and the wellness object was not fetched', async () => {
    const { e } = engine();
    const owed = store();
    const c = carrier();
    c.listObjects = async () => [{ name: 'veloq-wellness-key.sealed', sizeBytes: 1 }];
    c.fetchObject = async (name: string) => {
      if (name === 'veloq-wellness-key.sealed') throw new Error('offline');
    };
    const summary = await acceptPackOffer({
      engine: e,
      carrier: c,
      entryId: 'rec.sealed',
      pending: { seal: SEAL, offer: OFFER },
      files,
      owed,
    });
    expect(summary).toMatchObject({ owedMonths: [], wellness: 'owed' });
    expect(owed.value).toEqual({
      carrierId: 'webdav',
      entryId: 'rec.sealed',
      consented: true,
      keyId: SEAL_KEY_ID,
      parts: { months: [], activity: false },
    });
  });
});

describe('resumeOwedPackOffer', () => {
  it('does nothing when nothing is owed', async () => {
    const { e } = engine();
    expect(
      await resumeOwedPackOffer({
        engine: e,
        carriers: [carrier()],
        files,
        platformKey: platform,
        owed: store(),
        restoreCopy: async () => '/r',
      })
    ).toBeNull();
  });

  it('downloads nothing and opens no sheet while no key that opens the record is held', async () => {
    const { e } = engine();
    const owed = store();
    owed.value = {
      carrierId: 'webdav',
      entryId: 'rec.sealed',
      consented: true,
      keyId: 'abcd',
    };
    const c = carrier();
    const download = jest.spyOn(c, 'download');
    const asked = jest.fn();

    const result = await resumeOwedPackOffer({
      engine: e,
      carriers: [c],
      files,
      platformKey: noPlatformKey,
      recoveryKey: { openWithRecoveryKey: asked },
      holdsKey: async () => false,
      owed,
      restoreCopy: async () => '/r',
    });

    expect(result).toBeNull();
    expect(download).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
    expect(owed.value).toMatchObject({ entryId: 'rec.sealed', consented: true });
  });

  it('runs a consented offer once the carrier answers', async () => {
    const { e, imported } = engine();
    const owed = store();
    owed.value = { carrierId: 'webdav', entryId: 'rec.sealed', consented: true };
    const result = await resumeOwedPackOffer({
      engine: e,
      carriers: [carrier()],
      files,
      platformKey: platform,
      owed,
      restoreCopy: async () => '/r',
    });
    expect(result?.kind).toBe('summary');
    expect(imported).toHaveLength(2);
    expect(owed.value).toBeNull();
  });

  it('offers the months still owed when a consented run is cut short', async () => {
    const { e } = engine();
    const owed = store();
    owed.value = { carrierId: 'webdav', entryId: 'rec.sealed', consented: true };
    const c = carrier();
    const fetch = c.fetchObject;
    c.fetchObject = async (name: string) => {
      if (name.startsWith('p-2024-01')) throw new Error('offline');
      await fetch(name);
    };
    const result = await resumeOwedPackOffer({
      engine: e,
      carriers: [c],
      files,
      platformKey: platform,
      owed,
      restoreCopy: async () => '/r',
    });
    expect(result?.kind).toBe('offer');
    if (result?.kind !== 'offer') return;
    expect(result.entryId).toBe('rec.sealed');
    expect(result.pending.offer.packs.map((p) => p.month)).toEqual(['2024-01']);
    expect(result.pending.offer.rides).toBe(2);
    expect(result.pending.offer.bytes).toBe(2000);
    expect(owed.value).toEqual({
      carrierId: 'webdav',
      entryId: 'rec.sealed',
      consented: true,
      keyId: SEAL_KEY_ID,
      parts: { months: ['2024-01'], activity: false },
    });
  });

  it('fetches no month pack when only the wellness object is owed', async () => {
    const { e, imported } = engine();
    const owed = store();
    owed.value = {
      carrierId: 'webdav',
      entryId: 'rec.sealed',
      consented: true,
      parts: { months: [], activity: false },
    };
    const c = carrier();
    const result = await resumeOwedPackOffer({
      engine: e,
      carriers: [c],
      files,
      platformKey: platform,
      owed,
      restoreCopy: async () => '/r',
    });
    expect(imported).toEqual([]);
    expect(c.fetched.filter((name) => name.startsWith('p-'))).toEqual([]);
    expect(result?.kind).toBe('summary');
    expect(owed.value).toBeNull();
  });

  it('fetches only the months the ledger names', async () => {
    const { e, imported } = engine();
    const owed = store();
    owed.value = {
      carrierId: 'webdav',
      entryId: 'rec.sealed',
      consented: true,
      parts: { months: ['2024-01'], activity: false },
    };
    await resumeOwedPackOffer({
      engine: e,
      carriers: [carrier()],
      files,
      platformKey: platform,
      owed,
      restoreCopy: async () => '/r',
    });
    expect(imported).toEqual(['/stage/p-2024-01.sealed']);
  });

  it('offers again, unconsented, once the carrier answers', async () => {
    const { e, imported } = engine();
    const owed = store();
    owed.value = { carrierId: 'webdav', entryId: 'rec.sealed', consented: false };
    const result = await resumeOwedPackOffer({
      engine: e,
      carriers: [carrier()],
      files,
      platformKey: platform,
      owed,
      restoreCopy: async () => '/r',
    });
    expect(result?.kind).toBe('offer');
    expect(imported).toEqual([]);
  });
});

describe('resumeOwedPackOffer with the key prompt dismissed', () => {
  it.each([false, true])(
    'keeps the offer owed for the next open, consented %s',
    async (consented) => {
      const { e, imported } = engine();
      const owed = store();
      const debt = { carrierId: 'webdav', entryId: 'rec.sealed', consented };
      owed.value = debt;
      const args = {
        engine: e,
        carriers: [carrier()],
        files,
        platformKey: noPlatformKey,
        owed,
        restoreCopy: async () => '/r',
      };
      expect(await resumeOwedPackOffer({ ...args, recoveryKey: dismissedPrompt })).toBeNull();
      expect(owed.value).toEqual(debt);
      expect(imported).toEqual([]);

      const next = await resumeOwedPackOffer({ ...args, recoveryKey: typedRecoveryKey });
      expect(next?.kind).toBe(consented ? 'summary' : 'offer');
    }
  );
});

describe('declineHeldPacks', () => {
  /**
   * Scenario: a pack run was held for rides the carrier lists and the library lacks, and the
   * athlete declines the restore offered for them.
   * Expected behaviour: the engine is told, under the key the packs open with, that the rides are
   * let go, and the offer is no longer owed, so the pack runs are no longer held. A write the
   * engine refuses keeps the offer owed. An offer that was not a hold lets nothing go.
   */
  beforeEach(() => {
    (settings.setSetting as jest.Mock).mockReset();
  });

  it('lets the rides go under the offer key and clears the offer', () => {
    const owed = store();
    owed.write({ carrierId: 'webdav', entryId: 'rec', consented: false, held: true, keyId: 'ab12' });

    expect(declineHeldPacks(owed)).toBe(true);

    expect(settings.setSetting).toHaveBeenCalledWith('__pack_rides_released', 'ab12');
    expect(owed.value).toBeNull();
  });

  it('keeps the offer owed when the engine refuses the write', () => {
    (settings.setSetting as jest.Mock).mockImplementation(() => {
      throw new Error('refused');
    });
    const owed = store();
    const offer = { carrierId: 'webdav', entryId: 'rec', consented: false, held: true, keyId: 'ab12' };
    owed.write(offer);

    expect(declineHeldPacks(owed)).toBe(false);

    expect(owed.value).toEqual(offer);
  });

  it('lets nothing go for an offer that is not a hold, or a hold with no key', () => {
    const owed = store();
    owed.write({ carrierId: 'webdav', entryId: 'rec', consented: false, keyId: 'ab12' });
    expect(declineHeldPacks(owed)).toBe(false);
    owed.write({ carrierId: 'webdav', entryId: 'rec', consented: false, held: true });
    expect(declineHeldPacks(owed)).toBe(false);
    expect(settings.setSetting).not.toHaveBeenCalled();
  });
});
