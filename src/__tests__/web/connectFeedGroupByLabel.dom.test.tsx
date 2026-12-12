/**
 * @jest-environment jsdom
 *
 * Scenario: five activities, three labelled gravel, two race (one carries both) and one with no
 * label. The athlete groups the Activities table by label.
 *
 * Expected behaviour: one head row per label the engine totals, the unlabelled group last, and a
 * foot that is the match's own total. Opening a head lists its rows through `feed.page` with that
 * label in the filter; a row under two open heads is selected once; Left closes a head and keeps
 * the focus on it; sorting asks every open group again; the control says why it is off when the
 * library holds no label.
 */

import { act, fireEvent, screen, within } from '@testing-library/react';
import { useEffect, useState } from 'react';

import { FeedPage } from '../../../web/connect/pages/Feed';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { QueryProvider } from '../../../web/connect/useRead';
import { card, newestFirst } from '../__shared__/connectDemoBase';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { renderConnect } from '../__shared__/connectMantine';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const results = demoResults() as unknown as Record<string, unknown>;

type Ask = {
  filters: { labels: string[]; flags: { flag: string; wanted: boolean }[] };
  sort: { key: string; descending: boolean } | null;
};

const LABELS: Record<string, string[]> = {
  'ride-1': ['gravel'],
  'ride-2': ['gravel'],
  'ride-3': ['gravel', 'race'],
  'ride-4': ['race'],
  'ride-5': [],
};
const ACTIVITIES = Object.keys(LABELS).map((id, at) => ({
  ...card(newestFirst[at]!),
  id,
  name: `Ride ${at + 1}`,
  labels: LABELS[id]!,
}));

const sum = (rows: number) => ({ sum: rows * 1000, rows });
const totalsOf = (count: number) => ({
  count,
  distance: sum(count),
  movingTime: sum(count),
  elapsedTime: sum(0),
  climb: sum(count),
  load: sum(count),
  calories: sum(0),
});

function matching(ask: Ask) {
  const wanted = ask.filters.labels;
  const unlabelled = ask.filters.flags.some((f) => f.flag === 'labelled' && !f.wanted);
  return ACTIVITIES.filter((a) =>
    unlabelled
      ? a.labels.length === 0
      : wanted.length === 0 || a.labels.some((label) => wanted.includes(label))
  );
}

let library = ACTIVITIES;

const handler = (method: string, params: object) => {
  if (method === 'feed.page') {
    const rows = matching(params as Ask).filter((a) => library.includes(a));
    return {
      cards: rows,
      previews: [],
      hasMore: false,
      matchedCount: rows.length,
      familyCounts: [],
    };
  }
  if (method === 'feed.labelTotals') {
    return {
      total: totalsOf(library.length),
      labels:
        library.length === 0
          ? []
          : [
              { label: 'gravel', totals: totalsOf(3) },
              { label: 'race', totals: totalsOf(2) },
            ],
      unlabelled: totalsOf(library.some((a) => a.labels.length === 0) ? 1 : 0),
    };
  }
  if (method === 'feed.totals') return totalsOf(library.length);
  if (method === 'labels.list') {
    return {
      labels:
        library === ACTIVITIES
          ? [
              { label: 'gravel', activityCount: 3 },
              { label: 'race', activityCount: 2 },
            ]
          : [],
    };
  }
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

function Harness() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const follow = () => setHash(window.location.hash);
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return (
    <FeedPage
      route={parse(hash)}
      session={{} as Session}
      snapshot={{ libraryChanges: 0 } as Snapshot}
    />
  );
}

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(hash = '#/activities?group=label') {
  window.location.hash = hash;
  const stand = fakePhone(handler);
  renderConnect(
    <QueryProvider client={stand.queries}>
      <Harness />
    </QueryProvider>
  );
  await settle();
  return stand;
}

beforeEach(() => {
  library = ACTIVITIES;
});

const heads = () => Array.from(document.querySelectorAll<HTMLElement>('[data-group-head]'));
const head = (name: string) => heads().find((h) => h.getAttribute('data-group-head') === name)!;
const dataRows = () => Array.from(document.querySelectorAll<HTMLElement>('tr[data-row]'));
const toggleOf = (name: string) => within(head(name)).getByRole('button', { expanded: false });

