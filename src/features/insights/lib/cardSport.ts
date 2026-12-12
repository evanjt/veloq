/**
 * The name a claim is shown under: the section's, with the sport the claim
 * was made in when one is known, so a section ridden and run reads as two
 * claims. A row with no sport keeps the plain name.
 */
export function sectionWithSport(
  name: string,
  sportType: string | undefined,
  t: (key: string, params?: Record<string, string | number>) => string
): string {
  if (!sportType) return name;
  return t('insights.sectionWithSport', {
    name,
    sport: t(`activityTypes.${sportType}`, { defaultValue: sportType }),
  });
}

/** One row per (section, sport): the React key and the expansion state's key. */
export function sectionRowKey(row: { sectionId: string; sportType?: string | undefined }): string {
  return `${row.sectionId}:${row.sportType ?? ''}`;
}
