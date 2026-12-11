/**
 * Scenario: two attempts of a route are selected on the route page, the selection being the `ids`
 * the address carries.
 *
 * Expected behaviour: each selected attempt row carries a swatch in its compare colour, and the
 * map is told the selected attempts in selection order, which it draws as its own layers in those
 * colours; no overlay element is drawn over it. A page without the selection draws neither.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { RoutesMap } from '../../../web/connect/map/RoutesMap';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import type { Route } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

const LIST = {
  groups: [],
  filteredGroupCount: 0,
  hasMoreGroups: false,
  sections: [],
  filteredSectionCount: 0,
  hasMoreSections: false,
};

async function settle() {
  for (let at = 0; at < 4; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** Each row that carries a swatch, with the swatch's colour class. */
const swatches = (root: ReactTestRenderer) =>
  root.root
    .findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined)
    .flatMap((row) =>
      row
        .findAll(
          (node) => node.type === 'span' && String(node.props.className).startsWith('swatch')
        )
        .map((node) => ({
          row: row.props['data-row'],
          colour: String(node.props.className).replace('swatch ', ''),
        }))
    );

const overlays = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.props.id === 'compare-overlay');

describe('the route page with two attempts selected', () => {
  const ROUTE_LIST = {
    ...LIST,
    groups: [
      {
        groupId: 'r1',
        customName: 'Loop',
        distanceMeters: 1000,
        activityCount: 3,
        sportTypes: ['Ride'],
      },
    ],
    filteredGroupCount: 1,
  };
  const ATTEMPT = (activityId: string, movingTime: number, date: number) => ({
    activityId,
    name: activityId,
    date,
    speed: 3,
    movingTime,
  });
  const routeSession = () =>
    fakePhone(async (method: string) => {
      if (method === 'routes.screen') return ROUTE_LIST;
      if (method === 'route.detail') {
        return {
          group: { customName: 'Loop', activityIds: ['a1', 'a2', 'a3'] },
          distanceMeters: 1000,
          elevationGainMeters: 10,
          excludedAttempts: [],
        };
      }
      if (method === 'route.performance') {
        return {
          chartData: { points: [] },
          histograms: { forward: null, reverse: null },
          recordProgression: { forward: [], reverse: [] },
          trendCurves: { forwardTime: null },
          curves: null,
          curvesPending: false,
        };
      }
      if (method === 'route.attempts') {
        return {
          best: { activityId: 'a2' },
          performances: [
            ATTEMPT('a1', 300, 1_700_000_000),
            ATTEMPT('a2', 280, 1_700_100_000),
            ATTEMPT('a3', 310, 1_700_200_000),
          ],
        };
      }
      throw new Error(`unexpected read ${method}`);
    });
  const routeAt = (ids: string | null): Route => ({
    screen: 'route',
    id: 'r1',
    query: ids === null ? [] : [['ids', ids]],
  });

  it('shows a swatch on each selected attempt and hands the map the selection, with no overlay', async () => {
    const session = routeSession();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(session.wrap(<RoutesPage route={routeAt('a1,a2')} />));
    });
    await settle();
    expect(swatches(root)).toEqual([
      { row: 'a2', colour: 'line-1' },
      { row: 'a1', colour: 'line-0' },
    ]);
    expect(root.root.findByType(RoutesMap).props.selected).toEqual(['a1', 'a2']);
    expect(overlays(root)).toEqual([]);
    root.unmount();
  });

  vaultIt('draws neither a swatch nor an overlay without a selection', async () => {
    const session = routeSession();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(session.wrap(<RoutesPage route={routeAt(null)} />));
    });
    await settle();
    expect(swatches(root)).toEqual([]);
    expect(root.root.findByType(RoutesMap).props.selected).toEqual([]);
    expect(overlays(root)).toEqual([]);
    root.unmount();
  });
});
