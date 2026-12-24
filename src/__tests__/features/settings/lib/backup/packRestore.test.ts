/**
 * Scenario: after a record restore, the carrier holds a manifest and two month
 * packs, and the restore runs, stops, and runs again.
 *
 * Expected behaviour: the offer carries the manifest's ride count and size
 * before any pack is fetched, each pack is fetched and handed to the engine
 * once, newest month first, a second run hands the engine the same files and
 * stores nothing more, a pack that fails authentication is named by month and
 * the rest still land, a pack the carrier does not hold is named as missing and
 * the rest still land, a carrier that stops answering leaves the unreached
 * months owed, a carrier holding packs and no manifest offers those packs and
 * says the list is missing, and a carrier holding neither offers nothing. A pack
 * the manifest lists differently is stored and reported with its counts. The activity
 * object the manifest lists, the recorded strength sessions, is fetched before
 * the packs and handed to the engine. The wellness object the carrier holds is
 * fetched once the packs are in and handed to the engine, and a carrier
 * holding none is asked for nothing.
 */

import {
  findPackOffer,
  runPackRestore,
  type PackOffer,
  type PackRestoreEngine,
  type StagedFiles,
} from '@/features/settings/lib/backup/packRestore';
import { transferFailure } from '@/features/settings/lib/autobackup/backends/errors';

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  deleteAsync: jest.fn(),
}));
jest.mock('@/shared/storage/cacheFiles', () => ({ restoreCopyUri: jest.fn() }));

const SEAL = { keyId: new ArrayBuffer(8) } as never;
const MANIFEST = 'veloq-packs-key.manifest.sealed';
const WELLNESS = 'veloq-wellness-key.sealed';
const ACTIVITY = 'veloq-activity-key.sealed';

const OFFER: PackOffer = {
  rides: 3,
  bytes: 3000,
  packs: [
    { name: 'veloq-pack-key-2024-02.sealed', month: '2024-02', bytes: 1000, rides: 1 },
    { name: 'veloq-pack-key-2024-01.sealed', month: '2024-01', bytes: 2000, rides: 2 },
  ],
};

function files(): StagedFiles & { live: Set<string> } {
  const live = new Set<string>();
  return {
    live,
    uri: async (name) => {
      live.add(`/stage/${name}`);
      return `file:///stage/${name}`;
    },
    remove: async (uri) => {
      live.delete(uri.slice(7));
    },
  };
}

const GAPPED: PackOffer = {
  rides: 4,
  bytes: 4000,
  packs: [
    { name: 'veloq-pack-key-2024-03.sealed', month: '2024-03', bytes: 1000, rides: 2 },
    { name: 'veloq-pack-key-2024-02.sealed', month: '2024-02', bytes: 1000, rides: 1 },
    { name: 'veloq-pack-key-2024-01.sealed', month: '2024-01', bytes: 2000, rides: 2 },
  ],
};

function carrier(
  objects: string[],
  failFetch: string[] = [],
  statuses: Record<string, number> = {}
) {
  const fetched: string[] = [];
  return {
    fetched,
    listObjects: async (prefix: string) =>
      objects.filter((name) => name.startsWith(prefix)).map((name) => ({ name, sizeBytes: 1 })),
    fetchObject: async (name: string) => {
      const status = statuses[name];
      if (status !== undefined) throw transferFailure('Download backup object', status);
      if (failFetch.includes(name)) throw new Error('offline');
      fetched.push(name);
    },
  };
}

