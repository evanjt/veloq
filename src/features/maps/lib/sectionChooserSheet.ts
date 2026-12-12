import type { LngLat } from './coordinates';

/**
 * The input to the chooser for a map tap where several sections overlap, a sheet opened with
 * `openSheet` and answered with the chosen section's id.
 */
export interface SectionChooserInput {
  sections: { id: string; name: string; distanceMeters: number }[];
  /** The map point the tap landed on, which the map marks while the chooser is open. */
  tap: LngLat;
}
