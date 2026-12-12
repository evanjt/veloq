import { createTimelineLayout, placeTickLabels } from '@/features/maps/lib/timelineLayout';

const DAY_MS = 24 * 60 * 60 * 1000;

const YEAR_MS = 365.25 * DAY_MS;

const maxDate = new Date(2026, 9, 5, 12, 0, 0);

const minDate = new Date(maxDate.getTime() - 6 * YEAR_MS);

const layout = () => createTimelineLayout({ minDate, maxDate, trackWidth: 320 });

describe('snapToNearest with a right-hand limit', () => {
  const layout = createTimelineLayout({
    minDate: new Date('2022-03-10T00:00:00Z'),
    maxDate: new Date('2026-01-01T00:00:00Z'),
    trackWidth: 300,
  });
  const tick = layout.snapPoints.find((p) => p.kind === 'year' && p.position > 0)!;
  const start = tick.position - 0.02;

  vaultIt('snaps right when no limit is given', () => {
    expect(layout.snapToNearest(start - 0.01).position).toBeCloseTo(tick.position);
  });

  it('keeps the released position when the only tick in reach is right of the limit', () => {
    const result = layout.snapToNearest(start - 0.01, start);
    expect(result.position).toBeCloseTo(start - 0.01);
    expect(result.snapped).toBe(false);
  });

  it('still snaps to a tick at or left of the limit', () => {
    const result = layout.snapToNearest(tick.position - 0.01, tick.position);
    expect(result.position).toBeCloseTo(tick.position);
  });

  it('keeps a position at the limit at the limit, not pulled to a tick short of it', () => {
    const limit = tick.position + 0.01;
    const result = layout.snapToNearest(limit, limit);
    expect(result.position).toBe(limit);
    expect(result.snapped).toBe(false);
  });
});

