import { act, type ReactTestRenderer } from 'react-test-renderer';
import { parse, write, formatOrder, parseOrder, escapeTarget } from '../../../web/connect/router';
import { FILTER_PAUSE_MS, useFilterDraft } from '../../../web/connect/useFilterDraft';
import { DataTable, type Column, type TableLabels } from '../../../web/connect/ui/DataTable';
import { matchesFilter, readFilterText, withFilterText } from '../../../web/connect/ui/filterText';
import { createWithKit as create } from '../__shared__/connectKit';
import { fromRoute, toRoute } from '../../../web/connect/routesList';
import { pageFor } from '../../../web/connect/pages';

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
  });

  describe('matchesFilter', () => {
    it('matches case-insensitively across fields, every word needing a field', () => {
      expect(matchesFilter('LAKE', ['Lake loop', 'Ride'])).toBe(true);
      expect(matchesFilter('lake ride', ['Lake loop', 'Ride'])).toBe(true);
      expect(matchesFilter('lake run', ['Lake loop', 'Ride'])).toBe(false);
      expect(matchesFilter('lake', [null, undefined, 'Hill loop'])).toBe(false);
    });
  });

  describe('the filter in a table toolbar', () => {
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

    it('keeps the typed text when Back clears the address and Forward brings it back', () => {
      const commits: string[] = [];
      const { draft, setCommitted } = mountDraft('', (text) => commits.push(text));
      act(() => draft.set('alps'));
      act(() => jest.advanceTimersByTime(FILTER_PAUSE_MS));
      expect(commits).toEqual(['alps']);
      // The page writes the committed text into the address, which comes back to the field.
      setCommitted('alps');

      // Back takes the filter away from outside the field, and Forward restores it.
      setCommitted('');
      expect(draft.text).toBe('');
      setCommitted('alps');
      expect(draft.text).toBe('alps');

      // Nothing is written over the restored address, and typing after it still commits.
      act(() => jest.advanceTimersByTime(FILTER_PAUSE_MS * 2));
      expect(commits).toEqual(['alps']);
      act(() => draft.set('alpsx'));
      act(() => jest.advanceTimersByTime(FILTER_PAUSE_MS));
      expect(commits).toEqual(['alps', 'alpsx']);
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
  });

  describe('escapeTarget', () => {
    const after = (hash: string, defaultPrevented = false) => {
      const target = escapeTarget(parse(hash), defaultPrevented);
      return target ? write(target) : null;
    };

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
  });
});
