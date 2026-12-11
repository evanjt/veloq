/**
 * Scenario: the connect page keeps its screen in `location.hash`, as a path
 * and a query that match the phone's own paths.
 *
 * Expected behaviour: a hash parses to its screen and query and writes back
 * byte for byte. An address no page is built for shows the not-found page and
 * writes back as it was given. The route is held, not shown, until the link is
 * connected, and a drop keeps it. A key typed in a text field does nothing.
 */

import {
  escapeTarget,
  keyAction,
  parse,
  queryValue,
  resolve,
  restore,
  write,
} from '../../../web/connect/router';
import { controlKeyLabel, sheetEntries } from '../../../web/connect/keySheet';
import { NAV, pageFor } from '../../../web/connect/pages';
import { digitOf } from '../../../web/connect/palette';

const HASHES = [
  '#/activities',
  '#/activities?range=thisYear&sport=ride&id=i42',
  '#/activity/demo-test-0',
  '#/map',
  '#/routes',
  '#/route/r%2F1',
  '#/sections',
  '#/section/s9',
  '#/fitness',
  '#/insights',
  '#/settings',
  '#/settings/units',
  '#/insights?type=strength&period=7d',
  '#/exercise/7',
  '#/recordings',
  '#/recording/rec%2F1',
  '#/activities?q=a%20b%26c',
];

describe('router paths', () => {
  vaultIt.each(HASHES)('%s parses and writes back byte for byte', (hash) => {
    expect(write(parse(hash))).toBe(hash);
  });

  vaultIt.each(['#/feed', '#/feed?range=thisYear&sport=ride'])(
    'the retired address %s opens the activities page and writes its new address',
    (hash) => {
      const route = parse(hash);
      expect(route.screen).toBe('activities');
      expect(write(route)).toBe(hash.replace('#/feed', '#/activities'));
    }
  );

  it.each([
    ['#/fitness?tab=calendar', '#/calendar?view=year'],
    ['#/fitness?tab=performance', '#/curves'],
    ['#/best-efforts', '#/curves'],
    ['#/fitness?tab=trends', '#/fitness'],
    ['#/fitness?tab=overview', '#/fitness'],
  ])('sends the retired address %s to %s', (from, to) => {
    expect(write(parse(from))).toBe(to);
  });

  it.each([
    [
      '#/fitness?tab=calendar&range=thisYear&sport=Run',
      '#/calendar?view=year&range=thisYear&sport=Run',
    ],
    ['#/fitness?range=thisYear&tab=performance&sport=Run', '#/curves?range=thisYear&sport=Run'],
    ['#/best-efforts?range=thisYear&tab=trends', '#/curves?range=thisYear'],
    ['#/fitness?sport=Swim&tab=trends', '#/fitness?sport=Swim'],
  ])('keeps the period and sport of the retired address %s', (from, to) => {
    expect(write(parse(from))).toBe(to);
  });

  it('has a page in the page table for every panel the fitness tabs handed over', () => {
    const owners = {
      'year heat map of days': 'calendar',
      'months and the week and year comparison': 'periods',
      'power and pace curves, best efforts': 'curves',
      'zone distribution': 'zones',
      'weekly hours and daily load': 'volume',
      'thresholds table and estimated FTP': 'settings',
    };
    for (const [panel, key] of Object.entries(owners)) {
      expect({ panel, key: pageFor(parse(`#/${key}`)).key }).toEqual({ panel, key });
    }
  });

  it('opens the page that owns each view the fitness tabs handed over', () => {
    expect(pageFor(parse('#/fitness?tab=calendar')).key).toBe('calendar');
    expect(pageFor(parse('#/fitness?tab=performance')).key).toBe('curves');
    expect(pageFor(parse('#/best-efforts')).key).toBe('curves');
    expect(pageFor(parse('#/fitness?tab=trends')).key).toBe('fitness');
  });

  vaultIt('reads the screen, id and query', () => {
    expect(parse('#/activities?range=thisYear&sport=ride')).toEqual({
      screen: 'activities',
      id: null,
      query: [
        ['range', 'thisYear'],
        ['sport', 'ride'],
      ],
    });
    const route = parse('#/activity/abc');
    expect(route).toMatchObject({ screen: 'activity', id: 'abc' });
    expect(queryValue(parse('#/activities?sport=run'), 'sport')).toBe('run');
    expect(queryValue(route, 'sport')).toBeNull();
  });

  vaultIt.each(['', '#', '#/'])('opens the activities page for the empty address %j', (hash) => {
    expect(write(parse(hash))).toBe('#/activities');
  });

  vaultIt.each([
    '#/nowhere',
    '#/no-such-page?x=1',
    '#/activty/123',
    '#/activity',
    '#/route',
    '#/map/extra',
    '#/activities/x/y',
    '#/route/%E0%A4%A',
    '#nope',
  ])('shows the not-found page for %j and writes the address back as given', (hash) => {
    const route = parse(hash);
    expect(route.screen).toBe('notfound');
    expect(pageFor(route).key).toBe('notfound');
    expect(write(route)).toBe(hash);
  });

  vaultIt.each([
    ['#/activities?=x', '#/activities'],
    ['#/map?=x', '#/map'],
  ])('drops only a query the router cannot decode: %j', (hash, kept) => {
    expect(write(parse(hash))).toBe(kept);
  });

  vaultIt('marks the sidebar entry each screen sits under', () => {
    expect(pageFor(parse('#/activity/a')).nav).toBe('feed');
    expect(pageFor(parse('#/section/s')).nav).toBe('sections');
    expect(pageFor(parse('#/settings/units')).nav).toBe('settings');
    expect(pageFor(parse('#/insights?type=strength')).nav).toBe('strength');
    expect(pageFor(parse('#/exercise/7')).nav).toBe('strength');
    expect(pageFor(parse('#/recordings')).nav).toBe('library');
    expect(pageFor(parse('#/recording/r1')).nav).toBe('library');
    expect(pageFor(parse('#/live')).nav).toBe('strength');
  });

  vaultIt('marks no sidebar entry on the not-found page', () => {
    expect(pageFor(parse('#/nowhere')).nav).toBeNull();
  });
});

