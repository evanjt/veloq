import type { SportFamily } from '@/shared/native/sportTaxonomy.generated';
import type { MaterialIconName } from './sportIcon';

/** Each family's glyph. The Android launcher shortcuts are generated from this table. */
export const SPORT_FAMILY_ICONS: Record<SportFamily, MaterialIconName> = {
  Ride: 'bike',
  Winter: 'ski',
  Run: 'run',
  Water: 'swim',
  Foot: 'walk',
  Strength: 'dumbbell',
  Other: 'heart-pulse',
};
