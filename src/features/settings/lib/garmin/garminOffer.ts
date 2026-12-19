/**
 * What the Garmin connector offers the athlete, and where it is said.
 *
 * With no key held, a download that brought rides intervals.icu holds back gives
 * the held-back offer: a feed card, declined once with Not now, returning only
 * when a later download brings more such rides. Without those rides, an athlete
 * whose intervals.icu syncs Garmin gets the standby line on the first sync, before
 * any ride has arrived. With a key held, an athlete whose intervals.icu does not
 * sync Garmin gets the Sources line that names the intervals.icu setting.
 *
 * The held-back card wins over the standby line. A held-back ride is stored as an
 * activity, so the library is no longer empty when one exists, and the standby,
 * which only shows over an empty library, cannot be the surface that needs it.
 */

interface GarminOfferFacts {
  /** The Garmin key is kept on this device, or null until that is read. */
  connected: boolean | null;
  /** Rides the last download brought that intervals.icu holds back. */
  heldBack: number;
  /** The held-back count at the last Not now, or null when never declined. */
  declinedAt: number | null;
  /**
   * Whether the athlete's intervals.icu syncs Garmin activities, from its record,
   * or null when no record is read. A null record means intervals.icu is not
   * connected, or its answer has not come yet.
   */
  garminSyncs: boolean | null;
}

export type GarminOffer =
  /** The feed card, which names the held-back rides. */
  | { kind: 'heldBack'; count: number }
  /** The first-sync standby line: intervals.icu syncs Garmin and no key is held. */
  | { kind: 'usesGarmin' }
  /** The Sources line: a key is held and intervals.icu does not sync Garmin. */
  | { kind: 'linkInIntervals' };

export function garminOffer(facts: GarminOfferFacts): GarminOffer | null {
  if (facts.connected === null) return null;
  if (facts.connected) {
    return facts.garminSyncs === false ? { kind: 'linkInIntervals' } : null;
  }
  if (facts.heldBack > 0 && (facts.declinedAt === null || facts.heldBack > facts.declinedAt)) {
    return { kind: 'heldBack', count: facts.heldBack };
  }
  return facts.garminSyncs === true ? { kind: 'usesGarmin' } : null;
}

/** The count Not now records: the highest declined at, so a lower count never reopens it. */
export function afterGarminOfferDeclined(count: number, previous: number | null = null): number {
  return Math.max(count, previous ?? 0);
}

/** The stored count, read leniently: a row that is not a count is no record. */
export function parseGarminOfferRecord(stored: string | null): number | null {
  if (stored === null) return null;
  const count = Number(stored);
  return Number.isInteger(count) && count >= 0 ? count : null;
}
