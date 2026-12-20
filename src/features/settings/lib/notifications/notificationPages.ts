import {
  PrSource,
  type FfiSportFamily,
  type FfiSportFamilyChoice,
  type NotificationOptions,
  type NotificationTypes,
} from 'veloqrs';
import type { ParseKeys } from 'i18next';
import { fromEngineSportFamily } from '@/shared/activity/engineSportFamily';
import { sportFamilyLabel } from '@/shared/activity/sportCategories';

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

/** The two lists of sport families the options hold, each the families whose kind is off. */
export type SportListKey = 'prSports' | 'fasterSports';

export interface SportFamilyRow {
  family: FfiSportFamily;
  labelKey: ReturnType<typeof sportFamilyLabel>;
  value: boolean;
}

/**
 * The switches a page's Sports section draws: one per family the library holds, in the engine's
 * order, each with whether the kind keeps it. A library with one family draws none, since there is
 * nothing to choose between.
 */
export function sportFamilyRows(choices: readonly FfiSportFamilyChoice[]): SportFamilyRow[] {
  if (choices.length < 2) return [];
  return choices.map(({ family, on }) => ({
    family,
    labelKey: sportFamilyLabel(fromEngineSportFamily(family)),
    value: on,
  }));
}

/** The options with one family's kind switched, every other choice kept. */
export function withSportFamily(
  options: NotificationOptions,
  list: SportListKey,
  family: FfiSportFamily,
  on: boolean
): NotificationOptions {
  const off = options[list].filter((listed) => listed !== family);
  const next = on ? off : [...off, family];
  return list === 'prSports' ? { ...options, prSports: next } : { ...options, fasterSports: next };
}

/** Whether a save moved a sport family's switch, which makes the row Custom as a kind's does. */
export function sportsMoved(before: NotificationOptions, after: NotificationOptions): boolean {
  return (
    before.prSports.join() !== after.prSports.join() ||
    before.fasterSports.join() !== after.fasterSports.join()
  );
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
export function kindHasPage(
  kind: string
): kind is 'sectionPr' | 'fitnessMilestone' | 'fasterThanUsual' {
  return kind === 'sectionPr' || kind === 'fitnessMilestone' || kind === 'fasterThanUsual';
}
