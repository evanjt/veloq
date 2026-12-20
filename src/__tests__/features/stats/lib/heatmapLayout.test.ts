import {
  positionsOf,
  columnYear,
  dateAt,
  heatmapLayout,
  HEATMAP_CELL_GAP,
  HEATMAP_CELL_SIZE,
  HEATMAP_WEEKS,
} from '@/features/stats/lib/heatmapGrid';
import { getMonday } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';

const PITCH = HEATMAP_CELL_SIZE + HEATMAP_CELL_GAP;

const WEDNESDAY = new Date(2026, 8, 23, 10, 0);

function day(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function isoRow(date: Date): number {
  return (date.getDay() + 6) % 7;
}

describe('heatmapLayout', () => {
  /**
   * The activity calendar's grid: which day each cell holds, where the month
   * labels sit and where January begins. Every reader of the grid's interval
   * takes it from here, so these are the calendar's invariants.
   */

  /** Wednesday 23 September 2026, mid-morning. */

  /** Monday 0 to Sunday 6. */

  describe('heatmap rows are weekdays', () => {
    it('puts every drawn day in the row for its own weekday, Monday first', () => {
      const positions = positionsOf(heatmapLayout(WEDNESDAY));

      for (const [date, at] of positions) {
        expect({ date, row: at.y / PITCH }).toEqual({ date, row: isoRow(day(date)) });
      }
    });

    vaultIt('puts today in its weekday row of the newest column', () => {
      expect(positionsOf(heatmapLayout(WEDNESDAY)).get('2026-09-23')).toEqual({
        x: (HEATMAP_WEEKS - 1) * PITCH,
        y: 2 * PITCH,
      });
    });

    it('draws no day after today', () => {
      const positions = positionsOf(heatmapLayout(WEDNESDAY));

      expect(positions.has('2026-09-24')).toBe(false);
      expect(positions.has('2026-09-26')).toBe(false);
    });

    it('holds a Monday in row 0 of every column', () => {
      const { cells } = heatmapLayout(WEDNESDAY);

      for (const cell of cells.filter((c) => c.row === 0)) {
        expect(day(cell.date).getDay()).toBe(1);
      }
      expect(new Set(cells.filter((c) => c.row === 0).map((c) => c.col)).size).toBe(HEATMAP_WEEKS);
    });
  });

  describe('heatmap columns are the weeks the weekly totals count', () => {
    it('puts a Sunday in the column of the Monday six days before it', () => {
      const positions = positionsOf(heatmapLayout(new Date(2026, 9, 4, 10, 0)));
      const sunday = positions.get('2026-10-04');
      const monday = positions.get('2026-09-28');

      expect(sunday?.x).toBe(monday?.x);
      expect(positions.get('2026-09-27')?.x).toBe((sunday?.x ?? 0) - PITCH);
    });

    it('opens the newest column on the Monday of the week holding today', () => {
      for (let offset = 0; offset < 14; offset++) {
        const today = new Date(2026, 8, 21 + offset, 10, 0);
        const { cells } = heatmapLayout(today);
        const newest = cells.filter((c) => c.col === HEATMAP_WEEKS - 1);

        expect(newest[0]).toMatchObject({ date: formatLocalDate(getMonday(today)), row: 0 });
      }
    });
  });

  describe('heatmap interval', () => {
    it('runs from the Monday fifty-one weeks before this week to today, one cell a day', () => {
      const layout = heatmapLayout(WEDNESDAY);

      expect(formatLocalDate(layout.first)).toBe('2025-09-29');
      expect(formatLocalDate(layout.last)).toBe('2026-09-23');
      expect(layout.cells).toHaveLength(51 * 7 + 3);
      expect(layout.cells[0].date).toBe('2025-09-29');
      expect(layout.cells[layout.cells.length - 1].date).toBe('2026-09-23');
      expect(new Set(layout.cells.map((c) => c.date)).size).toBe(layout.cells.length);
    });

    it('fills fifty-two whole weeks on a Sunday', () => {
      const layout = heatmapLayout(new Date(2026, 8, 27, 10, 0));

      expect(layout.cells).toHaveLength(HEATMAP_WEEKS * 7);
      expect(formatLocalDate(layout.first)).toBe('2025-09-29');
    });

    it('keeps one cell a day across a clock change', () => {
      const layout = heatmapLayout(new Date(2026, 9, 28, 10, 0));
      const dates = layout.cells.map((c) => c.date);

      for (let i = 1; i < dates.length; i++) {
        const gap = (day(dates[i]).getTime() - day(dates[i - 1]).getTime()) / 86_400_000;
        expect(Math.round(gap)).toBe(1);
      }
    });
  });

  describe('heatmap month labels', () => {
    vaultIt(
      'keeps every label at least three columns from the next, on every day of a year',
      () => {
        const crowded: string[] = [];
        for (let offset = 0; offset < 366; offset++) {
          const today = new Date(2027, 0, 1 + offset, 12, 0);
          const labels = heatmapLayout(today).monthLabels;
          for (let i = 1; i < labels.length; i++) {
            if (labels[i].col - labels[i - 1].col < 3) {
              crowded.push(
                `${formatLocalDate(today)}: columns ${labels[i - 1].col}, ${labels[i].col}`
              );
            }
          }
        }

        expect(crowded).toEqual([]);
      }
    );

    vaultIt('drops the leftmost month when the next one starts a column later', () => {
      // On 24 September 2026 column 0 starts on 29 September 2025 and column 1
      // on 6 October, so a September label at column 0 would sit 12 px from October.
      const labels = heatmapLayout(new Date(2026, 8, 24, 10, 0)).monthLabels;

      expect(labels[0]).toMatchObject({ col: 1, month: 9 });
    });

    vaultIt('carries a year on January only', () => {
      const labels = heatmapLayout(WEDNESDAY).monthLabels;

      expect(labels.filter((l) => l.year !== undefined)).toEqual([
        expect.objectContaining({ month: 0, year: 2026 }),
      ]);
    });
  });

  describe('heatmap January boundary', () => {
    it('is the cell holding 1 January', () => {
      const layout = heatmapLayout(WEDNESDAY);
      const jan1 = layout.cells.find((c) => c.date === '2026-01-01');

      expect(layout.januaryBoundary).toEqual({ col: jan1?.col, row: 3 });
    });

    vaultIt('is absent when no 1 January is drawn after the first cell', () => {
      // 1 January 2024 is a Monday, and on 28 December 2024 it is the grid's
      // first cell, so there is no December to its left to separate it from.
      const layout = heatmapLayout(new Date(2024, 11, 28, 12, 0));

      expect(layout.cells[0].date).toBe('2024-01-01');
      expect(layout.januaryBoundary).toBeNull();
    });
  });

  describe('heatmap column year', () => {
    it('names the year of the column at the left of the view', () => {
      const layout = heatmapLayout(new Date(2027, 0, 10, 12, 0));

      expect(columnYear(layout, 0)).toBe(2026);
      expect(columnYear(layout, HEATMAP_WEEKS - 1)).toBe(2027);
    });
  });

  describe('heatmap span follows the first drawn day', () => {
    /** Sunday 18 October 2026, the end of a whole week. */
    const SUNDAY = new Date(2026, 9, 18, 10, 0);

    it('lays out the weeks from the first day to the week holding today', () => {
      const layout = heatmapLayout(SUNDAY, day('2026-07-20'));

      expect(layout.weeks).toBe(13);
      expect(new Set(layout.cells.map((c) => c.col)).size).toBe(13);
      expect(layout.cells[0]).toMatchObject({ date: '2026-07-20', col: 0, row: 0 });
      expect(layout.cells.at(-1)).toMatchObject({ date: '2026-10-18', col: 12, row: 6 });
      expect(layout.cells.every((c) => c.date >= '2026-07-20')).toBe(true);
      expect(positionsOf(layout).get('2026-10-18')).toEqual({ x: 12 * PITCH, y: 6 * PITCH });
    });

    it('caps a first day older than a year at fifty-two weeks', () => {
      const layout = heatmapLayout(SUNDAY, day('2024-03-04'));

      expect(layout.weeks).toBe(HEATMAP_WEEKS);
      expect(formatLocalDate(layout.first)).toBe('2025-10-20');
    });

    it('draws the week holding today when the first day is in it', () => {
      const layout = heatmapLayout(SUNDAY, day('2026-10-15'));

      expect(layout.weeks).toBe(1);
      expect(layout.cells[0].date).toBe('2026-10-12');
      expect(layout.cells).toHaveLength(7);
    });

    vaultIt('keeps every month label inside the drawn columns', () => {
      const layout = heatmapLayout(SUNDAY, day('2026-07-20'));

      // July's two columns are too few for its label beside August's.
      expect(layout.monthLabels.map((l) => [l.month, l.col])).toEqual([
        [7, 2],
        [8, 7],
        [9, 11],
      ]);
      expect(layout.monthLabels.every((l) => l.col < layout.weeks)).toBe(true);
      expect(columnYear(layout, HEATMAP_WEEKS - 1)).toBe(2026);
    });
  });

  describe('dateAt', () => {
    const layout = heatmapLayout(WEDNESDAY, day('2026-08-03'));
    const lastCell = layout.cells[layout.cells.length - 1];

    it('names the day whose cell or gap holds the point', () => {
      const first = layout.cells[0];
      expect(dateAt(layout, first.col * PITCH + 1, first.row * PITCH + 1)).toBe(first.date);
      // The gap after a cell belongs to it, so a drag has no dead strip.
      expect(dateAt(layout, first.col * PITCH + PITCH - 0.5, first.row * PITCH + PITCH - 0.5)).toBe(
        first.date
      );
      expect(dateAt(layout, lastCell.col * PITCH + 3, lastCell.row * PITCH + 3)).toBe(
        lastCell.date
      );
    });

    it('answers the same days at a smaller block as at the default', () => {
      const cell = 5;
      const pitch = cell + HEATMAP_CELL_GAP;
      const standard = positionsOf(layout);
      const small = positionsOf(layout, cell);

      expect([...small.keys()]).toEqual([...standard.keys()]);
      for (const [date, at] of small) {
        expect(at.x / pitch).toBe((standard.get(date)?.x ?? NaN) / PITCH);
        expect(dateAt(layout, at.x + 1, at.y + 1, cell)).toBe(date);
        expect(dateAt(layout, at.x + pitch - 0.5, at.y + pitch - 0.5, cell)).toBe(date);
      }
    });

    vaultIt('answers null outside the grid and on the undrawn days after today', () => {
      expect(dateAt(layout, -1, 5)).toBeNull();
      expect(dateAt(layout, 5, -1)).toBeNull();
      expect(dateAt(layout, layout.weeks * PITCH + 1, 5)).toBeNull();
      expect(dateAt(layout, 5, 7 * PITCH + 1)).toBeNull();
      // Thursday of the newest column is after today.
      expect(dateAt(layout, lastCell.col * PITCH + 1, 6 * PITCH + 1)).toBeNull();
    });
  });
});

vaultDescribe('healthScrubRerenders', () => {
  /**
   * Scenario: a Health tab scrub fires one index per day crossed, up to 365 on
   * the `1y` range. Each tick re-rendered the whole screen, rebuilt the weekly
   * summary object so its memo recomputed, and walked 364 `formatLocalDate` calls
   * to find one cell, all against an 8.3 ms frame.
   *
   * Expected behaviour: the summary object is the same reference while its query
   * data is, and the highlighted cell is a map lookup rather than a scan.
   */

  describe('health scrub re-renders', () => {
    it('places every day of the year it draws', () => {
      const today = new Date('2026-09-13T10:00:00');

      const positions = positionsOf(heatmapLayout(today));

      expect(positions.size).toBe(52 * 7);
      expect(positions.has(formatLocalDate(today))).toBe(true);
    });

    /**
     * The scan this replaces built a Date and formatted it per cell, per tick.
     * The map is built once with the grid, so a tick is one lookup.
     */
    it('answers for a highlighted day without walking the grid', () => {
      const today = new Date('2026-09-13T10:00:00');
      const positions = positionsOf(heatmapLayout(today));

      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      const at = positions.get(formatLocalDate(yesterday));

      expect(at).toEqual({
        x: 51 * (HEATMAP_CELL_SIZE + HEATMAP_CELL_GAP),
        y: 5 * (HEATMAP_CELL_SIZE + HEATMAP_CELL_GAP),
      });
    });

    /** A day outside the year drawn has no cell, and must not read as the first. */
    it('has no cell for a day outside the year it draws', () => {
      const today = new Date('2026-09-13T10:00:00');

      expect(positionsOf(heatmapLayout(today)).get('2020-01-01')).toBeUndefined();
    });
  });
});