describe('router and the link', () => {
  vaultIt('holds the route and shows nothing while the link is waiting', () => {
    const held = parse('#/fitness');
    const result = resolve('waiting', '#/map', held);
    expect(result.shown).toBeNull();
    expect(result.held).toBe(held);
  });

  vaultIt('applies the hash once connected', () => {
    const result = resolve('connected', '#/section/s9', null);
    expect(write(result.shown!)).toBe('#/section/s9');
    expect(result.held).toBe(result.shown);
  });

  vaultIt('keeps the hash through a drop and a reconnect', () => {
    let held = resolve('connected', '#/insights', null).held;
    held = resolve('waiting', '#/insights', held).held;
    held = resolve('connecting', '#/insights', held).held;
    expect(restore(held, '#/insights')).toBe('#/insights');
    expect(resolve('connected', '#/insights', held).shown).toEqual(parse('#/insights'));
  });

  vaultIt('restores from the address bar on a fresh load', () => {
    expect(restore(null, '#/map')).toBe('#/map');
    expect(restore(null, '')).toBe('#/activities');
  });
});

describe('router keys', () => {
  const press = (key: string, tagName = 'BODY') => keyAction({ key, target: { tagName } });

  vaultIt('reads a digit as the page at that place in the sidebar', () => {
    expect(press('1')).toEqual({ do: 'digit', digit: 1 });
    expect(press('9')).toEqual({ do: 'digit', digit: 9 });
    expect(press('0')).toEqual({ do: 'digit', digit: 0 });
  });

  vaultIt('maps search, close and help', () => {
    expect(press('/')).toEqual({ do: 'palette' });
    expect(press('Escape')).toEqual({ do: 'closeDetail' });
    expect(press('?')).toEqual({ do: 'help' });
  });

  vaultIt('maps j, k and the arrow keys to a step and Enter to open', () => {
    expect(press('j')).toEqual({ do: 'step', step: 'next' });
    expect(press('ArrowDown')).toEqual({ do: 'step', step: 'next' });
    expect(press('k')).toEqual({ do: 'step', step: 'previous' });
    expect(press('ArrowUp')).toEqual({ do: 'step', step: 'previous' });
    expect(press('Enter')).toEqual({ do: 'open' });
  });

  vaultIt.each(['INPUT', 'TEXTAREA', 'SELECT'])('does nothing in a %s', (tag) => {
    for (const key of ['1', '/', 'Escape', '?', 'j', 'ArrowDown', 'Enter'])
      expect(press(key, tag)).toBeNull();
  });

  vaultIt('does nothing in an editable region or with a modifier held', () => {
    expect(keyAction({ key: '1', target: { tagName: 'DIV', isContentEditable: true } })).toBeNull();
    expect(keyAction({ key: '1', ctrlKey: true, target: { tagName: 'BODY' } })).toBeNull();
  });
});

