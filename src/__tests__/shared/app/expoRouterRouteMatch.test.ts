/**
 * Scenario: expo-router takes a route open as a link's target when the two share a name and, for
 * a dynamic route, its parameter, and it finds the parameter only in a name that is one dynamic
 * segment. A detail route named across a directory, `activity/[id]`, then matches whatever its
 * id, and a second activity opens inside the first.
 *
 * Expected behaviour: the installed resolver compares the two routes by name with every dynamic
 * segment filled from their params, so a second subject of the same route opens its own screen.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const projectRoot = join(__dirname, '../../../..');
const RESOLVER = 'build/global-state/resolveNavigationDestination.js';
const installed = readFileSync(join(projectRoot, 'node_modules/expo-router', RESOLVER), 'utf8');

/** The installed `routesMatch`, loaded on its own with the singular id it calls. */
function routesMatchOf(source: string) {
  const at = source.indexOf('function routesMatch(');
  const end = source.indexOf('\n}\n', at) + 2;
  const { getSingularId } = require('expo-router/build/utils/getSingularId');
  const { matchDynamicName } = require('expo-router/build/matchers');
  return new Function(
    '_getSingularId',
    '_matchers',
    `${source.slice(at, end)}; return routesMatch;`
  )({ getSingularId }, { matchDynamicName }) as (
    target: { name: string; params?: object },
    current: { name: string; params?: object }
  ) => boolean;
}

it('tells two subjects of a route named across a directory apart, and keeps one subject one', () => {
  const routesMatch = routesMatchOf(installed);
  const larch = { name: 'trail/[id]', params: { id: 'larch' } };
  const spruce = { name: 'trail/[id]', params: { id: 'spruce' } };

  expect(routesMatch(spruce, larch)).toBe(false);
  expect(routesMatch({ ...larch, params: { id: 'larch' } }, larch)).toBe(true);
  expect(
    routesMatch({ name: '[id]', params: { id: 'a' } }, { name: '[id]', params: { id: 'b' } })
  ).toBe(false);
  expect(routesMatch({ name: 'about' }, { name: 'about' })).toBe(true);
  expect(routesMatch({ name: 'about' }, { name: 'trail/[id]' })).toBe(false);
});
