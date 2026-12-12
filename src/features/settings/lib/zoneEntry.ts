/** The upper edge intervals.icu lists last for a power zone with no upper edge. */
const POWER_ZONE_OPEN_TOP_PERCENT = 999;

/** The most upper edges the engine keeps in one list. */
const MOST_ZONE_EDGES = 10;

/** What a zone field holds once the athlete leaves it. */
type ZoneEntry =
  | { kind: 'unchanged' }
  | { kind: 'clear' }
  | { kind: 'set'; upper: number[] }
  | { kind: 'invalid' };

/** A list of upper edges as a field shows them, without the open top zone's sentinel. */
export function formatZoneEdges(upper: readonly number[]): string {
  return upper.filter((edge) => edge < POWER_ZONE_OPEN_TOP_PERCENT).join(', ');
}

/** One zone of a zone list: its number from one, and its top in the field's unit, or null when it is open. */
interface ZoneCell {
  zone: number;
  top: number | null;
}

/**
 * The zones a list of upper edges draws, one per edge, numbered from one. An
 * edge at the open-top sentinel is the open top zone, so its top is null.
 */
export function zoneTableCells(upper: readonly number[]): ZoneCell[] {
  return upper.map((edge, index) => ({
    zone: index + 1,
    top: edge >= POWER_ZONE_OPEN_TOP_PERCENT ? null : edge,
  }));
}

/**
 * Reads a zone field the athlete has finished with: upper edges separated by
 * commas, semicolons or spaces, with a point for any decimal. An empty field
 * clears the athlete's own edges when there are any and otherwise changes
 * nothing. A list the engine would refuse (empty, longer than
 * {@link MOST_ZONE_EDGES}, an edge that is not a positive number, or edges not
 * each above the one before) is invalid, and the edges the athlete already set
 * change nothing.
 */
export function readZoneEntry(text: string, athleteUpper: readonly number[] | null): ZoneEntry {
  const trimmed = text.trim();
  if (trimmed === '') return athleteUpper === null ? { kind: 'unchanged' } : { kind: 'clear' };
  const upper = trimmed
    .split(/[\s,;]+/)
    .filter((part) => part !== '')
    .map(Number);
  const refused =
    upper.length === 0 ||
    upper.length > MOST_ZONE_EDGES ||
    upper.some((edge) => !Number.isFinite(edge) || edge <= 0) ||
    upper.some((edge, at) => at > 0 && edge <= (upper[at - 1] ?? 0));
  if (refused) return { kind: 'invalid' };
  if (athleteUpper !== null && formatZoneEdges(athleteUpper) === upper.join(', ')) {
    return { kind: 'unchanged' };
  }
  return { kind: 'set', upper };
}