describe('escapeTarget', () => {
  const after = (hash: string, defaultPrevented = false) => {
    const target = escapeTarget(parse(hash), defaultPrevented);
    return target ? write(target) : null;
  };

  vaultIt('does nothing when an inner handler already took the key', () => {
    for (const hash of ['#/activities?id=a1', '#/routes?selected=r1', '#/sections?ids=a,b']) {
      expect(after(hash, true)).toBeNull();
    }
  });

  it('never leaves a full detail page', () => {
    for (const hash of [
      '#/activity/x',
      '#/route/x',
      '#/section/x',
      '#/exercise/x',
      '#/workout/x',
      '#/recording/x',
    ]) {
      expect(after(hash)).toBeNull();
    }
  });

  it('clears the preview of a list and keeps its filters', () => {
    expect(after('#/activities?id=a1&search=run')).toBe('#/activities?search=run');
    expect(after('#/routes?selected=r1')).toBe('#/routes');
    expect(after('#/sections?selected=s1')).toBe('#/sections');
  });

  it('clears the compare selection before the preview, then the preview', () => {
    const first = escapeTarget(parse('#/activities?id=a1&ids=a,b'), false);
    expect(first && write(first)).toBe('#/activities?id=a1');
    expect(first && escapeTarget(first, false)).toEqual(
      expect.objectContaining({ screen: 'activities', query: [] })
    );
  });

  vaultIt('does nothing on a list with nothing open', () => {
    expect(after('#/activities?search=run')).toBeNull();
    expect(after('#/recordings')).toBeNull();
  });
});

describe('the keys sheet', () => {
  const registered = [
    { keys: ['Ctrl', 'K'], label: 'connectPage.keys.palette', group: 'shell' },
    { keys: ['/'], label: 'connectPage.keys.search', group: 'shell' },
    { keys: ['?'], label: 'connectPage.keys.list', group: 'shell' },
    { keys: ['j', 'k'], label: 'connectPage.keys.step', group: 'page' },
    { keys: ['↑', '↓'], label: 'connectPage.keys.step', group: 'page' },
    { keys: ['Enter'], label: 'connectPage.keys.open', group: 'page' },
    { keys: ['Esc'], label: 'connectPage.keys.close', group: 'page' },
  ] as const;
  const listed = (on: boolean) =>
    sheetEntries(NAV, registered, on, digitOf).flatMap((entry) => [
      ...entry.keys,
      ...(entry.chord ?? []),
    ]);

  vaultIt('lists no character key with the single-key shortcuts off', () => {
    const keys = listed(false);
    for (const gone of ['j', 'k', '/', '?', 'g', '1']) expect(keys).not.toContain(gone);
    for (const kept of ['Esc', '↑', '↓', 'Enter', 'Ctrl']) expect(keys).toContain(kept);
  });

  vaultIt('lists the digits, chords and character keys with them on', () => {
    const keys = listed(true);
    for (const shown of ['j', 'k', '/', '?', 'g', '1']) expect(keys).toContain(shown);
  });

  vaultIt('names the Command key on an Apple platform and Ctrl elsewhere', () => {
    expect(controlKeyLabel('MacIntel')).not.toBe(controlKeyLabel('Win32'));
    expect(controlKeyLabel('Win32')).toBe('Ctrl');
  });
});