vaultDescribe('timelineLayout', () => {
  // Five whole older years sit before the recent twelve months.

  describe('createTimelineLayout', () => {
    it('gives the recent twelve months the right half of the track', () => {
      expect(layout().recentShare).toBe(0.5);
    });

    it('maps the track ends and midpoint to dates', () => {
      const { positionToDate } = layout();
      expect(positionToDate(1).getTime()).toBe(maxDate.getTime());
      expect(positionToDate(0.5).getTime()).toBeCloseTo(maxDate.getTime() - YEAR_MS, -1);
      expect(positionToDate(0).getTime()).toBeCloseTo(minDate.getTime(), -1);
    });

    it('maps dates back to positions', () => {
      const { dateToPosition } = layout();
      expect(dateToPosition(maxDate)).toBe(1);
      expect(dateToPosition(new Date(maxDate.getTime() - YEAR_MS))).toBeCloseTo(0.5, 10);
      expect(dateToPosition(new Date(minDate.getTime() - 10 * YEAR_MS))).toBe(0);
    });

    it('lays out year, quarter and now ticks', () => {
      const { snapPoints, dateToPosition } = layout();
      const years = snapPoints.filter((p) => p.kind === 'year');
      const quarters = snapPoints.filter((p) => p.kind === 'quarter');
      const now = snapPoints.filter((p) => p.kind === 'now');

      expect(years.map((p) => p.date.getFullYear())).toEqual([2020, 2021, 2022, 2023, 2024, 2025]);
      expect(years.map((p) => p.position)).toEqual([
        0,
        ...[2021, 2022, 2023, 2024, 2025].map((y) =>
          expect.closeTo(dateToPosition(new Date(y, 0, 1)), 10)
        ),
      ]);
      expect(quarters.map((p) => p.position)).toEqual(
        quarters.map((p) => expect.closeTo(dateToPosition(p.date), 10))
      );
      expect(quarters.every((p) => p.date.getDate() === 1)).toBe(true);
      expect(now).toHaveLength(1);
      expect(now[0].position).toBe(1);
      expect(now[0].date.getTime()).toBe(maxDate.getTime());
    });

    it('skips a year label that sits too close to the first tick, which is not on 1 January', () => {
      const years = layout().snapPoints.filter((p) => p.kind === 'year');
      const labelled = years.filter((p) => p.showLabel);
      expect(labelled.map((p) => p.date.getFullYear())).toEqual([2020, 2022, 2024, 2025]);
    });

    describe.each([1, 3, 5, 8, 12, 20, 25])('%i older years at 320 px', (olderYears) => {
      const build = () =>
        createTimelineLayout({
          minDate: new Date(maxDate.getTime() - (olderYears + 1) * YEAR_MS),
          maxDate,
          trackWidth: 320,
        });
      const labelled = () => build().snapPoints.filter((p) => p.kind === 'year' && p.showLabel);

      it('keeps visible year labels at least a label width and a gap apart', () => {
        const xs = labelled().map((p) => p.position * 320);
        const gaps = xs.slice(1).map((x, i) => x - xs.slice(0, -1).at(i)!);
        for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(32 - 1e-6);
      });

      it('labels only years divisible by one interval from 1, 2, 5 or 10', () => {
        const years = labelled().map((p) => p.date.getFullYear());
        const fits = [1, 2, 5, 10].filter((n) => years.every((y) => y % n === 0));
        expect(fits.length).toBeGreaterThan(0);
      });

      it('keeps a snap point on every year', () => {
        const l = build();
        const years = l.snapPoints.filter((p) => p.kind === 'year');
        expect(years.length).toBeGreaterThanOrEqual(olderYears);
      });
    });

    it('uses the smallest interval that clears a label, so 10 older years at 320 px label every second year', () => {
      const { snapPoints } = createTimelineLayout({
        minDate: new Date(maxDate.getTime() - 11 * YEAR_MS),
        maxDate,
        trackWidth: 320,
      });
      const years = snapPoints
        .filter((p) => p.kind === 'year' && p.showLabel)
        .map((p) => p.date.getFullYear());
      expect(years.length).toBeGreaterThan(1);
      expect(years.every((y) => y % 2 === 0)).toBe(true);
    });

    it('snaps close to a snap point and leaves other positions alone', () => {
      const { snapToNearest, snapPoints } = layout();
      const last = snapPoints.filter((p) => p.kind === 'year').at(-1)!.position;
      expect(snapToNearest(last + 0.01)).toEqual({ position: last, snapped: true });
      const q = snapPoints.find((p) => p.kind === 'quarter')!.position;
      expect(snapToNearest(q - 0.01)).toEqual({ position: q, snapped: true });
      expect(snapToNearest(last)).toEqual({ position: last, snapped: false });
    });

    it('does not move a release midway between two ticks', () => {
      const { snapToNearest } = layout();
      expect(snapToNearest(0.5625)).toEqual({ position: 0.5625, snapped: false });
    });

    it('keeps every midpoint between neighbouring ticks free on a long history', () => {
      const { snapToNearest, snapPoints } = createTimelineLayout({
        minDate: new Date(maxDate.getTime() - 21 * YEAR_MS),
        maxDate,
        trackWidth: 320,
      });
      const positions = snapPoints.map((p) => p.position).sort((a, b) => a - b);
      for (let i = 1; i < positions.length; i++) {
        if (positions[i] - positions[i - 1] < 1e-9) continue;
        const mid = (positions[i] + positions[i - 1]) / 2;
        expect(snapToNearest(mid).snapped).toBe(false);
      }
    });

    it('gives a history under a year the whole track with no year ticks', () => {
      const shortMin = new Date(maxDate.getTime() - 90 * DAY_MS);
      const { positionToDate, dateToPosition, snapPoints, recentShare } = createTimelineLayout({
        minDate: shortMin,
        maxDate,
        trackWidth: 320,
      });
      expect(recentShare).toBe(1);
      expect(positionToDate(0).getTime()).toBe(shortMin.getTime());
      expect(positionToDate(1).getTime()).toBe(maxDate.getTime());
      const mid = positionToDate(0.5).getTime();
      expect(mid).toBeGreaterThan(shortMin.getTime());
      expect(mid).toBeLessThan(maxDate.getTime());
      expect(dateToPosition(shortMin)).toBe(0);
      expect(snapPoints.filter((p) => p.kind === 'year')).toHaveLength(0);
      expect(
        snapPoints.every((p) => p.kind === 'now' || p.date.getTime() >= shortMin.getTime())
      ).toBe(true);
    });

    it('handles a history of zero length', () => {
      const { positionToDate, dateToPosition } = createTimelineLayout({
        minDate: maxDate,
        maxDate,
        trackWidth: 320,
      });
      expect(positionToDate(0).getTime()).toBe(maxDate.getTime());
      expect(dateToPosition(maxDate)).toBe(1);
    });

    it('maps position 0 to minDate with a fractional older span', () => {
      const fracMin = new Date(maxDate.getTime() - 3.4 * YEAR_MS);
      const { positionToDate, dateToPosition, snapPoints } = createTimelineLayout({
        minDate: fracMin,
        maxDate,
        trackWidth: 320,
      });
      expect(positionToDate(0).getTime()).toBeCloseTo(fracMin.getTime(), -1);
      expect(dateToPosition(fracMin)).toBeCloseTo(0, 10);
      const years = snapPoints.filter((p) => p.kind === 'year');
      expect(years).toHaveLength(3);
      expect(years.every((p) => p.date.getTime() >= fracMin.getTime())).toBe(true);
    });

    it('is strictly increasing and clamped to the range', () => {
      for (const span of [0.25, 1, 2.5, 6]) {
        const lo = new Date(maxDate.getTime() - span * YEAR_MS);
        const { positionToDate } = createTimelineLayout({ minDate: lo, maxDate, trackWidth: 320 });
        let prev = -Infinity;
        for (let i = 0; i <= 20; i++) {
          const p = i / 20;
          const t = positionToDate(p).getTime();
          expect(t).toBeGreaterThan(prev);
          expect(t).toBeGreaterThanOrEqual(lo.getTime());
          expect(t).toBeLessThanOrEqual(maxDate.getTime());
          prev = t;
        }
      }
    });
  });

  describe('year ticks', () => {
    const build = (max: Date, min: Date) =>
      createTimelineLayout({ minDate: min, maxDate: max, trackWidth: 320 });
    const yearPoints = (l: ReturnType<typeof build>) =>
      l.snapPoints.filter((p) => p.kind === 'year');
    const ymd = (d: Date) => [d.getFullYear(), d.getMonth(), d.getDate()];

    it('puts each year tick on 1 January and snapping returns that date', () => {
      const max = new Date(2026, 8, 24, 12);
      const l = build(max, new Date(2022, 5, 10));
      const tick = yearPoints(l).find((p) => p.date.getFullYear() === 2024)!;
      expect(ymd(tick.date)).toEqual([2024, 0, 1]);
      const snapped = l.snapToNearest(tick.position);
      expect(ymd(l.positionToDate(snapped.position))).toEqual([2024, 0, 1]);
      expect(l.positionToDate(snapped.position).getHours()).toBe(0);
    });

    it('gives the same date for a label on maxDates a day apart', () => {
      const min = new Date(2022, 5, 10);
      const a = yearPoints(build(new Date(2026, 8, 24, 12), min));
      const b = yearPoints(build(new Date(2026, 8, 25, 12), min));
      const date = (pts: typeof a) =>
        pts.find((p) => p.date.getFullYear() === 2025)!.date.getTime();
      expect(date(a)).toBe(date(b));
    });

    it('keeps position 0 on minDate and drops a 1 January inside the last year', () => {
      const max = new Date(2026, 8, 24, 12);
      const min = new Date(2022, 5, 10);
      const l = build(max, min);
      const years = yearPoints(l);
      expect(years[0].position).toBe(0);
      expect(years[0].date.getTime()).toBe(min.getTime());
      expect(years.map((p) => p.date.getFullYear())).toEqual([2022, 2023, 2024, 2025]);
      expect(years.every((p) => p.date.getTime() <= max.getTime() - YEAR_MS)).toBe(true);
      for (const p of years) {
        expect(l.positionToDate(p.position).getTime()).toBe(p.date.getTime());
      }
    });
  });

  describe('recent share by length of history', () => {
    const withOlderYears = (older: number) =>
      createTimelineLayout({
        minDate: new Date(maxDate.getTime() - (older + 1) * YEAR_MS),
        maxDate,
        trackWidth: 320,
      });

    it.each([
      [5, 0.5],
      [5.01, 0.35],
      [10, 0.35],
      [10.01, 0.25],
      [20, 0.25],
      [20.01, 0.2],
      [25, 0.2],
    ])('gives %s older years a recent share of %s', (older, share) => {
      const l = withOlderYears(older);
      expect(l.recentShare).toBeCloseTo(share, 10);
      expect(l.dateToPosition(new Date(maxDate.getTime() - YEAR_MS))).toBeCloseTo(1 - share, 10);
      const quarters = l.snapPoints.filter((p) => p.kind === 'quarter').map((p) => p.position);
      expect(quarters).toEqual(
        l.snapPoints
          .filter((p) => p.kind === 'quarter')
          .map((p) => expect.closeTo(l.dateToPosition(p.date), 10))
      );
    });

    it.each([5, 5.01, 10.01, 20.01, 25])('round-trips dates across %s older years', (older) => {
      const l = withOlderYears(older);
      const minTime = maxDate.getTime() - (older + 1) * YEAR_MS;
      for (let i = 0; i <= 40; i++) {
        const t = minTime + ((maxDate.getTime() - minTime) * i) / 40;
        expect(l.positionToDate(l.dateToPosition(new Date(t))).getTime()).toBeCloseTo(t, -1);
      }
    });
  });

  describe('quarter labels by recent share', () => {
    const build = (older: number) =>
      createTimelineLayout({
        minDate: new Date(maxDate.getTime() - (older + 1) * YEAR_MS),
        maxDate,
        trackWidth: 320,
      });

    it.each([
      [3, 0.5, 3],
      [5, 0.5, 3],
      [8, 0.35, 1],
      [15, 0.25, 1],
      [25, 0.2, 1],
    ])('labels the right quarters with %s older years (share %s)', (older, share, labelled) => {
      const l = build(older);
      expect(l.recentShare).toBe(share);
      const quarters = l.snapPoints.filter((p) => p.kind === 'quarter');
      expect(quarters).toHaveLength(3);
      expect(quarters.filter((p) => p.showLabel)).toHaveLength(labelled);
      if (labelled === 1) expect(quarters[1].showLabel).toBe(true);
    });

    it.each([0.5, 3, 5, 5.5, 8, 12, 15, 25])(
      'no two visible labels overlap with %s older years at 320 px',
      (older) => {
        const xs = build(older)
          .snapPoints.filter((p) => p.showLabel)
          .map((p) => p.position * 320)
          .sort((a, b) => a - b);
        for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(28);
      }
    );
  });

  describe('tick label placement by measured width', () => {
    const TRACK = 320;
    // Widths as a French build measures them at 10 pt: 'Maintenant' is far wider than 'Now'.
    const frenchWidth = (p: { kind: string }) =>
      p.kind === 'now' ? 58 : p.kind === 'quarter' ? 30 : 16;
    const build = (older: number) =>
      createTimelineLayout({
        minDate: new Date(maxDate.getTime() - (older + 1) * YEAR_MS),
        maxDate,
        trackWidth: TRACK,
      });

    it.each([0.5, 3, 5, 8, 12, 25])(
      'keeps every placed label inside the track and clear of its neighbours with %s older years',
      (older) => {
        const { snapPoints } = build(older);
        const placed = placeTickLabels(snapPoints, snapPoints.map(frenchWidth), TRACK);
        expect(placed.length).toBeGreaterThan(0);
        const boxes = placed
          .map((p) => ({ left: p.left, right: p.left + p.width }))
          .sort((a, b) => a.left - b.left);
        for (const box of boxes) {
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(TRACK);
        }
        for (let i = 1; i < boxes.length; i++) {
          expect(boxes[i].left - boxes[i - 1].right).toBeGreaterThanOrEqual(4);
        }
      }
    );

    it('gives the now label its own measured width, ending at the track end', () => {
      const { snapPoints } = build(3);
      const placed = placeTickLabels(snapPoints, snapPoints.map(frenchWidth), TRACK);
      const now = placed.find((p) => snapPoints[p.index].kind === 'now')!;
      expect(now.width).toBe(58);
      expect(now.left).toBe(TRACK - 58);
    });

    it('centres a label on its tick when it fits', () => {
      const { snapPoints } = build(3);
      const placed = placeTickLabels(snapPoints, snapPoints.map(frenchWidth), TRACK);
      const quarter = placed.find((p) => snapPoints[p.index].kind === 'quarter')!;
      const px = snapPoints[quarter.index].position * TRACK;
      expect(quarter.left + quarter.width / 2).toBeCloseTo(px, 6);
    });

    it('drops the label that would collide with a wide now label and keeps its snap point', () => {
      const { snapPoints } = build(3);
      const wide = snapPoints.map((p) => (p.kind === 'now' ? 90 : frenchWidth(p)));
      const placed = placeTickLabels(snapPoints, wide, TRACK);
      const last = snapPoints.findLastIndex((p) => p.kind === 'quarter');
      expect(placed.some((p) => p.index === last)).toBe(false);
      expect(snapPoints[last].showLabel).toBe(true);
    });

    it('places nothing it has not measured, and only labels the layout asked for', () => {
      const { snapPoints } = build(3);
      const widths = snapPoints.map((p) => (p.kind === 'now' ? undefined : frenchWidth(p)));
      const placed = placeTickLabels(snapPoints, widths, TRACK);
      expect(placed.some((p) => snapPoints[p.index].kind === 'now')).toBe(false);
      expect(placed.every((p) => snapPoints[p.index].showLabel)).toBe(true);
    });

    it('places nothing on a track not yet laid out', () => {
      const { snapPoints } = build(3);
      expect(placeTickLabels(snapPoints, snapPoints.map(frenchWidth), 0)).toEqual([]);
    });
  });

  describe('quarter ticks', () => {
    const quarterLayout = (max: Date) =>
      createTimelineLayout({
        minDate: new Date(max.getFullYear() - 6, 0, 1),
        maxDate: max,
        trackWidth: 320,
      });

    it.each([
      [new Date(2026, 10, 19, 12), [1, 4, 7]],
      [new Date(2026, 9, 28, 12), [0, 3, 6]],
      [new Date(2026, 9, 31, 12), [0, 3, 6]],
    ])('returns each quarter date exactly for %s', (max, months) => {
      const l = quarterLayout(max);
      const quarters = l.snapPoints.filter((p) => p.kind === 'quarter');
      expect(quarters.map((p) => p.date.getMonth())).toEqual(months);
      for (const p of quarters) {
        expect(p.date.getDate()).toBe(1);
        expect(p.position).toBeCloseTo(l.dateToPosition(p.date), 10);
        const snapped = l.snapToNearest(p.position);
        expect(l.positionToDate(snapped.position).getTime()).toBe(p.date.getTime());
      }
    });
  });
});
