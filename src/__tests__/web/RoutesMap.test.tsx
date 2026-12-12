import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { RoutesMap } from '../../../web/connect/map/RoutesMap';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import { fakePhone } from '../__shared__/connectPhone';
import { SectionsPage } from '../../../web/connect/pages/SectionsPage';
import { parse, write, type Route } from '../../../web/connect/router';
import { fromRoute, opening, queryFor, toRoute } from '../../../web/connect/routesList';
import { ToastProvider } from '../../../web/connect/ui';
import { createWithKit } from '../__shared__/connectKit';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

jest.mock('@mantine/notifications', () =>
  require('../__shared__/moduleVariants').variants(
    '@mantine/notifications',
    [
      () => jest.requireActual('@mantine/notifications'),
      () => ({
        ...jest.requireActual('@mantine/notifications'),
        ...require('../__shared__/connectNotificationsStandIn'),
      }),
    ],
    1
  )
);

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

const LISTConnectPageRoutesColumns = {
  groups: [
    {
      groupId: 'g1',
      customName: 'Lake loop',
      distanceMeters: 5000,
      activityCount: 4,
      bestTime: 600,
      sportTypes: ['Ride'],
    },
    {
      groupId: 'g2',
      customName: 'Hill loop',
      distanceMeters: 9000,
      activityCount: 2,
      bestTime: null,
      sportTypes: ['Run'],
    },
  ],
  filteredGroupCount: 2,
  hasMoreGroups: false,
  sections: [
    {
      id: 's1',
      name: 'Col',
      distanceMeters: 1000,
      visitCount: 3,
      sportTypes: ['Ride'],
      avgGradePercent: null,
      trend: null,
      bestTimeSecs: null,
      lastAttempt: null,
    },
  ],
  filteredSectionCount: 1,
  hasMoreSections: false,
};

function fakeSession() {
  return fakePhone(async (method: string) => {
    if (method === 'routes.screen') return LISTConnectPageRoutesColumns;
    throw new Error(`unexpected read ${method}`);
  });
}

const rowsIn = (root: ReactTestRenderer, pane: string) =>
  root.root
    .findAll((node) => node.type === 'div' && node.props.id === pane)
    .flatMap((div) =>
      div.findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined)
    )
    .map((row) => row.props['data-row']);

const ADDRESS = '#/routes?rsort=name:asc&q=loop&ssort=distance:desc&sq=col&chips=custom';

afterAll(settleVariants);

describe('connectPagePassCompare', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 0);
  });

  /**
   * Scenario: two attempts of a route are selected on the route page, the selection being the `ids`
   * the address carries.
   *
   * Expected behaviour: each selected attempt row carries a swatch in its compare colour, and the
   * map is told the selected attempts in selection order, which it draws as its own layers in those
   * colours; no overlay element is drawn over it. A page without the selection draws neither.
   */

  /** Each row that carries a swatch, with the swatch's colour class. */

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
});

