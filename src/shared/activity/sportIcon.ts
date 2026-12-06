/**
 * The glyph and corner badge of every sport type, from the one icon set.
 *
 * A sub-sport that shares its base glyph with its parent takes a small badge
 * from the same set. Sports whose label tells them apart (canoeing and
 * kayaking, stand-up paddling and surfing, the racket sports) keep a shared
 * glyph with no badge.
 */

import type { MaterialCommunityIcons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';

export type MaterialIconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export interface SportIconSpec {
  glyph: MaterialIconName;
  badge?: MaterialIconName;
}

const VIRTUAL = 'monitor';
const INDOOR = 'home';
const TERRAIN = 'image-filter-hdr';
const SURFACE = 'road-variant';
const RACING = 'flag-checkered';

const SPORT_ICONS: Record<string, SportIconSpec> = {
  Ride: { glyph: 'bike' },
  VirtualRide: { glyph: 'bike', badge: VIRTUAL },
  EBikeRide: { glyph: 'bike-fast' },
  EMountainBikeRide: { glyph: 'bike-fast', badge: TERRAIN },
  MountainBikeRide: { glyph: 'bike', badge: TERRAIN },
  GravelRide: { glyph: 'bike', badge: SURFACE },
  TrackRide: { glyph: 'bike', badge: RACING },
  Cyclocross: { glyph: 'bike' },
  Velomobile: { glyph: 'go-kart' },
  Handcycle: { glyph: 'bicycle-cargo' },
  Run: { glyph: 'run' },
  VirtualRun: { glyph: 'run', badge: VIRTUAL },
  TrailRun: { glyph: 'run-fast' },
  Treadmill: { glyph: 'run', badge: INDOOR },
  Walk: { glyph: 'walk' },
  Hike: { glyph: 'hiking' },
  Swim: { glyph: 'swim' },
  OpenWaterSwim: { glyph: 'swim', badge: TERRAIN },
  AlpineSki: { glyph: 'ski' },
  NordicSki: { glyph: 'ski-cross-country' },
  BackcountrySki: { glyph: 'ski', badge: TERRAIN },
  Snowboard: { glyph: 'snowboard' },
  Snowshoe: { glyph: 'shoe-print' },
  RollerSki: { glyph: 'ski', badge: SURFACE },
  Rowing: { glyph: 'rowing' },
  VirtualRow: { glyph: 'rowing', badge: VIRTUAL },
  Kayaking: { glyph: 'kayaking' },
  Canoeing: { glyph: 'kayaking' },
  Surfing: { glyph: 'surfing' },
  Kitesurf: { glyph: 'kitesurfing' },
  Windsurf: { glyph: 'sail-boat' },
  StandUpPaddling: { glyph: 'surfing' },
  Sail: { glyph: 'sail-boat' },
  IceSkate: { glyph: 'skate' },
  InlineSkate: { glyph: 'rollerblade' },
  Skateboard: { glyph: 'skateboard' },
  Workout: { glyph: 'dumbbell' },
  WeightTraining: { glyph: 'weight-lifter' },
  Yoga: { glyph: 'yoga' },
  Pilates: { glyph: 'yoga' },
  Crossfit: { glyph: 'dumbbell' },
  Elliptical: { glyph: 'orbit-variant' },
  StairStepper: { glyph: 'stairs' },
  HighIntensityIntervalTraining: { glyph: 'timer-outline' },
  Tennis: { glyph: 'tennis' },
  Badminton: { glyph: 'badminton' },
  Pickleball: { glyph: 'tennis' },
  Racquetball: { glyph: 'tennis' },
  Squash: { glyph: 'tennis' },
  TableTennis: { glyph: 'table-tennis' },
  Soccer: { glyph: 'soccer' },
  Golf: { glyph: 'golf' },
  RockClimbing: { glyph: 'carabiner' },
  Wheelchair: { glyph: 'wheelchair-accessibility' },
  Other: { glyph: 'heart-pulse' },
};

const FALLBACK: SportIconSpec = { glyph: 'heart-pulse' };

/** The glyph and optional badge for a sport type, `heart-pulse` for one the set does not know. */
export function sportIcon(type: string): SportIconSpec {
  return SPORT_ICONS[type] ?? FALLBACK;
}
