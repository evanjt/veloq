import type { Href } from 'expo-router';

import { routeFromData } from '@/shared/app/entryRoutes';

/** The history page of one exercise: its category, and its name when the sets carry one. */
export function exerciseHistoryPath(category: number, name: number | null | undefined): Href {
  return routeFromData(
    name == null ? `/exercise/${category}` : `/exercise/${category}?name=${name}`
  );
}
