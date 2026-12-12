/**
 * Scenario: a ride's stored track failed its check, and a backup run reaches
 * carriers holding the sealed pack that still holds it.
 *
 * Expected behaviour: each pack the engine names is fetched and handed to the
 * engine once; a carrier that cannot hand it over, or whose copy the engine
 * refuses, gives way to the next; every fetched copy is removed; nothing is
 * fetched when nothing is owed or no carrier is reachable, and a library that
 * moved stops the run.
 */

import {
  repairFromCarrierPacks,
  type PackRepairEngine,
} from '@/features/settings/lib/autobackup/packRepair';
import type { StagedFiles } from '@/features/settings/lib/backup/packRestore';

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  deleteAsync: jest.fn(),
}));
jest.mock('@/shared/storage/cacheFiles', () => ({ restoreCopyUri: jest.fn() }));

const SEAL = { keyId: new ArrayBuffer(8) } as never;
const NEWER = 'veloq-pack-key-2031-05.sealed';
const OLDER = 'veloq-pack-key-2031-04.sealed';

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

function carrier(id: string, holds: string[]) {
  const fetched: string[] = [];
  return {
    id,
    fetched,
    fetchObject: async (name: string, dest: string) => {
      if (!holds.includes(name)) throw new Error('not found');
      fetched.push(`${name}->${dest}`);
    },
  };
}

/** An engine owing `owed`, refusing the first `refusals` copies it is handed. */
function engine(owed: string[], refusals = 0) {
  const handed: string[] = [];
  const stub: PackRepairEngine & { handed: string[] } = {
    handed,
    packsOwedRepair: () => owed,
    repairFromPack: async (path) => {
      handed.push(path);
      if (handed.length <= refusals) throw new Error('does not authenticate');
      return 1;
    },
  };
  return stub;
}

it('hands each owed pack to the engine once, from the first carrier that holds it', async () => {
  const stage = files();
  const first = carrier('webdav', [NEWER]);
  const second = carrier('drive', [NEWER, OLDER]);
  const eng = engine([NEWER, OLDER]);

  const restored = await repairFromCarrierPacks(eng, [first, second], SEAL, { files: stage });

  expect(restored).toBe(2);
  expect(eng.handed).toEqual([`/stage/${NEWER}`, `/stage/${OLDER}`]);
  expect(first.fetched).toEqual([`${NEWER}->/stage/${NEWER}`]);
  expect(second.fetched).toEqual([`${OLDER}->/stage/${OLDER}`]);
  expect(stage.live.size).toBe(0);
});

vaultIt('tries the next carrier when the engine refuses a copy', async () => {
  const stage = files();
  const eng = engine([NEWER], 1);
  const first = carrier('webdav', [NEWER]);
  const second = carrier('drive', [NEWER]);

  const restored = await repairFromCarrierPacks(eng, [first, second], SEAL, { files: stage });

  expect(restored).toBe(1);
  expect(eng.handed).toHaveLength(2);
  expect(second.fetched).toHaveLength(1);
  expect(stage.live.size).toBe(0);
});

vaultIt('fetches nothing when nothing is owed or no carrier is reachable', async () => {
  const stage = files();
  const reachable = carrier('webdav', [NEWER]);

  expect(await repairFromCarrierPacks(engine([]), [reachable], SEAL, { files: stage })).toBe(0);
  expect(await repairFromCarrierPacks(engine([NEWER]), [], SEAL, { files: stage })).toBe(0);

  expect(reachable.fetched).toEqual([]);
  expect(stage.live.size).toBe(0);
});

vaultIt('leaves a pack no carrier holds owed, and stops when the library moves', async () => {
  const stage = files();
  const eng = engine([NEWER, OLDER]);
  const holder = carrier('webdav', [OLDER]);

  expect(await repairFromCarrierPacks(eng, [holder], SEAL, { files: stage })).toBe(1);
  expect(eng.handed).toEqual([`/stage/${OLDER}`]);

  const moved = engine([NEWER, OLDER]);
  expect(
    await repairFromCarrierPacks(moved, [holder], SEAL, { files: stage, stillCurrent: () => false })
  ).toBe(0);
  expect(moved.handed).toEqual([]);
  expect(stage.live.size).toBe(0);
});
