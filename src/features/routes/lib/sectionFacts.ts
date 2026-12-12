/**
 * Facts about a section that more than one screen reads. The lists and the
 * detail cards must agree, so each rule has one definition here.
 */

interface RetirableSection {
  disabled?: boolean | undefined;
  supersededBy?: string | null | undefined;
}

interface PortionedSection {
  activityPortions?: readonly { activityId: string }[] | undefined;
}

/** A section the athlete hid, or one a custom section replaced. */
export function isSectionRetired(section: RetirableSection | null | undefined): boolean {
  return !!(section?.disabled || section?.supersededBy);
}

/** The activities a section's portions come from, each once, in first-seen order. */
export function portionActivityIds(section: PortionedSection | null | undefined): string[] {
  return [...new Set(section?.activityPortions?.map((portion) => portion.activityId) ?? [])];
}
