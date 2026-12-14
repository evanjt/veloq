import { act, type ReactTestRenderer, create as createConnectPageOrder } from 'react-test-renderer';
import {
  parse,
  write,
  formatOrder,
  parseOrder,
  escapeTarget,
  keyAction,
  queryValue,
  resolve,
  restore,
} from '../../../web/connect/router';
import { FILTER_PAUSE_MS, useFilterDraft } from '../../../web/connect/useFilterDraft';
import { DataTable, type Column, type TableLabels } from '../../../web/connect/ui/DataTable';
import {
  filterCount,
  matchesFilter,
  readFilterText,
  withFilterText,
} from '../../../web/connect/ui/filterText';
import { createWithKit as create } from '../__shared__/connectKit';
import { fromRoute, toRoute } from '../../../web/connect/routesList';
import { controlKeyLabel, sheetEntries } from '../../../web/connect/keySheet';
import { NAV, pageFor } from '../../../web/connect/pages';
import { digitOf } from '../../../web/connect/palette';

type Item = { id: string; name: string };

const columns: Column<Item>[] = [{ key: 'name', header: 'Name', cell: (row) => row.name }];

const labels: TableLabels = {
  count: (rows) => `${rows} rows`,
  selected: (count) => `${count} selected`,
  clearSelection: 'Clear',
  selectAll: 'Select all',
  columns: 'Columns',
};

function mount(onChange: (text: string) => void, value = '', shown = 2, total = 5) {
  let root!: ReactTestRenderer;
  act(() => {
    root = create(
      <DataTable
        label="Things"
        tableId="things"
        labels={labels}
        columns={columns}
        rows={[
          { id: 'a', name: 'Alpha' },
          { id: 'b', name: 'Beta' },
        ]}
        rowKey={(row) => row.id}
        filter={{
          label: 'Filter things',
          clearLabel: 'Clear filter',
          value,
          onChange,
          count: { shown, total },
          countText: (count) => `${count.shown} of ${count.total}`,
        }}
      />
    );
  });
  return root;
}

const COLUMNS = ['date', 'time', 'delta'] as const;

const DEFAULT = { column: 'date', descending: true } as const;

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

