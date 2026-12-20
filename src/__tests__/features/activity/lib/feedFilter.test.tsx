import {
  feedFilterBoundsQuery,
  feedFilterChips,
  clampNumericRange,
  feedFilterEngineQuery,
  importRunFromParam,
  isFeedFiltered,
  isFeedSearch,
  numericRangeFor,
  toggleFeedLabel,
  type FeedFilter,
  FeedFilter as FeedFilterFeedFilterPanel,
} from '@/features/activity/lib/feedFilter';
import React from 'react';
import { FfiFeedFigure } from 'veloqrs';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { FeedFilterPanel } from '@/features/activity/components/FeedFilterPanel';

const NONE: FeedFilter = {
  searchText: '',
  groups: new Set(),
  range: null,
  distance: null,
  duration: null,
  climb: null,
  climbPerKm: null,
  labels: new Set(),
  importRun: null,
};

const FORMAT = {
  date: (range: { oldest: string; newest: string }) => `${range.oldest}..${range.newest}`,
  distance: (range: { low: number; high: number }) => `${range.low}-${range.high} m`,
  duration: (range: { low: number; high: number }) => `${range.low}-${range.high} s`,
  climb: (range: { low: number; high: number }) => `${range.low}-${range.high} climb`,
  climbPerKm: (range: { low: number; high: number }) => `${range.low}-${range.high} per km`,
  sport: (group: string) => group,
  importRun: () => 'imported',
};

const SPAN = {
  oldestTs: Date.UTC(2024, 0, 1) / 1000,
  newestTs: Date.UTC(2026, 0, 1) / 1000,
  minDistance: 1_000,
  maxDistance: 101_000,
  minMovingTime: 600,
  maxMovingTime: 36_600,
  figures: [
    { figure: FfiFeedFigure.Climb, min: 20, max: 2_000 },
    { figure: FfiFeedFigure.ClimbPerKm, min: 2, max: 40 },
  ],
};

const NONEFeedFilterPanel: FeedFilterFeedFilterPanel = {
  searchText: '',
  groups: new Set(),
  range: null,
  distance: null,
  duration: null,
  climb: null,
  climbPerKm: null,
  labels: new Set(),
  importRun: null,
};

function renderPanel(
  filter: FeedFilterFeedFilterPanel,
  expanded: boolean,
  libraryLabels?: readonly import('veloqrs').FfiLibraryLabel[]
) {
  const handlers = {
    onExpand: jest.fn(),
    onRange: jest.fn(),
    onDistance: jest.fn(),
    onDuration: jest.fn(),
    onClimb: jest.fn(),
    onClimbPerKm: jest.fn(),
    onToggleGroup: jest.fn(),
    onToggleLabel: jest.fn(),
    onClearName: jest.fn(),
    onClearImport: jest.fn(),
  };
  render(
    <FeedFilterPanel
      filter={filter}
      span={SPAN}
      expanded={expanded}
      matchedCount={7}
      libraryLabels={libraryLabels}
      {...handlers}
    />
  );
  return handlers;
}

async function measure(testID: string) {
  await fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 28 } },
  });
}

