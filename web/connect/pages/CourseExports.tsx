// The GPX and FIT actions of a route or section, as items of its header menu. Each is offered
// only where the phone lists the method that writes it; where either is missing, the page says
// the phone needs the update.

import type { TFunction } from 'i18next';

import { courseListed, exportCourse, type CourseKind } from '../courses';
import type { QueryClient } from '../query';
import type { MenuItem } from '../ui';
import type { useSingleExport } from '../useSingleExport';

/**
 * The course exports as header menu items, each present only where the phone lists the method
 * that writes it, and whether the phone lacks either, so the page can say it needs the update.
 * A GPX course is a track and a FIT course is a course file; both labels come from the export
 * namespace, so each course format reads the same wherever it is offered.
 */
export function courseMenu(
  t: TFunction,
  queries: QueryClient,
  kind: CourseKind,
  id: string,
  sport: string | null,
  run: ReturnType<typeof useSingleExport>['run']
): { items: MenuItem[]; needsUpdate: boolean } {
  const gpx = courseListed(queries, kind, 'gpx');
  const fit = courseListed(queries, kind, 'fit');
  const items: MenuItem[] = [];
  if (gpx) {
    items.push({
      id: 'export-gpx',
      label: t('connectPage.export.gpxTrack'),
      onSelect: () => void run('gpx', () => exportCourse(queries, kind, 'gpx', id, sport), true),
    });
  }
  if (fit) {
    items.push({
      id: 'export-fit',
      label: t('connectPage.export.fitCourse'),
      onSelect: () => void run('fit', () => exportCourse(queries, kind, 'fit', id, sport), true),
    });
  }
  return { items, needsUpdate: !(gpx && fit) };
}
