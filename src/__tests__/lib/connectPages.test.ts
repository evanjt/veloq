/**
 * Scenario: the sidebar is the site map's table. Four groups, seventeen entries, each with its
 * address and the letter after `g`. An entry appears with the page that builds it, so the sidebar
 * holds the entries built so far, in the table's order.
 *
 * Expected behaviour: every built entry sits in the table's group, at its place in the order, with
 * its address and chord. Recordings is no sidebar entry: it renders inside Library and marks it,
 * and `g d` still opens it. The top bar's trail starts with the group of the entry the page marks.
 */

import { NAV, navGroup, pageFor, trail, type NavKey } from '../../../web/connect/pages';
import { LIBRARY_SECTIONS, shownLibrarySection } from '../../../web/connect/library';
import { chordTarget, digitTarget, pageHref } from '../../../web/connect/palette';
import { parse } from '../../../web/connect/router';
import { SETTINGS_SECTIONS, pane, shownSection } from '../../../web/connect/settings';

type Group = 'Training' | 'Analysis' | 'Strength' | 'foot';

const SITE_MAP: readonly { group: Group; address: string; chord: string }[] = [
  { group: 'Training', address: '#/activities', chord: 'f' },
  { group: 'Training', address: '#/calendar', chord: 'l' },
  { group: 'Training', address: '#/map', chord: 'm' },
  { group: 'Training', address: '#/routes', chord: 'r' },
  { group: 'Training', address: '#/sections', chord: 's' },
  { group: 'Analysis', address: '#/fitness', chord: 't' },
  { group: 'Analysis', address: '#/volume', chord: 'v' },
  { group: 'Analysis', address: '#/curves', chord: 'u' },
  { group: 'Analysis', address: '#/zones', chord: 'z' },
  { group: 'Analysis', address: '#/periods', chord: 'p' },
  { group: 'Analysis', address: '#/explore', chord: 'e' },
  { group: 'Analysis', address: '#/insights', chord: 'i' },
  { group: 'Strength', address: '#/strength', chord: 'x' },
  { group: 'Strength', address: '#/exercises', chord: 'y' },
  { group: 'Strength', address: '#/workouts', chord: 'w' },
  { group: 'foot', address: '#/library', chord: 'b' },
  { group: 'foot', address: '#/settings', chord: 'c' },
];

const GROUP_TITLE: Record<Group, string | null> = {
  Training: 'connectPage.nav.training',
  Analysis: 'connectPage.nav.analysis',
  Strength: 'connectPage.nav.strength',
  foot: null,
};

const entries = NAV.flatMap((group) =>
  group.entries.map((entry) => ({ ...entry, group: group.title }))
);

describe('the sidebar against the site map', () => {
  it('lists the built entries in the site map order, group, address and chord', () => {
    const built = entries;
    const expected = SITE_MAP.filter((row) => built.some((entry) => entry.href === row.address));
    expect(built.map((entry) => entry.href)).toEqual(expected.map((row) => row.address));
    for (const row of expected) {
      const entry = built.find((each) => each.href === row.address);
      expect({ address: row.address, chord: entry?.chord, group: entry?.group }).toEqual({
        address: row.address,
        chord: row.chord,
        group: GROUP_TITLE[row.group],
      });
    }
  });

  it('holds every entry it lists, and only those, under a site map address', () => {
    const addresses = new Set(SITE_MAP.map((row) => row.address));
    expect(entries.filter((entry) => !addresses.has(entry.href))).toEqual([]);
  });

  it('keeps the groups in the site map order, the foot last and untitled', () => {
    const order = ['Training', 'Analysis', 'Strength', 'foot'] as const;
    const titles = NAV.map((group) => group.title);
    expect(titles).toEqual(
      order
        .filter((group) => titles.includes(GROUP_TITLE[group] as never))
        .map((g) => GROUP_TITLE[g])
    );
  });

  it('lists no Recordings entry in Training, and no two entries share a chord', () => {
    expect(entries.some((entry) => entry.href === '#/recordings')).toBe(false);
    const chords = entries.map((entry) => entry.chord);
    expect(new Set(chords).size).toBe(chords.length);
  });

  it('sends the digit keys to the first ten entries in sidebar order', () => {
    const first: (NavKey | null)[] = entries.slice(0, 10).map((entry) => entry.key);
    const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map(digitTarget);
    expect(digits).toEqual([...first, ...Array<null>(10 - first.length).fill(null)]);
  });
});

