import type { Href } from 'expo-router';
import type { RoutePath } from '@/shared/app/navigation';

/** A route that exists only in a test's own router tree, so no file under `src/app` declares it. */
export function testRoute(path: string): Href {
  return path as Href;
}

/** The same as `testRoute`, for a field that reads its route as text. */
export function testRoutePath(path: string): RoutePath {
  return path as RoutePath;
}
