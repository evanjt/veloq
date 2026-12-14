// The connect page's map from an address to a page: which page a route is, the
// title the top bar gives it, the pages above it for the breadcrumb, and the
// sidebar entry that marks it. The sidebar's order and chords are the one table
// the digit keys, the `g` chords and the keys dialog all read. Pure, so a test
// reads it without a browser; the components each page renders are
// `pages/index.tsx`.

import type { ParseKeys } from 'i18next';

import { listHref } from './listMemory';
import { queryValue, type Route } from './router';
import type { RailIcon } from './RailGlyph';

export type PageKey =
  | 'feed'
  | 'calendar'
  | 'activity'
  | 'compare'
  | 'map'
  | 'routes'
  | 'sections'
  | 'fitness'
  | 'insights'
  | 'explore'
  | 'curves'
  | 'volume'
  | 'periods'
  | 'zones'
  | 'strength'
  | 'exercises'
  | 'exercise'
  | 'workouts'
  | 'live'
  | 'recordings'
  | 'recording'
  | 'library'
  | 'settings'
  | 'detection'
  | 'notfound';

/** A sidebar entry. */
export type NavKey =
  | 'feed'
  | 'calendar'
  | 'map'
  | 'routes'
  | 'sections'
  | 'fitness'
  | 'insights'
  | 'explore'
  | 'curves'
  | 'volume'
  | 'periods'
  | 'zones'
  | 'strength'
  | 'exercises'
  | 'workouts'
  | 'recordings'
  | 'library'
  | 'settings';

/** The pages that draw a map, whose route starts the renderer's load. */
export const MAP_PAGES: ReadonlySet<PageKey> = new Set<PageKey>([
  'activity',
  'compare',
  'map',
  'routes',
  'sections',
  'recording',
  'detection',
]);

export type Crumb = { title: ParseKeys; href: string };

export type PageInfo = {
  key: PageKey;
  /** The screen's name; for a detail page, what the top bar reads until the page names its thing. */
  title: ParseKeys;
  /** The sidebar entry that is marked while the page is on view; null marks none. */
  nav: NavKey | null;
  /** The pages above this one, outermost first. */
  parents: Crumb[];
  /** True when the page shows one named thing, whose name is the title. */
  named: boolean;
};

const ACTIVITIES: Crumb = {
  title: 'connectPage.library.activities',
  href: '#/activities',
};
const ROUTES: Crumb = { title: 'connectPage.routes.routes', href: '#/routes' };
const SECTIONS: Crumb = {
  title: 'connectPage.routes.sections',
  href: '#/sections',
};
// A crumb above a detail page returns to the list as this tab last showed it.
const ACTIVITIES_UP = (): Crumb => ({
  ...ACTIVITIES,
  href: listHref('activities'),
});
const ROUTES_UP = (): Crumb => ({ ...ROUTES, href: listHref('routes') });
const SECTIONS_UP = (): Crumb => ({ ...SECTIONS, href: listHref('sections') });
const CALENDAR: Crumb = {
  title: 'connectPage.calendar.heading',
  href: '#/calendar',
};
const STRENGTH: Crumb = {
  title: 'connectPage.strength.heading',
  href: '#/strength',
};
const EXERCISES: Crumb = {
  title: 'connectPage.strength.exercises',
  href: '#/exercises',
};
const WORKOUTS: Crumb = {
  title: 'connectPage.workouts.heading',
  href: '#/workouts',
};
const RECORDINGS: Crumb = {
  title: 'connectPage.recordings.heading',
  href: '#/recordings',
};
const LIBRARY: Crumb = {
  title: 'connectPage.screens.library',
  href: '#/library',
};
const SETTINGS: Crumb = {
  title: 'connectPage.screens.settings',
  href: '#/settings',
};
const DETECTION_SETTINGS: Crumb = {
  title: 'connectPage.settings.rows.detection',
  href: '#/settings/detection-settings',
};

const page = (
  key: PageKey,
  title: ParseKeys,
  nav: NavKey | null,
  rest: Partial<Pick<PageInfo, 'parents' | 'named'>> = {}
): PageInfo => ({ key, title, nav, parents: [], named: false, ...rest });

/** The route id a compare address names as where its set was chosen, or null. */
const compareOrigin = (route: Route): string | null => {
  const from = queryValue(route, 'from') ?? '';
  return from.startsWith('route:') && from.length > 'route:'.length
    ? from.slice('route:'.length)
    : null;
};