describe('the Activities table grouped by label', () => {
  it('draws a head per label with its count and a foot that is the match total', async () => {
    await mount();
    expect(heads().map((h) => h.getAttribute('data-group-head'))).toEqual([
      'label:gravel',
      'label:race',
      'none',
    ]);
    expect(heads().map((h) => h.querySelector('[data-group-count]')?.textContent)).toEqual([
      '3',
      '2',
      '1',
    ]);
    expect(document.querySelector('[data-kit="table-foot"]')?.textContent).toContain('"count":5');
    expect(dataRows()).toHaveLength(0);
  });

  it('opens a group through feed.page with that label in the filter', async () => {
    const stand = await mount();
    fireEvent.click(toggleOf('label:gravel'));
    await settle();
    const ask = stand.callsOf('feed.page').at(-1)!.params as Ask;
    expect(ask.filters.labels).toEqual(['gravel']);
    expect(dataRows()).toHaveLength(3);
  });

  vaultIt('asks the unlabelled group through the labelled flag', async () => {
    const stand = await mount();
    fireEvent.click(toggleOf('none'));
    await settle();
    const ask = stand.callsOf('feed.page').at(-1)!.params as Ask;
    expect(ask.filters.flags).toEqual([{ flag: 'labelled', wanted: false }]);
    expect(dataRows()).toHaveLength(1);
  });

  vaultIt('asks the label totals under the filter the page holds', async () => {
    const stand = await mount('#/activities?group=label&q=hill');
    const ask = stand.callsOf('feed.labelTotals').at(-1)!.params as { needle: string };
    expect(ask.needle).toBe('hill');
  });

  vaultIt('groups only when the address asks for it', async () => {
    await mount('#/activities');
    expect(heads()).toHaveLength(0);
    expect(dataRows()).toHaveLength(5);
  });
});

vaultDescribe('the group control', () => {
  it('turns grouping on in the address', async () => {
    await mount('#/activities');
    fireEvent.click(screen.getByRole('button', { name: 'connectPage.table.groupByLabel' }));
    await settle();
    expect(window.location.hash).toContain('group=label');
    expect(heads()).toHaveLength(3);
  });

  it('says why it is off when the library holds no label', async () => {
    library = [];
    await mount('#/activities');
    const control = screen.getByRole('button', { name: 'connectPage.table.groupByLabel' });
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(document.body.textContent).toContain('connectPage.table.groupNoLabels');
  });
});

vaultDescribe('the group heads', () => {
  it('selects an activity listed under two open groups once', async () => {
    await mount();
    fireEvent.click(toggleOf('label:gravel'));
    await settle();
    fireEvent.click(toggleOf('label:race'));
    await settle();
    expect(dataRows()).toHaveLength(5);
    const twice = dataRows().filter((row) => row.getAttribute('data-row') === 'ride-3');
    expect(twice).toHaveLength(2);
    fireEvent.click(within(twice[0]!).getByRole('checkbox'));
    await settle();
    const bar = document.querySelector('[data-kit="table-bulk"]')!;
    expect(bar.textContent).toContain('connectPage.table.selected {"count":1}');
    expect(
      dataRows()
        .filter((row) => row.getAttribute('aria-selected') === 'true')
        .map((row) => row.getAttribute('data-row'))
    ).toEqual(['ride-3', 'ride-3']);
  });

  it('closes a head with Left and keeps the focus on it', async () => {
    await mount();
    fireEvent.click(toggleOf('label:gravel'));
    await settle();
    const grid = document.querySelector<HTMLElement>('table[role="grid"]')!;
    fireEvent.click(head('label:gravel'));
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    await settle();
    expect(dataRows()).toHaveLength(0);
    expect(head('label:gravel').getAttribute('data-active')).toBe('true');
    expect(grid.getAttribute('aria-activedescendant')).toBe(head('label:gravel').id);
  });

  it('opens a head with Right', async () => {
    await mount();
    const grid = document.querySelector<HTMLElement>('table[role="grid"]')!;
    fireEvent.click(head('label:race'));
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    await settle();
    expect(dataRows()).toHaveLength(2);
  });

  it('selects a group’s whole match from its head checkbox', async () => {
    await mount();
    fireEvent.click(within(head('label:race')).getByRole('checkbox'));
    await settle();
    const bar = document.querySelector('[data-kit="table-bulk"]')!;
    expect(bar.textContent).toContain('connectPage.table.selected {"count":2}');
  });

  it('asks every open group again when the sort changes', async () => {
    const stand = await mount();
    fireEvent.click(toggleOf('label:gravel'));
    await settle();
    fireEvent.click(toggleOf('label:race'));
    await settle();
    const before = stand.callsOf('feed.page').length;
    fireEvent.click(screen.getByRole('button', { name: /connectPage\.columns\.name/ }));
    await settle();
    const later = stand
      .callsOf('feed.page')
      .slice(before)
      .map((c) => c.params as Ask);
    const sorted = later.filter((ask) => ask.sort !== null);
    expect(new Set(sorted.flatMap((ask) => ask.filters.labels))).toEqual(
      new Set(['gravel', 'race'])
    );
  });
});