describe('connectListFilter', () => {
  /**
   * Scenario: a collection page filters its rows by text typed into a field in the table's own
   * toolbar, and the text is kept in the address so a reload or a shared link restores it.
   *
   * Expected behaviour: the text is read from and written to the hash as `q=`, leaving every other
   * key where it was, and an empty or blank text leaves no key; a row matches when every word of
   * the text is found in one of its fields; the count reads "N of M" in a polite live region; the
   * field sits in a `search` landmark inside the table's toolbar and reports each keystroke.
   */

  describe('the filter text in the address', () => {
    it('reads q from the hash and nothing from a hash without it', () => {
      expect(readFilterText(parse('#/routes?q=lake%20loop&rsort=name'))).toBe('lake loop');
      expect(readFilterText(parse('#/routes?rsort=name'))).toBe('');
      expect(readFilterText(parse('#/routes'))).toBe('');
    });

    it('writes q beside the keys already there and removes it for an empty or blank text', () => {
      const held = parse('#/activities?range=thisYear&sport=run');
      const typed = withFilterText(held, 'hill');
      expect(typed.query).toEqual([
        ['range', 'thisYear'],
        ['sport', 'run'],
        ['q', 'hill'],
      ]);
      expect(withFilterText(typed, 'hill climb').query.map(([key]) => key)).toEqual([
        'range',
        'sport',
        'q',
      ]);
      expect(withFilterText(typed, '').query).toEqual(held.query);
      expect(withFilterText(typed, '   ').query).toEqual(held.query);
    });

    vaultIt('round-trips text that needs escaping', () => {
      const text = 'a&b=c #1';
      const hash = write(withFilterText(parse('#/routes'), text));
      expect(hash).toBe('#/routes?q=a%26b%3Dc%20%231');
      expect(readFilterText(parse(hash))).toBe(text);
    });
  });

  describe('matchesFilter', () => {
    vaultIt('matches every row for an empty text', () => {
      expect(matchesFilter('', ['Lake loop'])).toBe(true);
      expect(matchesFilter('  ', [])).toBe(true);
    });

    it('matches case-insensitively across fields, every word needing a field', () => {
      expect(matchesFilter('LAKE', ['Lake loop', 'Ride'])).toBe(true);
      expect(matchesFilter('lake ride', ['Lake loop', 'Ride'])).toBe(true);
      expect(matchesFilter('lake run', ['Lake loop', 'Ride'])).toBe(false);
      expect(matchesFilter('lake', [null, undefined, 'Hill loop'])).toBe(false);
    });
  });

  describe('filterCount', () => {
    vaultIt('never reports more shown than held', () => {
      expect(filterCount(3, 10)).toEqual({ shown: 3, total: 10 });
      expect(filterCount(12, 10)).toEqual({ shown: 12, total: 12 });
    });
  });

  describe('the filter in a table toolbar', () => {
    vaultIt(
      'draws a search landmark with a named field and the count in a polite live region',
      () => {
        const root = mount(() => undefined);
        const landmark = root.root.findByProps({ role: 'search' });
        const input = landmark.findByType('input');
        expect(input.props['aria-label']).toBe('Filter things');
        expect(input.props.placeholder).toBe('Filter things');
        const live = landmark.findByProps({ 'aria-live': 'polite' });
        expect(live.children.join('')).toBe('2 of 5');
        // The toolbar's own row count gives way to the filter's.
        expect(root.root.findAll((node) => node.props.role === 'status')).toHaveLength(0);
      }
    );

    vaultIt('sits in the toolbar above the table, not beside the page', () => {
      const root = mount(() => undefined);
      const bar = root.root.findByProps({ 'data-kit': 'table-bar' });
      expect(bar.findAllByProps({ role: 'search' }).length).toBeGreaterThan(0);
    });

    it('reports each keystroke, and a clear button appears only once there is text', () => {
      const typed: string[] = [];
      const empty = mount((text) => typed.push(text));
      act(() => {
        empty.root.findByType('input').props.onChange({ currentTarget: { value: 'be' } });
      });
      expect(typed).toEqual(['be']);
      expect(empty.root.findAllByProps({ 'aria-label': 'Clear filter' })).toHaveLength(0);

      const held = mount((text) => typed.push(text), 'be');
      act(() => {
        held.root.findByProps({ 'aria-label': 'Clear filter' }).props.onClick();
      });
      expect(typed).toEqual(['be', '']);
    });

    vaultIt(
      'keeps the toolbar and the field when the filter leaves no rows, so it can be cleared',
      () => {
        let root!: ReactTestRenderer;
        act(() => {
          root = create(
            <DataTable
              label="Things"
              labels={labels}
              columns={columns}
              rows={[]}
              rowKey={(row: Item) => row.id}
              filter={{
                label: 'Filter things',
                clearLabel: 'Clear filter',
                value: 'zzz',
                onChange: () => undefined,
                count: { shown: 0, total: 5 },
                countText: (count) => `${count.shown} of ${count.total}`,
              }}
            />
          );
        });
        expect(root.root.findAllByType('input')).toHaveLength(1);
        expect(root.root.findByProps({ 'aria-live': 'polite' }).children.join('')).toBe('0 of 5');
      }
    );
  });

  describe('the filter draft', () => {
    type Draft = { text: string; set: (text: string) => void };

    function mountDraft(committed: string, commit: (text: string) => void) {
      const draft: Draft = { text: '', set: () => undefined };
      function Probe(props: { committed: string }) {
        const [text, set] = useFilterDraft(props.committed, commit);
        draft.text = text;
        draft.set = set;
        return null;
      }
      let root!: ReactTestRenderer;
      act(() => {
        root = create(<Probe committed={committed} />);
      });
      return {
        draft,
        setCommitted: (next: string) => act(() => root.update(<Probe committed={next} />)),
      };
    }

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('shows each keystroke at once and commits only the text typing paused on', () => {
      const commits: string[] = [];
      const { draft } = mountDraft('', (text) => commits.push(text));
      act(() => draft.set('h'));
      act(() => jest.advanceTimersByTime(FILTER_PAUSE_MS - 1));
      act(() => draft.set('hi'));
      expect(draft.text).toBe('hi');
      act(() => jest.advanceTimersByTime(FILTER_PAUSE_MS - 1));
      expect(commits).toEqual([]);
      act(() => jest.advanceTimersByTime(1));
      expect(commits).toEqual(['hi']);
    });

    vaultIt(
      'commits nothing for text the address already holds, or for blanks over no text',
      () => {
        const commits: string[] = [];
        const { draft } = mountDraft('hill', (text) => commits.push(text));
        act(() => draft.set('hill'));
        act(() => jest.advanceTimersByTime(FILTER_PAUSE_MS * 2));
        const empty = mountDraft('', (text) => commits.push(text));
        act(() => empty.draft.set('   '));
        act(() => jest.advanceTimersByTime(FILTER_PAUSE_MS * 2));
        expect(commits).toEqual([]);
      }
    );

    it('takes text the address changes under the field, and keeps typing made after its own write', () => {
      const commits: string[] = [];
      const { draft, setCommitted } = mountDraft('', (text) => commits.push(text));
      setCommitted('from a link');
      expect(draft.text).toBe('from a link');

      act(() => draft.set('typed'));
      act(() => jest.advanceTimersByTime(FILTER_PAUSE_MS));
      expect(commits).toEqual(['typed']);
      // The page writes what was committed, and the athlete has typed on before it re-renders.
      act(() => draft.set('typed more'));
      setCommitted('typed');
      expect(draft.text).toBe('typed more');
    });
  });
});