/** A compare page sits under the list of what it compares, or under the route it was chosen on. */
function comparePage(route: Route): PageInfo {
  const title = 'connectPage.compare.title';
  switch (queryValue(route, 'kind')) {
    case 'sections':
      return page('compare', title, 'sections', { parents: [SECTIONS_UP()] });
    case 'exercises':
      return page('compare', title, 'strength', { parents: [STRENGTH] });
    default: {
      const origin = compareOrigin(route);
      return origin
        ? page('compare', title, 'routes', {
            parents: [
              ROUTES_UP(),
              {
                title: 'connectPage.routes.unnamedRoute',
                href: `#/route/${encodeURIComponent(origin)}`,
              },
            ],
          })
        : page('compare', title, 'feed', { parents: [ACTIVITIES_UP()] });
    }
  }
}

/** The page a route is. An address no page is built for is the not-found page. */
export function pageFor(route: Route): PageInfo {
  switch (route.screen) {
    case 'activities':
      return page('feed', ACTIVITIES.title, 'feed');
    case 'activity':
      return page('activity', 'connectPage.activity.untitled', 'feed', {
        parents: [ACTIVITIES_UP()],
        named: true,
      });
    case 'compare':
      return comparePage(route);
    case 'calendar':
      return page('calendar', CALENDAR.title, 'calendar');
    case 'map':
      return page('map', 'connectPage.screens.map', 'map');
    case 'routes':
      return page('routes', ROUTES.title, 'routes');
    case 'route':
      return page('routes', 'connectPage.routes.unnamedRoute', 'routes', {
        parents: [ROUTES_UP()],
        named: true,
      });
    case 'sections':
      return page('sections', SECTIONS.title, 'sections');
    case 'section':
      return page('sections', 'connectPage.routes.unnamedSection', 'sections', {
        parents: [SECTIONS_UP()],
        named: true,
      });
    case 'fitness':
      return page('fitness', 'connectPage.screens.fitness', 'fitness');
    case 'insights':
      return queryValue(route, 'type') === 'strength'
        ? page('strength', STRENGTH.title, 'strength')
        : page('insights', 'connectPage.screens.insights', 'insights');
    case 'explore':
      return page('explore', 'connectPage.screens.explore', 'explore');
    case 'curves':
      return page('curves', 'connectPage.screens.curves', 'curves');
    case 'volume':
      return page('volume', 'connectPage.screens.volume', 'volume');
    case 'zones':
      return page('zones', 'connectPage.screens.zones', 'zones');
    case 'periods':
      return page('periods', 'connectPage.screens.periods', 'periods');
    case 'strength':
      return page('strength', STRENGTH.title, 'strength');
    case 'exercises':
      return page('exercises', EXERCISES.title, 'exercises');
    case 'exercise':
      return page('exercise', 'connectPage.strength.exercise', 'exercises', {
        parents: [EXERCISES],
        named: true,
      });
    case 'workouts':
      return page('workouts', WORKOUTS.title, 'workouts');
    case 'workout':
      return page('workouts', 'connectPage.workouts.building', 'workouts', {
        parents: [WORKOUTS],
        named: true,
      });
    case 'live':
      return page('live', 'connectPage.live.heading', 'strength', {
        parents: [STRENGTH],
      });
    case 'recordings':
      return page('recordings', RECORDINGS.title, 'library');
    case 'recording':
      return page('recording', 'connectPage.recordings.one', 'library', {
        parents: [RECORDINGS],
        named: true,
      });
    case 'library':
      return route.id
        ? page('library', LIBRARY.title, 'library', {
            parents: [LIBRARY],
            named: true,
          })
        : page('library', LIBRARY.title, 'library');
    case 'settings':
      return route.id
        ? page('settings', 'connectPage.screens.settings', 'settings', {
            parents: [SETTINGS],
            named: true,
          })
        : page('settings', 'connectPage.screens.settings', 'settings');
    case 'detection':
      return page('detection', 'connectPage.detectionLab.title', 'settings', {
        parents: [SETTINGS, DETECTION_SETTINGS],
      });
    default:
      return page('notfound', 'connectPage.notFound.title', null);
  }
}

/** One sidebar entry. */
export type NavEntry = {
  key: NavKey;
  href: string;
  title: ParseKeys;
  icon: RailIcon;
  /** The letter after `g` that goes to the page; no two entries share one. */
  chord: string;
};

/** A group of sidebar entries. A group with no title is set apart at the foot. */
export type NavGroup = { title: ParseKeys | null; entries: NavEntry[] };

