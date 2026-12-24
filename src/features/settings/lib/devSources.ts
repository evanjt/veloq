/**
 * Two links the development build answers and every other build refuses: one
 * seeds a library of several sources, one rejects its session.
 *
 *     veloq://dev-seed-sources?sources=intervals,garmin
 *     veloq://dev-reject-session
 *
 * Demo mode holds no source and no credential, so no flow that starts there
 * reaches the Sources list of a real library or the way out of a rejected
 * session. The seed needs an open library, which starting without an account
 * gives. It connects the sources it names (both when it names none), stores
 * one ride every one of them holds, and with intervals.icu among them signs in
 * by API key with a placeholder. The engine points the sync service's
 * transport at nothing on the device before that, so the placeholder never
 * leaves the phone for the rest of the process. The rejection parks the sync
 * service as a refused credential does, and the app goes the way a real
 * refusal sends it.
 */

import { FfiSourceKind, sync } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceKindOf } from '@/shared/app/source/sourceKindKey';
import { parseSystemLink } from '@/shared/app/systemLink';
import { debug } from '@/shared/debug/debug';

const log = debug.create('DevSources');

/** The athlete the seeded intervals.icu source names and the seeded session signs in as. */
export const SEED_ATHLETE_ID = 'i100001';

/** The placeholder the seeded session signs in with. It reaches no server. */
const SEED_API_KEY = 'seed-placeholder-key';

/** The sources a seed link that names none connects. */
const DEFAULT_SEED = [FfiSourceKind.Intervals, FfiSourceKind.Garmin];

/**
 * What a development link asks for. `sources` is null when the link names a
 * word that is no source, which seeds nothing.
 */
type DevSourcesAction = { kind: 'seed'; sources: FfiSourceKind[] | null } | { kind: 'reject' };

/**
 * The development action `path` asks for, or null for any other link and for
 * every link outside the development build, which then routes it as any other.
 */
export function devSourcesAction(path: string, development: boolean): DevSourcesAction | null {
  if (!development) return null;
  const { screen, query } = parseSystemLink(path);
  if (screen === 'dev-reject-session') return { kind: 'reject' };
  if (screen !== 'dev-seed-sources') return null;
  const named = new URLSearchParams(query).get('sources');
  if (named === null || named.trim() === '') return { kind: 'seed', sources: [...DEFAULT_SEED] };
  const words = named.split(',');
  const kinds = words
    .map((word) => sourceKindOf(word.trim()))
    .filter((kind): kind is FfiSourceKind => kind !== undefined);
  if (kinds.length !== words.length) return { kind: 'seed', sources: null };
  return { kind: 'seed', sources: [...new Set(kinds)] };
}

/**
 * Carry out a development action. A seed the engine refuses, because the
 * library is not open or names a source it does not seed, signs nobody in.
 */
export async function runDevSourcesAction(action: DevSourcesAction): Promise<void> {
  if (action.kind === 'reject') {
    sync.debugRejectSession();
    return;
  }
  if (action.sources === null) {
    log.warn('A seed link named a word that is no source; nothing seeded');
    return;
  }
  try {
    sync.debugSeedSources(action.sources, SEED_ATHLETE_ID);
  } catch (error) {
    log.warn('Seed refused:', error instanceof Error ? error.message : error);
    return;
  }
  if (action.sources.includes(FfiSourceKind.Intervals)) {
    await useAuthStore.getState().setCredentials(SEED_API_KEY, SEED_ATHLETE_ID);
  }
}