function engine(held: Set<string> = new Set()) {
  const imported: string[] = [];
  const manifests: { manifestPath: string | null; name: string }[] = [];
  const api: PackRestoreEngine & {
    imported: string[];
    manifests: { manifestPath: string | null; name: string }[];
  } = {
    imported,
    manifests,
    packManifestName: () => MANIFEST,
    wellnessObjectName: () => WELLNESS,
    importWellness: async (path) => {
      imported.push(path);
      if (held.has('bad wellness')) throw engineFailure('ParseError');
      if (held.has('full wellness')) throw engineFailure('Database');
      return 12;
    },
    importActivityObject: async (path) => {
      imported.push(path);
      if (held.has('bad activity')) throw engineFailure('ParseError');
      if (held.has('full activity')) throw engineFailure('Database');
      return 4;
    },
    packNamePrefix: () => 'veloq-pack-key-',
    packOfferFromListing: (listing) => ({
      rides: 0,
      bytes: listing.reduce((total, object) => total + object.bytes, 0),
      packs: listing
        .map((object) => ({
          name: object.name,
          month: object.name.slice('veloq-pack-key-'.length, -'.sealed'.length),
          bytes: object.bytes,
          rides: 0,
        }))
        .sort((a, b) => (a.month < b.month ? 1 : -1)),
    }),
    readPackOffer: async () => OFFER,
    importPack: async (path, manifestPath, name) => {
      imported.push(path);
      manifests.push({ manifestPath, name });
      if (path.includes('2024-01') && held.has('bad')) throw engineFailure('ParseError');
      if (path.includes('2024-01') && held.has('full')) throw engineFailure('Database');
      const already = held.has(path);
      held.add(path);
      const rides = path.includes('2024-02') ? 1 : 2;
      const shortfall = held.has('short') ? { listed: 3, found: rides } : undefined;
      const result = already
        ? { stored: 0, skipped: rides, refused: 0 }
        : { stored: rides, skipped: 0, refused: 0 };
      return shortfall ? { ...result, shortfall } : result;
    },
  };
  return api;
}

function engineFailure(tag: 'ParseError' | 'Database'): Error {
  return Object.assign(new Error(tag), { tag, inner: { msg: `${tag} failure` } });
}

