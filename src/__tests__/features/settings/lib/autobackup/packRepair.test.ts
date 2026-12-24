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

/**
 * An engine owing `owed`, refusing the first `refusals` copies it is handed.
 * A copy handed after `empty` of them restores a part and clears what is owed.
 */
function engine(owed: string[], refusals = 0, empty = 0) {
  const handed: string[] = [];
  let still = [...owed];
  const stub: PackRepairEngine & { handed: string[] } = {
    handed,
    packsOwedRepair: () => still,
    repairFromPack: async (path) => {
      handed.push(path);
      if (handed.length <= refusals) throw new Error('does not authenticate');
      if (handed.length <= refusals + empty) return 0;
      still = [];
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

it('goes on to the next carrier while the engine still owes the pack', async () => {
  const stage = files();
  const first = carrier('webdav', [NEWER]);
  const second = carrier('drive', [NEWER]);
  const eng = engine([NEWER], 0, 1);

  const restored = await repairFromCarrierPacks(eng, [first, second], SEAL, { files: stage });

  expect(restored).toBe(1);
  expect(first.fetched).toHaveLength(1);
  expect(second.fetched).toHaveLength(1);
  expect(eng.handed).toHaveLength(2);
  expect(stage.live.size).toBe(0);
});