describe('connectPageRoutesColumns', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 1);
  });

  /**
   * Scenario: the routes page and the sections page each draw their own list
   * beside the map, with its own sort, search and chips and its own selected row.
   *
   * Expected behaviour: one engine read carries both lists' queries; the page
   * draws the list it is on from the reply and not the other; the address keeps
   * both lists' states and both selections.
   */

  describe('the routes and sections pages', () => {
    it('draws the list of the page it is on from one read carrying both queries', async () => {
      const session = fakeSession();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(session.wrap(<RoutesPage route={parse(ADDRESS)} />));
      });
      await settle();
      expect(rowsIn(root, 'routes-list')).toEqual(['g1', 'g2']);
      const reads = session.callsOf('routes.screen');
      expect(reads).toHaveLength(1);
      expect(reads[0]?.params).toMatchObject({
        groupSort: 'name',
        groupSearch: 'loop',
        sectionSort: 'distance',
        sectionSearch: 'col',
        sectionFilters: { hideAuto: true, hideDisabled: true },
      });
      root.unmount();
    });
  });

  describe('the Sort menu', () => {
    const textOf = (node: ReactTestInstance | string): string =>
      typeof node === 'string' ? node : node.children.map(textOf).join('');
    const sortMenus = (root: ReactTestRenderer) =>
      root.root.findAll(
        (node) => node.type === 'button' && textOf(node) === 'connectPage.routes.sort'
      );

    vaultIt('is drawn on the sections list only, for the order that has no column', async () => {
      const session = fakeSession();
      let sections!: ReactTestRenderer;
      await act(async () => {
        sections = create(session.wrap(<SectionsPage route={parse('#/sections')} />));
      });
      await settle();
      expect(sortMenus(sections)).toHaveLength(1);
      sections.unmount();

      let routes!: ReactTestRenderer;
      await act(async () => {
        routes = create(session.wrap(<RoutesPage route={parse('#/routes')} />));
      });
      await settle();
      expect(sortMenus(routes)).toHaveLength(0);
      routes.unmount();
    });
  });

  describe('the routes list header sort', () => {
    const header = (root: ReactTestRenderer, name: string) =>
      root.root
        .findAll((node) => node.type === 'th')
        .find((th) => th.findAll((n) => n.children.includes(name)).length > 0)!;

    it('reverses the order in the address when the sorted header is pressed again', async () => {
      const stand = { hash: '' };
      (globalThis as { location?: unknown }).location = stand;
      try {
        const session = fakeSession();
        let root!: ReactTestRenderer;
        await act(async () => {
          root = create(session.wrap(<RoutesPage route={parse('#/routes?rsort=distance:desc')} />));
        });
        await settle();
        expect(header(root, 'connectPage.routes.sortDistance').props['aria-sort']).toBe(
          'descending'
        );

        act(() =>
          header(root, 'connectPage.routes.sortDistance')
            .findByProps({ 'data-kit': 'sort' })
            .props.onClick()
        );
        expect(stand.hash).toBe('#/routes?rsort=distance%3Aasc');

        act(() =>
          header(root, 'connectPage.routes.sortName')
            .findByProps({ 'data-kit': 'sort' })
            .props.onClick()
        );
        expect(stand.hash).toBe('#/routes?rsort=name%3Aasc');
        root.unmount();
      } finally {
        delete (globalThis as { location?: unknown }).location;
      }
    });
  });

  describe('the routes list best time column', () => {
    const cellTexts = (root: ReactTestRenderer) =>
      root.root.findAll((node) => node.type === 'td').map((cell) => cell.children.join(''));

    vaultIt('is hidden at first and draws each route best time once shown', async () => {
      const session = fakeSession();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(session.wrap(<RoutesPage route={parse('#/routes')} />));
      });
      await settle();
      expect(cellTexts(root)).not.toContain('10 min');

      act(() =>
        root.root
          .findAll((node) => node.type === 'button' && node.props['aria-expanded'] !== undefined)[0]
          .props.onClick()
      );
      const box = root.root
        .findAll((node) => node.type === 'label')
        .find(
          (label) => label.findAll((n) => n.children.includes('connectPage.routes.bestTime')).length
        )!
        .findByType('input');
      act(() => box.props.onChange());

      expect(cellTexts(root)).toContain('10 min');
      root.unmount();
    });
  });

  describe('the address with both lists', () => {
    it('round-trips each list state and each selection', () => {
      const route: Route = parse(`${ADDRESS}&section=s1`.replace('#/routes', '#/route/g2'));
      const page = fromRoute(route);
      expect(page?.routes).toMatchObject({ sort: 'name', search: 'loop', selected: 'g2' });
      expect(page?.sections).toMatchObject({
        sort: 'distance',
        search: 'col',
        chips: ['custom'],
        selected: 's1',
      });
      expect(parse(write(toRoute(page!)))).toEqual(route);
    });

    vaultIt('leaves the other list at its opening state', () => {
      const page = fromRoute(parse('#/sections?q=col'))!;
      expect(page.routes).toEqual(opening('routes'));
      expect(queryFor(page)).toMatchObject({
        groupSort: 'activities',
        groupSearch: '',
        sectionSearch: 'col',
      });
    });
  });

  describe('the sections list over a collection longer than one page', () => {
    const SECTIONS = Array.from({ length: 230 }, (_, at) => ({
      id: `s${at}`,
      name: `Climb ${at}`,
      distanceMeters: 1000,
      visitCount: 1,
      sportTypes: ['Ride'],
      encodedPolyline: '',
      avgGradePercent: null,
      trend: null,
      bestTimeSecs: null,
      lastAttempt: null,
      isUserDefined: false,
      disabled: false,
      isLift: false,
    }));

    const phone = () =>
      fakePhone(async (method: string, params: object) => {
        if (method !== 'routes.screen') throw new Error(`unexpected read ${method}`);
        const { sectionOffset, sectionLimit } = params as {
          sectionOffset: number;
          sectionLimit: number;
        };
        return {
          ...LISTConnectPageRoutesColumns,
          groups: [],
          sections: SECTIONS.slice(sectionOffset, sectionOffset + sectionLimit),
          filteredSectionCount: SECTIONS.length,
          sectionCount: SECTIONS.length,
          hasMoreSections: sectionOffset + sectionLimit < SECTIONS.length,
        };
      });

    beforeEach(() => {
      // The tab strip and the kit read the address and the window's listeners off `window`.
      (globalThis as { window?: unknown }).window = {
        location: { hash: '#/sections', assign: () => undefined },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      (globalThis as { document?: unknown }).document = { activeElement: null };
    });

    afterEach(() => {
      delete (globalThis as { window?: unknown }).window;
      delete (globalThis as { document?: unknown }).document;
    });

    const sections = (session: ReturnType<typeof phone>) =>
      createWithKit(
        <ToastProvider dismissLabel="dismiss">
          {session.wrap(<SectionsPage route={parse('#/sections')} />)}
        </ToastProvider>
      );

    vaultIt(
      'opens on the name, distance, traversals and best, the rest under Columns',
      async () => {
        const session = phone();
        let root!: ReactTestRenderer;
        await act(async () => {
          root = sections(session);
        });
        await settle();
        const textOf = (node: ReactTestInstance | string): string =>
          typeof node === 'string' ? node : node.children.map(textOf).join('');
        const heads = root.root
          .findAll((node) => node.type === 'th' && node.props.scope === 'col')
          .map((node) => textOf(node).replace(/[↕▲▼]/g, '').trim())
          .filter((text) => text !== '');
        expect(heads).toEqual([
          'connectPage.routes.sortName',
          'connectPage.routes.sortDistance',
          'connectPage.routes.traversals',
          'connectPage.sections.best',
        ]);
        root.unmount();
      }
    );

    vaultIt(
      'holds the page header to one row: the view switch, the filter, the Show and Sort menus',
      async () => {
        const session = phone();
        let root!: ReactTestRenderer;
        await act(async () => {
          root = sections(session);
        });
        await settle();
        const bar = root.root.find(
          (node) => node.type === 'div' && node.props.className === 'filter-bar'
        );
        const named = (kind: string) =>
          bar.findAll((node) => node.type === 'button' && node.props['data-kit'] === kind);
        expect(named('chip')).toHaveLength(0);
        const textOf = (node: ReactTestInstance | string): string =>
          typeof node === 'string' ? node : node.children.map(textOf).join('');
        const menus = bar
          .findAll((node) => node.type === 'button' && node.props['aria-haspopup'] === 'menu')
          .map((node) => textOf(node));
        expect(menus).toEqual(['connectPage.routes.show', 'connectPage.routes.sort']);
        expect(bar.findAll((node) => node.props.role === 'radiogroup')).toHaveLength(1);
        expect(bar.findAll((node) => node.props['data-kit'] === 'list-filter')).toHaveLength(1);
        root.unmount();
      }
    );

    it('reads page after page until the last is short, and holds every row with no more note', async () => {
      const session = phone();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = sections(session);
      });
      await settle();
      expect(
        session
          .callsOf('routes.screen')
          .map((call) => (call.params as { sectionOffset: number }).sectionOffset)
      ).toEqual([0, 100, 200]);
      const table = root.root.findAll(
        (node) => node.type === 'table' && node.props.id === 'sections'
      )[0];
      expect(table.props['aria-rowcount']).toBe(231);
      expect(JSON.stringify(root.toJSON())).not.toContain('connectPage.routes.more');
      root.unmount();
    });

    it('lights and mounts the row of the line the pointer is on, however far down it is', async () => {
      const session = phone();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = sections(session);
      });
      await settle();
      const rows = () =>
        root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] === 's199');
      expect(rows()).toHaveLength(0);
      act(() => root.root.findByType(RoutesMap).props.onHoverRow('s199'));
      expect(rows()).toHaveLength(1);
      expect(rows()[0].props['data-lit']).toBe(true);
      act(() => root.root.findByType(RoutesMap).props.onHoverRow(null));
      expect(rows()[0]?.props['data-lit']).toBeUndefined();
      root.unmount();
    });
  });

  describe('a routes list the search leaves empty', () => {
    const EMPTY = {
      ...LISTConnectPageRoutesColumns,
      groups: [],
      filteredGroupCount: 0,
      sections: [],
      filteredSectionCount: 0,
      groupCount: 3,
      sectionCount: 3,
    };

    vaultIt(
      'keeps the search field and the table, and one clear control puts the address back',
      async () => {
        const stand = { hash: '' };
        (globalThis as { location?: unknown }).location = stand;
        try {
          const session = fakePhone(async (method: string) => {
            if (method === 'routes.screen') return EMPTY;
            throw new Error(`unexpected read ${method}`);
          });
          let root!: ReactTestRenderer;
          await act(async () => {
            root = create(session.wrap(<RoutesPage route={parse('#/routes?q=zzz')} />));
          });
          await settle();
          const page = root.root.findByProps({ id: 'routes-page' });
          expect(page.findAll((node) => node.props['data-kit'] === 'list-filter')).not.toHaveLength(
            0
          );
          const list = root.root.findByProps({ id: 'routes-list' });
          expect(list.findAll((node) => node.type === 'table')).not.toHaveLength(0);
          expect(
            list.findAll((node) => node.type === 'tr' && node.props.role === 'status')
          ).toHaveLength(1);
          const clear = list.findAll(
            (node) =>
              typeof node.type === 'string' && node.props['data-clear-filters'] !== undefined
          );
          expect(clear).toHaveLength(1);
          act(() => clear[0]!.props.onClick());
          expect(stand.hash).not.toContain('q=');
          root.unmount();
        } finally {
          delete (globalThis as { location?: unknown }).location;
        }
      }
    );
  });
});
