import type { TFunction } from 'i18next';

interface LibraryCounts {
  activities: number;
  /** Null while route matching is off, which leaves the routes and sections out. */
  routes: number | null;
  sections: number | null;
}

/**
 * The caption under the storage total: the library's counts, then its range
 * after a dot when there is one. Routes and sections are counted only with
 * route matching on, so a null in either leaves both out.
 */
export function libraryCaption(t: TFunction, counts: LibraryCounts, range: string | null): string {
  const activities = t('stats.activitiesCount', { count: counts.activities });
  const library =
    counts.routes === null || counts.sections === null
      ? activities
      : t('settings.libraryCounts', {
          activities,
          routes: t('trainingScreen.routesListCount', { count: counts.routes }),
          sections: t('sections.summaryTotal', { count: counts.sections }),
        });
  return range ? t('settings.libraryCaption', { counts: library, range }) : library;
}