describe('feedFilter', () => {
  /**
   * Scenario: the feed's filters are additive, and a distance or a duration range
   * narrows the feed as a sport chip or a date range does.
   *
   * Expected behaviour: a distance range alone makes the feed a search read, a
   * duration range alone makes it filtered, and the chip row names each filter set
   * in its fixed order and drops each one cleared.
   */

  describe('isFeedSearch and isFeedFiltered', () => {
    it('reads nothing as unfiltered', () => {
      expect(isFeedSearch(NONE)).toBe(false);
      expect(isFeedFiltered(NONE)).toBe(false);
    });

    it('lists the feed through the search read for a distance range alone', () => {
      const filter = { ...NONE, distance: { low: 20_000, high: 60_000 } };
      expect(isFeedSearch(filter)).toBe(true);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('lists the feed through the search read for a duration range alone', () => {
      const filter = { ...NONE, duration: { low: 3_600, high: 10_800 } };
      expect(isFeedSearch(filter)).toBe(true);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('keeps a date range on its own windowed read', () => {
      const filter = { ...NONE, range: { oldest: '2026-03-12', newest: '2026-06-04' } };
      expect(isFeedSearch(filter)).toBe(false);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('lists the feed through the search read for a chosen label alone', () => {
      const filter = { ...NONE, labels: new Set(['gravel']) };
      expect(isFeedSearch(filter)).toBe(true);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('treats a blank name as no name', () => {
      expect(isFeedFiltered({ ...NONE, searchText: '   ' })).toBe(false);
    });
  });

  describe('feedFilterChips', () => {
    const all: FeedFilter = {
      searchText: ' Hill ',
      groups: new Set(['Run', 'Ride'] as const),
      range: { oldest: '2026-03-12', newest: '2026-06-04' },
      distance: { low: 20_000, high: 60_000 },
      duration: { low: 3_600, high: 10_800 },
      climb: null,
      climbPerKm: null,
      labels: new Set(['gravel']),
      importRun: null,
    };

    it('lists date, distance, duration, sport and name in the row order', () => {
      expect(feedFilterChips(all, FORMAT)).toEqual([
        { kind: 'date', label: '2026-03-12..2026-06-04' },
        { kind: 'distance', label: '20000-60000 m' },
        { kind: 'duration', label: '3600-10800 s' },
        { kind: 'sport', label: 'Ride', group: 'Ride' },
        { kind: 'sport', label: 'Run', group: 'Run' },
        { kind: 'label', label: 'gravel', value: 'gravel' },
        { kind: 'name', label: 'Hill' },
      ]);
    });

    it('lists the import run first, and clearing it leaves every other chip', () => {
      const withRun = feedFilterChips({ ...all, importRun: 7 }, FORMAT);
      expect(withRun[0]).toEqual({ kind: 'import', label: 'imported' });
      expect(withRun.slice(1)).toEqual(feedFilterChips(all, FORMAT));
      expect(feedFilterChips({ ...all, importRun: null }, FORMAT)).toEqual(
        feedFilterChips(all, FORMAT)
      );
      expect(feedFilterChips({ ...all, importRun: 7 }, FORMAT).map((c) => c.kind)).toContain(
        'import'
      );
    });

    it('drops each chip once its filter is cleared', () => {
      expect(feedFilterChips({ ...all, range: null }, FORMAT).map((c) => c.kind)).toEqual([
        'distance',
        'duration',
        'sport',
        'sport',
        'label',
        'name',
      ]);
      expect(feedFilterChips({ ...all, distance: null }, FORMAT).map((c) => c.kind)).not.toContain(
        'distance'
      );
      expect(feedFilterChips({ ...all, duration: null }, FORMAT).map((c) => c.kind)).not.toContain(
        'duration'
      );
      expect(
        feedFilterChips({ ...all, groups: new Set() }, FORMAT).map((c) => c.kind)
      ).not.toContain('sport');
      expect(
        feedFilterChips({ ...all, searchText: '  ' }, FORMAT).map((c) => c.kind)
      ).not.toContain('name');
      expect(feedFilterChips(NONE, FORMAT)).toEqual([]);
    });
  });

  describe('engine filter record', () => {
    it('builds the engine filter record holding the chosen label', () => {
      expect(feedFilterEngineQuery({ ...NONE, labels: new Set(['gravel']) })).toEqual({
        filters: { labels: ['gravel'] },
      });
    });

    it('sends no filter record when no label or import run is chosen', () => {
      expect(feedFilterEngineQuery(NONE)).toEqual({});
    });

    it('sends the import run it is narrowed to, alone or beside the labels', () => {
      expect(feedFilterEngineQuery({ ...NONE, importRun: 7 })).toEqual({
        filters: { importRun: 7 },
      });
      expect(feedFilterEngineQuery({ ...NONE, labels: new Set(['gravel']), importRun: 7 })).toEqual(
        {
          filters: { labels: ['gravel'], importRun: 7 },
        }
      );
    });

    it('sends each climb range as a figure bound, and both together', () => {
      const climb = { low: 200, high: 800 };
      const climbPerKm = { low: 12, high: 30 };
      expect(feedFilterEngineQuery({ ...NONE, climb })).toEqual({
        filters: { figures: [{ figure: FfiFeedFigure.Climb, min: 200, max: 800 }] },
      });
      expect(feedFilterEngineQuery({ ...NONE, climbPerKm })).toEqual({
        filters: { figures: [{ figure: FfiFeedFigure.ClimbPerKm, min: 12, max: 30 }] },
      });
      expect(
        feedFilterEngineQuery({ ...NONE, climb, climbPerKm, labels: new Set(['gravel']) })
      ).toEqual({
        filters: {
          labels: ['gravel'],
          figures: [
            { figure: FfiFeedFigure.Climb, min: 200, max: 800 },
            { figure: FfiFeedFigure.ClimbPerKm, min: 12, max: 30 },
          ],
        },
      });
    });

    it('lists the feed through the search read for either climb range alone', () => {
      expect(isFeedSearch({ ...NONE, climb: { low: 200, high: 800 } })).toBe(true);
      expect(isFeedFiltered({ ...NONE, climbPerKm: { low: 12, high: 30 } })).toBe(true);
    });

    it('clears a chosen label by toggling its chip, leaving no search', () => {
      const chosen = toggleFeedLabel(new Set(), 'gravel');
      expect([...chosen]).toEqual(['gravel']);
      const cleared = toggleFeedLabel(chosen, 'gravel');
      expect(cleared.size).toBe(0);
      expect(isFeedSearch({ ...NONE, labels: cleared })).toBe(false);
    });
  });

  describe('import run', () => {
    it('is a feed search on its own, so the feed reads the engine over the whole library', () => {
      const filter = { ...NONE, importRun: 7 };
      expect(isFeedSearch(filter)).toBe(true);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('reads its run id from the route parameter, and nothing that is not a run id', () => {
      expect(importRunFromParam('7')).toBe(7);
      expect(importRunFromParam('42')).toBe(42);
      for (const value of [undefined, '', '0', '-3', '1.5', 'seven']) {
        expect(importRunFromParam(value)).toBeNull();
      }
    });
  });

  describe('numericRangeFor', () => {
    const bounds = { min: 1_000, max: 100_000 };

    it('is no filter while both handles rest on the library span', () => {
      expect(numericRangeFor(1_000, 100_000, bounds)).toBeNull();
    });

    it('is a filter once either handle leaves its end', () => {
      expect(numericRangeFor(5_000, 100_000, bounds)).toEqual({ low: 5_000, high: 100_000 });
      expect(numericRangeFor(1_000, 80_000, bounds)).toEqual({ low: 1_000, high: 80_000 });
    });
  });

  describe('clampNumericRange', () => {
    it('pulls a range set over the whole library into the narrower bounds of a chosen sport', () => {
      const range = { low: 0, high: 100_000 };
      expect(clampNumericRange(range, { min: 0, max: 21_000 })).toEqual({ low: 0, high: 21_000 });
      expect(clampNumericRange({ low: 2_000, high: 150_000 }, { min: 5_000, max: 21_000 })).toEqual(
        { low: 5_000, high: 21_000 }
      );
    });

    it('keeps the same range when it already fits, and when there are no bounds to fit', () => {
      const range = { low: 6_000, high: 10_000 };
      expect(clampNumericRange(range, { min: 5_000, max: 21_000 })).toBe(range);
      expect(clampNumericRange(range, null)).toBe(range);
      expect(clampNumericRange(null, { min: 0, max: 1 })).toBeNull();
    });

    it('drops a range that lies wholly outside the bounds', () => {
      expect(clampNumericRange({ low: 50_000, high: 90_000 }, { min: 0, max: 21_000 })).toBeNull();
    });
  });

  describe('feedFilterBoundsQuery', () => {
    it('passes no bound for no range', () => {
      expect(feedFilterBoundsQuery(NONE)).toEqual({});
    });

    it('maps distance to metres and duration to moving seconds', () => {
      expect(
        feedFilterBoundsQuery({
          ...NONE,
          distance: { low: 20_000, high: 60_000 },
          duration: { low: 3_600, high: 10_800 },
        })
      ).toEqual({
        minDistance: 20_000,
        maxDistance: 60_000,
        minMovingTime: 3_600,
        maxMovingTime: 10_800,
      });
    });
  });
});

vaultDescribe('feedFilterPanel', () => {
  /**
   * Scenario: the feed's filter panel is open over a library of known span, or shut
   * with filters set.
   *
   * Expected behaviour: open, it draws a bar each for date, distance and duration and
   * a step on a handle commits a range; shut, it names each set filter in a chip whose
   * cross clears that filter alone, and it draws nothing when none is set.
   */

  describe('climb chips', () => {
    it('names the total as climb and the rate by its unit, each clearing alone', async () => {
      const handlers = await renderPanel(
        {
          ...NONEFeedFilterPanel,
          climb: { low: 200, high: 800 },
          climbPerKm: { low: 12, high: 30 },
        },
        false
      );
      expect(screen.getByText('Climb 200 m – 800 m')).toBeTruthy();
      expect(screen.getByText('12 – 30 m/km')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('home-filter-chip-climb-clear'));
      expect(handlers.onClimb).toHaveBeenCalledWith(null);
      expect(handlers.onClimbPerKm).not.toHaveBeenCalled();
    });

    it('commits a range on the bar as that figure alone', async () => {
      const handlers = await renderPanel(NONEFeedFilterPanel, true);
      await fireEvent.press(screen.getByTestId('home-filter-climb-button'));
      await measure('home-filter-climb-bar');
      expect(screen.getByTestId('home-filter-climb-bar')).toBeTruthy();
      expect(handlers.onClimbPerKm).not.toHaveBeenCalled();
    });
  });

  describe('the open panel', () => {
    it('opens as the sport row over three buttons and draws no slider', async () => {
      await renderPanel(NONEFeedFilterPanel, true);
      for (const id of ['home-filter-date', 'home-filter-distance', 'home-filter-duration']) {
        expect(screen.getByTestId(`${id}-button`)).toBeTruthy();
        expect(screen.queryByTestId(id)).toBeNull();
      }
      expect(screen.getByTestId('home-filter-run')).toBeTruthy();
      expect(screen.queryByTestId('home-range-last90Days')).toBeNull();
    });

    it('draws the total climb bar alone under Climb, and Per km swaps to its own bar alone', async () => {
      await renderPanel(NONEFeedFilterPanel, true);
      expect(screen.queryByTestId('home-filter-climb')).toBeNull();
      await fireEvent.press(screen.getByTestId('home-filter-climb-button'));
      expect(screen.getByTestId('home-filter-climb')).toBeTruthy();
      expect(screen.queryByTestId('home-filter-climbPerKm')).toBeNull();
      await fireEvent.press(screen.getByTestId('home-filter-climb-choice-perKm'));
      expect(screen.getByTestId('home-filter-climbPerKm')).toBeTruthy();
      expect(screen.queryByTestId('home-filter-climb')).toBeNull();
      await fireEvent.press(screen.getByTestId('home-filter-climb-button'));
      expect(screen.queryByTestId('home-filter-climbPerKm')).toBeNull();
    });

    it('draws no Climb button for a library with no climb', async () => {
      const handlers = {
        onExpand: jest.fn(),
        onRange: jest.fn(),
        onDistance: jest.fn(),
        onDuration: jest.fn(),
        onClimb: jest.fn(),
        onClimbPerKm: jest.fn(),
        onToggleGroup: jest.fn(),
        onToggleLabel: jest.fn(),
        onClearName: jest.fn(),
        onClearImport: jest.fn(),
      };
      render(
        <FeedFilterPanel
          filter={NONEFeedFilterPanel}
          span={{ ...SPAN, figures: [] }}
          expanded
          matchedCount={7}
          {...handlers}
        />
      );
      expect(screen.queryByTestId('home-filter-climb-button')).toBeNull();
    });

    it('draws only the distance slider once Distance is pressed', async () => {
      await renderPanel(NONEFeedFilterPanel, true);
      await fireEvent.press(screen.getByTestId('home-filter-distance-button'));
      expect(screen.getByTestId('home-filter-distance')).toBeTruthy();
      expect(screen.queryByTestId('home-filter-date')).toBeNull();
      expect(screen.queryByTestId('home-filter-duration')).toBeNull();
      expect(screen.getByTestId('home-filter-distance-button').props.accessibilityState).toEqual(
        expect.objectContaining({ expanded: true })
      );
    });

    it('swaps to the date slider with its presets, and hides it on a second press', async () => {
      await renderPanel(NONEFeedFilterPanel, true);
      await fireEvent.press(screen.getByTestId('home-filter-distance-button'));
      await fireEvent.press(screen.getByTestId('home-filter-date-button'));
      expect(screen.getByTestId('home-filter-date')).toBeTruthy();
      expect(screen.getByTestId('home-range-last90Days')).toBeTruthy();
      expect(screen.queryByTestId('home-filter-distance')).toBeNull();

      await fireEvent.press(screen.getByTestId('home-filter-date-button'));
      expect(screen.queryByTestId('home-filter-date')).toBeNull();
      expect(screen.queryByTestId('home-range-last90Days')).toBeNull();
      expect(screen.getByTestId('home-filter-date-button').props.accessibilityState).toEqual(
        expect.objectContaining({ expanded: false })
      );
    });

    it('draws a button selected, with its value spoken, once its filter is set', async () => {
      await renderPanel({ ...NONEFeedFilterPanel, distance: { low: 20_000, high: 60_000 } }, true);
      const button = screen.getByTestId('home-filter-distance-button');
      expect(button.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
      expect(button.props.accessibilityLabel).toMatch(/^feed\.filter\.distance, .+/);
      expect(screen.getByTestId('home-filter-duration-button').props.accessibilityState).toEqual(
        expect.objectContaining({ selected: false })
      );
    });

    it('keeps the label row in the open panel, and a press filters', async () => {
      const handlers = await renderPanel(NONEFeedFilterPanel, true, [
        { label: 'gravel', activityCount: 3 } as never,
      ]);
      await fireEvent.press(screen.getByTestId('home-filter-label-gravel'));
      expect(handlers.onToggleLabel).toHaveBeenCalledWith('gravel');
    });

    it('reopens on the slider of a chip pressed while shut', async () => {
      const filter = { ...NONEFeedFilterPanel, distance: { low: 20_000, high: 60_000 } };
      const handlers = {
        onExpand: jest.fn(),
        onRange: jest.fn(),
        onDistance: jest.fn(),
        onDuration: jest.fn(),
        onClimb: jest.fn(),
        onClimbPerKm: jest.fn(),
        onToggleGroup: jest.fn(),
        onToggleLabel: jest.fn(),
        onClearName: jest.fn(),
        onClearImport: jest.fn(),
      };
      const view = await render(
        <FeedFilterPanel
          filter={filter}
          span={SPAN}
          expanded={false}
          matchedCount={7}
          {...handlers}
        />
      );
      await fireEvent.press(screen.getByTestId('home-filter-chip-distance'));
      expect(handlers.onExpand).toHaveBeenCalledTimes(1);
      await view.rerender(
        <FeedFilterPanel filter={filter} span={SPAN} expanded matchedCount={7} {...handlers} />
      );
      expect(screen.getByTestId('home-filter-distance')).toBeTruthy();
    });

    it('states its result count under a filter and draws no close control of its own', async () => {
      await renderPanel({ ...NONEFeedFilterPanel, groups: new Set(['Ride'] as const) }, true);
      expect(screen.getByTestId('home-filter-count')).toBeTruthy();
      expect(screen.queryByTestId('home-filter-panel-close')).toBeNull();
    });

    it('draws no count while no filter is set, since the feed reads nothing to count', async () => {
      await renderPanel(NONEFeedFilterPanel, true);
      expect(screen.queryByTestId('home-filter-count')).toBeNull();
    });

    it('commits a distance range after a step on a handle, and none while untouched', async () => {
      const { onDistance } = await renderPanel(NONEFeedFilterPanel, true);
      await fireEvent.press(screen.getByTestId('home-filter-distance-button'));
      await measure('home-filter-distance-bar');

      await fireEvent(
        screen.getByTestId('home-filter-distance-bar-start-handle'),
        'accessibilityAction',
        { nativeEvent: { actionName: 'increment' } }
      );

      expect(onDistance).toHaveBeenCalledTimes(1);
      const range = onDistance.mock.calls[0][0];
      expect(range.low).toBeGreaterThan(1_000);
      expect(range.high).toBe(101_000);
    });

    it('keeps a handle at the library end from stepping past it', async () => {
      const { onDuration } = await renderPanel(NONEFeedFilterPanel, true);
      await fireEvent.press(screen.getByTestId('home-filter-duration-button'));
      await measure('home-filter-duration-bar');

      await fireEvent(
        screen.getByTestId('home-filter-duration-bar-end-handle'),
        'accessibilityAction',
        { nativeEvent: { actionName: 'increment' } }
      );

      expect(onDuration).not.toHaveBeenCalled();
    });
  });

  describe('the shut panel', () => {
    it('draws nothing while no filter is set', async () => {
      await renderPanel(NONEFeedFilterPanel, false);
      expect(screen.queryByTestId('home-filter-panel')).toBeNull();
    });

    it('names each filter in a chip with the count beside them', async () => {
      await renderPanel(
        {
          ...NONEFeedFilterPanel,
          distance: { low: 20_000, high: 60_000 },
          duration: { low: 3_600, high: 10_800 },
          groups: new Set(['Ride'] as const),
        },
        false
      );
      for (const id of [
        'home-filter-chip-distance',
        'home-filter-chip-duration',
        'home-filter-chip-sport-ride',
      ]) {
        expect(screen.getByTestId(id)).toBeTruthy();
      }
      expect(screen.queryByTestId('home-filter-chip-date')).toBeNull();
      expect(screen.getByTestId('home-filter-count')).toBeTruthy();
    });

    it('clears only the filter whose cross is pressed', async () => {
      const handlers = await renderPanel(
        { ...NONEFeedFilterPanel, distance: { low: 20_000, high: 60_000 }, searchText: 'hill' },
        false
      );

      await fireEvent.press(screen.getByTestId('home-filter-chip-distance-clear'));
      expect(handlers.onDistance).toHaveBeenCalledWith(null);
      expect(handlers.onClearName).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByTestId('home-filter-chip-name-clear'));
      expect(handlers.onClearName).toHaveBeenCalledTimes(1);
    });

    it('reopens the panel from a chip', async () => {
      const handlers = await renderPanel({ ...NONEFeedFilterPanel, searchText: 'hill' }, false);
      await fireEvent.press(screen.getByTestId('home-filter-chip-name'));
      expect(handlers.onExpand).toHaveBeenCalledTimes(1);
    });
  });
});
