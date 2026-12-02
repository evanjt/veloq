// The GPX and FIT actions of a route or section, as items of its header menu. Each is offered
// only where the phone lists the method that writes it; where either is missing, the page says
// the phone needs the update.

import { courseListed, exportCourse, type CourseKind } from '../courses';
import type { QueryClient } from '../query';
import type { MenuItem } from '../ui';
import type { useSingleExport } from '../useSingleExport';

/**
 * The course exports as header menu items, each present only where the phone lists the method
 * that writes it, and whether the phone lacks either, so the page can say it needs the update.
 */
export function courseMenu(
  queries: QueryClient,
  kind: CourseKind,
  id: string,
  sport: string | null,
  labels: { gpx: string; fit: string },
  run: ReturnType<typeof useSingleExport>['run']
): { items: MenuItem[]; needsUpdate: boolean } {
  const gpx = courseListed(queries, kind, 'gpx');
  const fit = courseListed(queries, kind, 'fit');
  const items: MenuItem[] = [];
  if (gpx) {
    items.push({
      id: 'export-gpx',
      label: labels.gpx,
      onSelect: () => void run('gpx', () => exportCourse(queries, kind, 'gpx', id, sport), true),
    });
  }
  if (fit) {
    items.push({
      id: 'export-fit',
      label: labels.fit,
      onSelect: () => void run('fit', () => exportCourse(queries, kind, 'fit', id, sport), true),
    });
  }
  return { items, needsUpdate: !(gpx && fit) };
}
