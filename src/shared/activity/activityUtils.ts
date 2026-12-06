/**
 * Activity type utilities and helpers
 *
 * Provides functions for activity type classification, icons, and colors.
 * Used throughout the app for consistent activity representation.
 */

import type { ActivityType } from '@/types';
import { SPORT_FAMILIES } from '@/shared/native/sportTaxonomy.generated';

export type { MaterialIconName } from './sportIcon';

// The sport families are the engine's (`veloqrs/src/sport.rs`), generated
// into `SPORT_FAMILIES` so a predicate here costs no FFI call. Each answers
// one question of an open sport string, and the questions are not the same.
const PACE_SPORTS: readonly string[] = [...SPORT_FAMILIES.running, ...SPORT_FAMILIES.walking];
const CYCLING: readonly string[] = SPORT_FAMILIES.cycling;
const SWIMMING: readonly string[] = SPORT_FAMILIES.swimming;
const POWER: readonly string[] = SPORT_FAMILIES.power;
const STRIDE_CADENCE: readonly string[] = SPORT_FAMILIES.strideCadence;

/**
 * Whether this activity is measured in pace rather than speed.
 *
 * Walking and hiking answer true beside the run types, which is correct for
 * the question every caller is asking and reads as a miscoded sport test under
 * any name that says running. Swimming has its own pace and its own predicate,
 * because it is metres per hundred rather than per kilometre.
 */
export function isPaceSport(type: ActivityType): boolean {
  return PACE_SPORTS.includes(type);
}

/** Whether the sport's speed reads as a pace: the pace sports and swimming. */
export function readsAsPace(type: ActivityType): boolean {
  return isPaceSport(type) || isSwimmingActivity(type);
}

export function isCyclingActivity(type: ActivityType): boolean {
  return CYCLING.includes(type);
}

export function isSwimmingActivity(type: ActivityType): boolean {
  return SWIMMING.includes(type);
}

/** Whether the sport's effort is a power number: every cycling sport, and rowing. */
export function measuresPower(type: ActivityType): boolean {
  return POWER.includes(type);
}

/**
 * Sort items by date ID in chronological order.
 * The id is expected to be a date string in YYYY-MM-DD format.
 * This is a common operation in fitness charts. Returns a new array and leaves the input unchanged.
 */
export function sortByDateId<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.id.localeCompare(b.id));
}

/** Whether the sport counts cadence in steps a minute, stored as strides. */
export function countsCadenceInSteps(type: ActivityType): boolean {
  return STRIDE_CADENCE.includes(type);
}