describe('pack restore', () => {
  it('offers the manifest count and size, and nothing when the carrier holds neither a manifest nor a pack', async () => {
    const staged = files();
    const offer = await findPackOffer(engine(), carrier([MANIFEST]), SEAL, staged);
    expect(offer).toEqual(OFFER);
    expect(staged.live.size).toBe(0);
    expect(await findPackOffer(engine(), carrier([]), SEAL, files())).toBeNull();
  });

  it('offers the packs found by name, flagged as missing their list, when the carrier holds packs and no manifest', async () => {
    const offer = await findPackOffer(
      engine(),
      carrier(['veloq-pack-key-2024-01.sealed', 'veloq-pack-key-2024-02.sealed', WELLNESS]),
      SEAL,
      files()
    );
    expect(offer).toEqual({
      rides: 0,
      bytes: 2,
      listMissing: true,
      packs: [
        { name: 'veloq-pack-key-2024-02.sealed', month: '2024-02', bytes: 1, rides: 0 },
        { name: 'veloq-pack-key-2024-01.sealed', month: '2024-01', bytes: 1, rides: 0 },
      ],
    });
  });

  it('offers the wellness object alone when the carrier holds it without a manifest', async () => {
    const offer = await findPackOffer(engine(), carrier([WELLNESS]), SEAL, files());
    expect(offer).toEqual({ rides: 0, bytes: 1, packs: [] });
  });

  it('fetches each pack once, newest first, and a second run stores nothing more', async () => {
    const held = new Set<string>();
    const staged = files();
    const names = OFFER.packs.map((p) => p.name);
    const first = carrier(names);
    const progress: number[] = [];
    const one = await runPackRestore(engine(held), first, SEAL, OFFER, {
      files: staged,
      onProgress: (p) => progress.push(p.packsDone),
    });
    expect(first.fetched).toEqual([MANIFEST, ...names]);
    expect(one).toMatchObject({ stored: 3, skipped: 0, refused: 0, owedMonths: [] });
    expect(progress).toEqual([1, 2]);
    expect(staged.live.size).toBe(0);

    const two = await runPackRestore(engine(held), carrier(names), SEAL, OFFER, { files: files() });
    expect(two).toMatchObject({ stored: 0, skipped: 3, refusedMonths: [], owedMonths: [] });
  });

  it('names a pack that fails authentication and still stores the others', async () => {
    const summary = await runPackRestore(
      engine(new Set(['bad'])),
      carrier(OFFER.packs.map((p) => p.name)),
      SEAL,
      OFFER,
      { files: files() }
    );
    expect(summary).toMatchObject({ stored: 1, refusedMonths: ['2024-01'], owedMonths: [] });
  });

  it('owes the month and the rest when this phone cannot store a pack, and refuses none', async () => {
    const summary = await runPackRestore(
      engine(new Set(['full'])),
      carrier(OFFER.packs.map((p) => p.name)),
      SEAL,
      OFFER,
      { files: files() }
    );
    expect(summary).toMatchObject({
      stored: 1,
      refusedMonths: [],
      owedMonths: ['2024-01'],
      wellness: 'owed',
    });
  });

  it('owes the month when the engine failure carries no tag', async () => {
    const summary = await runPackRestore(
      {
        ...engine(new Set()),
        importPack: async () => {
          throw new Error('engine closed');
        },
      },
      carrier(OFFER.packs.map((p) => p.name)),
      SEAL,
      OFFER,
      { files: files() }
    );
    expect(summary).toMatchObject({ refusedMonths: [], owedMonths: ['2024-02', '2024-01'] });
  });

  it('names a pack the carrier does not hold, imports the rest, and restores wellness', async () => {
    const names = GAPPED.packs.map((p) => p.name);
    const staged = files();
    const api = engine();
    const held = carrier([...names, WELLNESS], [], { [names[1]!]: 404 });
    const summary = await runPackRestore(api, held, SEAL, GAPPED, { files: staged });
    expect(held.fetched).toEqual([MANIFEST, names[0], names[2], WELLNESS]);
    expect(summary).toMatchObject({
      stored: 4,
      missingMonths: ['2024-02'],
      refusedMonths: [],
      owedMonths: [],
      wellness: 'restored',
    });
    expect(staged.live.size).toBe(0);
  });

  it('owes the rest when a pack is refused with a status other than not-found', async () => {
    const names = GAPPED.packs.map((p) => p.name);
    const summary = await runPackRestore(
      engine(),
      carrier(names, [], { [names[1]!]: 500 }),
      SEAL,
      GAPPED,
      { files: files() }
    );
    expect(summary).toMatchObject({
      stored: 2,
      missingMonths: [],
      owedMonths: ['2024-02', '2024-01'],
      wellness: 'owed',
    });
  });

  it('leaves the unreached months owed when the carrier stops answering', async () => {
    const staged = files();
    const summary = await runPackRestore(
      engine(),
      carrier(
        OFFER.packs.map((p) => p.name),
        [OFFER.packs[1]!.name]
      ),
      SEAL,
      OFFER,
      { files: staged }
    );
    expect(summary).toMatchObject({ stored: 1, owedMonths: ['2024-01'] });
    expect(staged.live.size).toBe(0);
  });

  it('restores the wellness object after the packs, and asks for none the carrier lacks', async () => {
    const names = OFFER.packs.map((p) => p.name);
    const staged = files();
    const api = engine();
    const held = carrier([...names, WELLNESS]);
    const summary = await runPackRestore(api, held, SEAL, OFFER, { files: staged });
    expect(held.fetched).toEqual([MANIFEST, ...names, WELLNESS]);
    expect(api.imported.at(-1)).toBe(`/stage/${WELLNESS}`);
    expect(summary).toMatchObject({ stored: 3, wellness: 'restored' });
    expect(staged.live.size).toBe(0);

    const lacking = carrier(names);
    const none = await runPackRestore(engine(), lacking, SEAL, OFFER, { files: files() });
    expect(lacking.fetched).toEqual([MANIFEST, ...names]);
    expect(none.wellness).toBe('absent');

    const refused = await runPackRestore(
      engine(new Set(['bad wellness'])),
      carrier([...names, WELLNESS]),
      SEAL,
      OFFER,
      { files: files() }
    );
    expect(refused).toMatchObject({ stored: 3, wellness: 'refused' });

    const full = await runPackRestore(
      engine(new Set(['full wellness'])),
      carrier([...names, WELLNESS]),
      SEAL,
      OFFER,
      { files: files() }
    );
    expect(full).toMatchObject({ stored: 3, wellness: 'owed' });

    const down = await runPackRestore(
      engine(),
      carrier([...names, WELLNESS], [WELLNESS]),
      SEAL,
      OFFER,
      {
        files: files(),
      }
    );
    expect(down.wellness).toBe('owed');
  });

  it('places the activity object the manifest lists before the packs', async () => {
    const names = OFFER.packs.map((p) => p.name);
    const listed: PackOffer = { ...OFFER, activity: { name: ACTIVITY, bytes: 400 } };
    const staged = files();
    const api = engine();
    const held = carrier([...names, ACTIVITY]);
    const summary = await runPackRestore(api, held, SEAL, listed, { files: staged });
    expect(held.fetched).toEqual([MANIFEST, ACTIVITY, ...names]);
    expect(api.imported[0]).toBe(`/stage/${ACTIVITY}`);
    expect(summary).toMatchObject({ stored: 3, activity: 'restored' });
    expect(staged.live.size).toBe(0);

    const unlisted = await runPackRestore(engine(), carrier(names), SEAL, OFFER, {
      files: files(),
    });
    expect(unlisted.activity).toBe('absent');

    const refused = await runPackRestore(
      engine(new Set(['bad activity'])),
      carrier([...names, ACTIVITY]),
      SEAL,
      listed,
      { files: files() }
    );
    expect(refused).toMatchObject({ stored: 3, activity: 'refused' });

    const full = await runPackRestore(
      engine(new Set(['full activity'])),
      carrier([...names, ACTIVITY]),
      SEAL,
      listed,
      { files: files() }
    );
    expect(full).toMatchObject({ stored: 3, activity: 'owed' });

    const down = await runPackRestore(
      engine(),
      carrier([...names, ACTIVITY], [ACTIVITY]),
      SEAL,
      listed,
      { files: files() }
    );
    expect(down).toMatchObject({ stored: 3, activity: 'owed' });

    const gone = await runPackRestore(
      engine(),
      carrier([...names], [], { [ACTIVITY]: 404 }),
      SEAL,
      listed,
      { files: files() }
    );
    expect(gone).toMatchObject({ stored: 3, activity: 'absent' });
  });

  it('checks each pack against the manifest it fetched, and reports one that does not match it', async () => {
    const names = OFFER.packs.map((p) => p.name);
    const held = carrier([MANIFEST, ...names]);
    const api = engine(new Set(['short']));
    const summary = await runPackRestore(api, held, SEAL, OFFER, { files: files() });
    expect(api.manifests).toEqual([
      { manifestPath: `/stage/${MANIFEST}`, name: names[0] },
      { manifestPath: `/stage/${MANIFEST}`, name: names[1] },
    ]);
    expect(summary).toMatchObject({
      stored: 3,
      listMissing: false,
      incomplete: [
        { month: '2024-02', listed: 3, found: 1 },
        { month: '2024-01', listed: 3, found: 2 },
      ],
    });
  });

  it('imports packs found without a manifest unchecked, and says the list is missing', async () => {
    const names = OFFER.packs.map((p) => p.name);
    const offer = await findPackOffer(engine(), carrier(names), SEAL, files());
    expect(offer).not.toBeNull();
    const api = engine();
    const held = carrier(names);
    const summary = await runPackRestore(api, held, SEAL, offer!, { files: files() });
    expect(held.fetched).toEqual(names);
    expect(api.manifests.map((m) => m.manifestPath)).toEqual([null, null]);
    expect(summary).toMatchObject({ stored: 3, listMissing: true, incomplete: [], owedMonths: [] });
  });

  it('does not say the list is missing for a backup that never had packs', async () => {
    const offer = await findPackOffer(engine(), carrier([WELLNESS]), SEAL, files());
    expect(offer).toEqual({ rides: 0, bytes: 1, packs: [] });
    const summary = await runPackRestore(engine(), carrier([WELLNESS]), SEAL, offer!, {
      files: files(),
    });
    expect(summary).toMatchObject({ wellness: 'restored', listMissing: false });
  });

  it('owes every part when the carrier does not answer for the manifest', async () => {
    const names = OFFER.packs.map((p) => p.name);
    const summary = await runPackRestore(engine(), carrier(names, [MANIFEST]), SEAL, OFFER, {
      files: files(),
    });
    expect(summary).toMatchObject({
      stored: 0,
      owedMonths: ['2024-02', '2024-01'],
      wellness: 'owed',
    });
  });

  it('stops before the next pack when cancelled', async () => {
    let calls = 0;
    const summary = await runPackRestore(
      engine(),
      carrier(OFFER.packs.map((p) => p.name)),
      SEAL,
      OFFER,
      { files: files(), isCancelled: () => calls++ > 0 }
    );
    expect(summary).toMatchObject({ stored: 1, owedMonths: ['2024-01'], wellness: 'owed' });
  });
});
