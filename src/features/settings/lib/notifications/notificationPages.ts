import { PrSource, type NotificationOptions, type NotificationTypes } from 'veloqrs';
import type { ParseKeys } from 'i18next';

/** The choices on the Personal bests page, in the order they are drawn. */
export const PR_SOURCE_CHOICES: readonly {
  id: string;
  source: PrSource;
  labelKey: ParseKeys;
}[] = [
  { id: 'both', source: PrSource.Both, labelKey: 'notifications.settings.recordsBoth' },
  { id: 'sections', source: PrSource.Sections, labelKey: 'notifications.settings.recordsSections' },
  { id: 'routes', source: PrSource.Routes, labelKey: 'notifications.settings.recordsRoutes' },
];

type FamilyKey = keyof NotificationOptions['milestoneFamilies'];

/**
 * The fitness families the athlete can switch, in the order they are drawn, and whether the
 * engine announces a step in each yet. Only FTP has a rung; a family with none is left off the
 * page, since its switch would promise a push that never comes.
 */
const MILESTONE_FAMILIES: readonly {
  key: FamilyKey;
  labelKey: ParseKeys;
  hasRung: boolean;
}[] = [
  { key: 'ftp', labelKey: 'notifications.settings.familyFtp', hasRung: true },
  { key: 'runPace', labelKey: 'notifications.settings.familyRunPace', hasRung: false },
  { key: 'swimPace', labelKey: 'notifications.settings.familySwimPace', hasRung: false },
];

export interface MilestoneFamilyRow {
  key: FamilyKey;
  labelKey: ParseKeys;
  value: boolean;
}

/** The switches the Fitness milestones page draws: one per family that has a rung. */
export function milestoneFamilyRows(options: NotificationOptions): MilestoneFamilyRow[] {
  return MILESTONE_FAMILIES.filter((family) => family.hasRung).map(({ key, labelKey }) => ({
    key,
    labelKey,
    value: options.milestoneFamilies[key],
  }));
}

/** The options with one family switched, every other choice kept. */
export function withFamily(
  options: NotificationOptions,
  family: FamilyKey,
  value: boolean
): NotificationOptions {
  return {
    ...options,
    milestoneFamilies: { ...options.milestoneFamilies, [family]: value },
  };
}

/**
 * The notification kind an Insights category is announced under, for the categories that also
 * push. The others have no kind.
 */
const KIND_BY_INSIGHT_CATEGORY: Readonly<Record<string, keyof NotificationTypes>> = {
  section_pr: 'sectionPr',
  route: 'sectionPr',
  fitness_milestone: 'fitnessMilestone',
};

export function notificationKindFor(category: string): keyof NotificationTypes | null {
  return KIND_BY_INSIGHT_CATEGORY[category] ?? null;
}

/** Whether a page opens from the row of this kind. */
export function kindHasPage(kind: string): kind is 'sectionPr' | 'fitnessMilestone' {
  return kind === 'sectionPr' || kind === 'fitnessMilestone';
}