describe('the Library page', () => {
  it('puts Library then Settings in the foot group', () => {
    const foot = NAV.find((group) => group.title === null);
    expect(foot?.entries.map((entry) => entry.href)).toEqual(['#/library', '#/settings']);
  });

  it('opens #/library on Status and marks the Library entry', () => {
    const route = parse('#/library');
    expect(pageFor(route)).toMatchObject({ key: 'library', nav: 'library' });
    expect(shownLibrarySection(route.id)).toBe('status');
    expect(shownLibrarySection(parse('#/library/backup').id)).toBe('backup');
  });

  it('marks the Library entry on the recordings pages and keeps their addresses', () => {
    expect(pageFor(parse('#/recordings'))).toMatchObject({ key: 'recordings', nav: 'library' });
    expect(pageFor(parse('#/recording/r1'))).toMatchObject({ key: 'recording', nav: 'library' });
    expect(chordTarget('d')).toBe('recordings');
    expect(pageHref('recordings')).toBe('#/recordings');
  });

  it('lists the six sections in order, Recordings at its own address', () => {
    expect(LIBRARY_SECTIONS.map((section) => section.href)).toEqual([
      '#/library/status',
      '#/library/sources',
      '#/recordings',
      '#/library/import',
      '#/library/export',
      '#/library/backup',
    ]);
  });

  it('is not found for a section it does not have', () => {
    expect(parse('#/library/nowhere').screen).toBe('notfound');
  });
});

describe('the top bar trail', () => {
  const groupOf = (hash: string) => navGroup(pageFor(parse(hash)).nav);

  it('starts a page with the group of the entry it marks', () => {
    expect(groupOf('#/activities')).toBe('connectPage.nav.training');
    expect(groupOf('#/activity/a1')).toBe('connectPage.nav.training');
    expect(groupOf('#/insights')).toBe('connectPage.nav.analysis');
    expect(groupOf('#/live')).toBe('connectPage.nav.strength');
    expect(groupOf('#/compare?kind=sections&ids=s1,s2')).toBe('connectPage.nav.training');
  });

  it('names no group for the foot and for a page that marks no entry', () => {
    expect(groupOf('#/settings')).toBeNull();
    expect(groupOf('#/settings/display-settings')).toBeNull();
    expect(groupOf('#/nowhere')).toBeNull();
  });
});

describe('the crumbs before the title', () => {
  const words: Record<string, string> = {
    'connectPage.nav.training': 'Training',
    'connectPage.nav.strength': 'Strength',
    'connectPage.strength.heading': 'Strength',
    'connectPage.library.activities': 'Activities',
    'connectPage.screens.settings': 'Settings',
  };
  const say = (key: string) => words[key] ?? key;
  const crumbs = (hash: string, title: string) => trail(pageFor(parse(hash)), title, say);

  it('reads the group, then the pages above, the group as text and the pages as links', () => {
    expect(crumbs('#/activities', 'Activities')).toEqual([{ text: 'Training', href: null }]);
    expect(crumbs('#/activity/a1', 'Morning loop')).toEqual([
      { text: 'Training', href: null },
      { text: 'Activities', href: '#/activities' },
    ]);
  });

  it('drops a group that reads the same as the crumb or title after it', () => {
    expect(crumbs('#/strength', 'Strength')).toEqual([]);
    expect(crumbs('#/live', 'Live session')).toEqual([{ text: 'Strength', href: '#/strength' }]);
  });

  it('gives a foot page only the pages above it', () => {
    expect(crumbs('#/settings', 'Settings')).toEqual([]);
    expect(crumbs('#/settings/display-settings', 'Display')).toEqual([
      { text: 'Settings', href: '#/settings' },
    ]);
  });
});

/**
 * The site map's Settings table, in its order. A section appears with the build that makes it, so
 * the list holds the ones built so far in this order, then the rows the site map moves to Library
 * into Devices, which stay until their new home renders them. Garmin, backup, import and export
 * and storage are Library sections, not Settings rows.
 */
const SETTINGS_SITE_MAP = [
  'this-browser',
  'thresholds-settings',
  'display-settings',
  'map-settings',
  'summary-card-settings',
  'notification-settings',
  'detection-settings',
  'linked-devices',
];
const SETTINGS_MOVING = new Set(['link-settings']);

describe('the settings sections against the site map', () => {
  const screens = SETTINGS_SECTIONS.map((section) => section.screen);

  it('lists the built sections in the site map order, ahead of the rows that move away', () => {
    const staying = screens.filter((screen) => !SETTINGS_MOVING.has(screen));
    expect(staying).toEqual(SETTINGS_SITE_MAP.filter((screen) => screens.includes(screen)));
    expect(screens.slice(0, staying.length)).toEqual(staying);
    expect(screens.filter((screen) => !SETTINGS_SITE_MAP.includes(screen))).toEqual(
      screens.filter((screen) => SETTINGS_MOVING.has(screen))
    );
  });

  it('lists no Garmin, backup, import or storage section', () => {
    for (const moved of [
      'garmin-settings',
      'backup-settings',
      'import-export',
      'cache-settings',
      'profile-settings',
    ]) {
      expect(screens).not.toContain(moved);
    }
  });

  it('opens #/settings on the first section, marked and titled as that section', () => {
    const route = parse('#/settings');
    expect(shownSection(route.id)).toBe(screens[0]);
    expect(pane(route.id)).toEqual(pane(screens[0]!));
    expect(pane(route.id).kind).toBe('readable');
  });

  it('keeps a named section, a phone-only screen and an unknown one as their own panes', () => {
    expect(shownSection('map-settings')).toBe('map-settings');
    expect(pane(parse('#/settings/sensor-settings').id).kind).toBe('phone');
    expect(pane(parse('#/settings/no-such-screen').id).kind).toBe('unknown');
  });
});