/** The sidebar: the athlete's data, its analysis, the strength pages, then settings at the foot. */
export const NAV: NavGroup[] = [
  {
    title: 'connectPage.nav.training',
    entries: [
      {
        key: 'feed',
        href: '#/activities',
        title: ACTIVITIES.title,
        icon: 'feed',
        chord: 'f',
      },
      {
        key: 'calendar',
        href: CALENDAR.href,
        title: CALENDAR.title,
        icon: 'calendar',
        chord: 'l',
      },
      {
        key: 'map',
        href: '#/map',
        title: 'connectPage.screens.map',
        icon: 'map',
        chord: 'm',
      },
      {
        key: 'routes',
        href: '#/routes',
        title: ROUTES.title,
        icon: 'routes',
        chord: 'r',
      },
      {
        key: 'sections',
        href: '#/sections',
        title: SECTIONS.title,
        icon: 'sections',
        chord: 's',
      },
    ],
  },
  {
    title: 'connectPage.nav.analysis',
    entries: [
      {
        key: 'fitness',
        href: '#/fitness',
        title: 'connectPage.screens.fitness',
        icon: 'fitness',
        chord: 't',
      },
      {
        key: 'volume',
        href: '#/volume',
        title: 'connectPage.screens.volume',
        icon: 'volume',
        chord: 'v',
      },
      {
        key: 'curves',
        href: '#/curves',
        title: 'connectPage.screens.curves',
        icon: 'curves',
        chord: 'u',
      },
      {
        key: 'zones',
        href: '#/zones',
        title: 'connectPage.screens.zones',
        icon: 'zones',
        chord: 'z',
      },
      {
        key: 'periods',
        href: '#/periods',
        title: 'connectPage.screens.periods',
        icon: 'periods',
        chord: 'p',
      },
      {
        key: 'explore',
        href: '#/explore',
        title: 'connectPage.screens.explore',
        icon: 'explore',
        chord: 'e',
      },
      {
        key: 'insights',
        href: '#/insights',
        title: 'connectPage.screens.insights',
        icon: 'insights',
        chord: 'i',
      },
    ],
  },
  {
    title: 'connectPage.nav.strength',
    entries: [
      {
        key: 'strength',
        href: STRENGTH.href,
        title: STRENGTH.title,
        icon: 'strength',
        chord: 'x',
      },
      {
        key: 'exercises',
        href: EXERCISES.href,
        title: EXERCISES.title,
        icon: 'exercises',
        chord: 'y',
      },
      {
        key: 'workouts',
        href: '#/workouts',
        title: WORKOUTS.title,
        icon: 'workouts',
        chord: 'w',
      },
    ],
  },
  {
    title: null,
    entries: [
      {
        key: 'library',
        href: '#/library',
        title: LIBRARY.title,
        icon: 'library',
        chord: 'b',
      },
      {
        key: 'settings',
        href: '#/settings',
        title: SETTINGS.title,
        icon: 'settings',
        chord: 'c',
      },
    ],
  },
];

/**
 * A page a `g` chord opens that the sidebar does not list, because it renders inside the entry
 * that marks it.
 */
export const CHORD_ONLY: readonly NavEntry[] = [
  {
    key: 'recordings',
    href: '#/recordings',
    title: RECORDINGS.title,
    icon: 'recordings',
    chord: 'd',
  },
];

/** The title of the sidebar group the entry sits in: the first crumb of the top bar's trail. The foot has none. */
export function navGroup(nav: NavKey | null): ParseKeys | null {
  return NAV.find((group) => group.entries.some((entry) => entry.key === nav))?.title ?? null;
}

/** One crumb of the top bar's trail: a group is text, a page above is a link. */
export type TrailCrumb = { text: string; href: string | null };

/**
 * The crumbs the top bar reads before the page's title: the sidebar group, then the pages above.
 * A group that reads the same as what follows it is dropped, so Strength is not said twice.
 */
export function trail(
  page: PageInfo,
  title: string,
  say: (key: ParseKeys) => string
): TrailCrumb[] {
  const parents = page.parents.map((crumb) => ({
    text: say(crumb.title),
    href: crumb.href,
  }));
  const group = navGroup(page.nav);
  const next = parents[0]?.text ?? title;
  return group && say(group) !== next ? [{ text: say(group), href: null }, ...parents] : parents;
}

/** The list a detail page returns to: the nearest page above it, at the address it was left at. */
export function backLink(
  page: PageInfo,
  say: (key: ParseKeys) => string
): { list: string; href: string } | null {
  const parent = page.parents[page.parents.length - 1];
  return parent ? { list: say(parent.title), href: parent.href } : null;
}
