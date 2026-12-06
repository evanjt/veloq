import type { RoutePoint } from '@/types';

/** What the edit bounds tool ranges over: a whole track, with the stored bounds marked in it. */
interface SectionEditRange {
  points: RoutePoint[];
  /** The first and last handle positions, which span every point. */
  startIndex: number;
  endIndex: number;
  /** The section's stored bounds, as indices into `points`. */
  storedStart: number;
  storedEnd: number;
}

/**
 * The tool's range over the representative activity's whole track. Both handles
 * start on the stored bounds and can reach either end of the track.
 */
export function sectionEditRange(
  track: RoutePoint[],
  storedStart: number,
  storedEnd: number
): SectionEditRange {
  return {
    points: track,
    startIndex: 0,
    endIndex: track.length - 1,
    storedStart,
    storedEnd,
  };
}