describe('connectPageOrder', () => {
  /**
   * Scenario: a pass table is ordered by a column head and the order is carried
   * in the hash query beside the list state.
   *
   * Expected behaviour: an order round-trips through the hash; a default order
   * is not written; an unknown column or direction reads as the default; the
   * lists page keeps the order when a list's selection changes; a header cell
   * can be a node, a leading marker cell and per-row attributes reach the markup.
   */

  describe('order in the hash', () => {
    it('restores the order a reload finds in the hash', () => {
      const text = formatOrder({ column: 'time', descending: false }, DEFAULT);
      expect(text).toBe('time:asc');
      const route = parse(
        write({ screen: 'section', id: 's1', query: [['psort', text as string]] })
      );
      const page = fromRoute(route);
      expect(parseOrder(page?.order ?? null, COLUMNS, DEFAULT)).toEqual({
        column: 'time',
        descending: false,
      });
      expect(toRoute(page!).query).toContainEqual(['psort', 'time:asc']);
    });

    vaultIt('writes nothing for the default and reads junk as the default', () => {
      expect(formatOrder({ column: 'date', descending: true }, DEFAULT)).toBeNull();
      for (const junk of [null, '', 'time', 'time:sideways', 'nope:asc']) {
        expect(parseOrder(junk, COLUMNS, DEFAULT)).toEqual(DEFAULT);
      }
    });
  });

  describe('DataTable with node headers, a marker and row attributes', () => {
    vaultIt('renders them', () => {
      let root!: ReturnType<typeof createConnectPageOrder>;
      act(() => {
        root = createConnectPageOrder(
          <DataTable
            label="t"
            tableId="passes"
            columns={[{ key: 'a', header: <b>Head</b>, cell: (row: { id: string }) => row.id }]}
            rows={[{ id: 'x' }]}
            rowKey={(row) => row.id}
            marker={{ header: 'swatch', cell: () => <i className="mark" /> }}
            rowProps={() => ({ 'data-pr': true })}
          />
        );
      });
      const row = root.root.findAll((n) => n.type === 'tr' && n.props['data-row'] === 'x')[0];
      expect(row.props['data-pr']).toBe(true);
      expect(row.findAll((n) => n.type === 'i').length).toBe(1);
      expect(root.root.findAll((n) => n.type === 'b').length).toBe(1);
    });
  });
});

describe('connectPageRouter', () => {
  /**
   * Scenario: the connect page keeps its screen in `location.hash`, as a path
   * and a query that match the phone's own paths.
   *
   * Expected behaviour: a hash parses to its screen and query and writes back
   * byte for byte. An address no page is built for shows the not-found page and
   * writes back as it was given. The route is held, not shown, until the link is
   * connected, and a drop keeps it. A key typed in a text field does nothing.
   */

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
      expect(pageFor(parse('#/exercise/7')).nav).toBe('exercises');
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
      expect(
        keyAction({ key: '1', target: { tagName: 'DIV', isContentEditable: true } })
      ).toBeNull();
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
});
