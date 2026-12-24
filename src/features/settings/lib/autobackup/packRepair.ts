/**
 * Restoring a ride's damaged track, series or kept original from the sealed
 * packs a carrier holds.
 *
 * The engine names the newest pack holding each ride with a part owed a
 * repair or marked lost. Each pack is fetched from the first carrier that
 * hands it over and given to the engine, which writes back only the damaged
 * parts, an original only from the pack's file with the digest it was kept
 * with. A backup run does this before it seals its months again, so a month
 * is not sealed over the one copy still holding the ride's whole rows.
 */

import type { FfiSeal } from 'veloqrs';

import { debug } from '@/shared/debug/debug';
import { errorMessage } from '@/shared/format/errorMessage';
import { deviceStagedFiles, type StagedFiles } from '../backup/packRestore';
import type { BackupBackend } from './backends/types';
import { plainPath } from '@/shared/native/plainPath';

const log = debug.create('PackRepair');

/** The engine calls a pack repair makes. */
export interface PackRepairEngine {
  packsOwedRepair(): string[];
  repairFromPack(path: string, seal: FfiSeal): Promise<number>;
}

type Carrier = Pick<BackupBackend, 'id' | 'fetchObject'>;

/**
 * Fetch each pack the engine names from the first of `carriers` whose copy the
 * engine opens and restores from, and have the engine restore the parts it holds. Resolves to
 * the parts written back. A copy that does not arrive or does not open is
 * logged and the next carrier is tried; a pack none of them yields leaves its
 * parts owed for a later run.
 */
export async function repairFromCarrierPacks(
  engine: PackRepairEngine,
  carriers: Carrier[],
  seal: FfiSeal,
  options: { files?: StagedFiles; stillCurrent?: () => boolean } = {}
): Promise<number> {
  const { files = deviceStagedFiles, stillCurrent = () => true } = options;
  if (carriers.length === 0) return 0;
  const names = engine.packsOwedRepair();
  let restored = 0;
  for (const name of names) {
    if (!stillCurrent()) break;
    const uri = await files.uri(name);
    try {
      for (const carrier of carriers) {
        try {
          await carrier.fetchObject(name, plainPath(uri));
        } catch (error) {
          log.warn(`Fetching ${name} from ${carrier.id} failed:`, errorMessage(error));
          continue;
        }
        if (!stillCurrent()) break;
        try {
          restored += await engine.repairFromPack(plainPath(uri), seal);
          // A copy that opens but lacks the damaged part leaves the pack owed,
          // and a later carrier may hold the whole one.
          if (!engine.packsOwedRepair().includes(name)) break;
        } catch (error) {
          log.warn(`${name} from ${carrier.id} was refused:`, errorMessage(error));
        }
      }
    } finally {
      await files.remove(uri);
    }
  }
  return restored;
}
