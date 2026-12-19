/**
 * Scenario: tabs sharing a strip with `flex: 1` give each an equal share, and a
 * label wider than its share was cut off with an ellipsis.
 *
 * Expected behaviour: equal tabs while every tab fits its share; the row filled
 * edge to edge while the tabs fit together; labels shrunk by one factor down to a
 * floor; scrolling only past that floor.
 */

import { layoutTabStrip, neededTabWidths, scrollOffsetToShow } from '@/shared/ui/tabStripLayout';

describe('neededTabWidths', () => {
  it('adds the padding either side of each measured tab', () => {
    expect(neededTabWidths([300, 40], 2, 8)).toStrictEqual([316, 56]);
  });

  it('gives an unmeasured tab no width, so the strip waits for it', () => {
    expect(neededTabWidths([300], 3, 8)).toStrictEqual([316, 0, 0]);
  });

  it('gives every tab no width before anything is measured', () => {
    expect(neededTabWidths([], 2, 8)).toStrictEqual([0, 0]);
  });
});

describe('layoutTabStrip', () => {
  it('keeps equal tabs when every tab fits its share', () => {
    const layout = layoutTabStrip([80, 90, 70, 85], 400);

    expect(layout.scrolls).toBe(false);
    expect(layout.widths).toStrictEqual([100, 100, 100, 100]);
    expect(layout.offsets).toStrictEqual([0, 100, 200, 300]);
  });

  it('keeps equal tabs when a tab is exactly its share', () => {
    expect(layoutTabStrip([100, 100], 200).scrolls).toBe(false);
  });

  it('fills the row when one label is past its share but all fit together', () => {
    const layout = layoutTabStrip([80, 130, 70, 85], 400);

    expect(layout.scrolls).toBe(false);
    expect(layout.labelScale).toBe(1);
    expect(layout.widths).toStrictEqual([88.75, 138.75, 78.75, 93.75]);
    expect(layout.contentWidth).toBe(400);
    expect(layout.offsets).toStrictEqual([0, 88.75, 227.5, 306.25]);
  });

  it('does not scroll when the needs add up to exactly the width', () => {
    const layout = layoutTabStrip([80, 130, 90, 100], 400);

    expect(layout.scrolls).toBe(false);
    expect(layout.widths).toStrictEqual([80, 130, 90, 100]);
  });

  it('shrinks every label by one factor when the needs just exceed the width', () => {
    const layout = layoutTabStrip([100, 160, 80, 100], 400, 10, 0.75);

    expect(layout.scrolls).toBe(false);
    expect(layout.labelScale).toBeGreaterThan(0.75);
    expect(layout.labelScale).toBeLessThan(1);
    expect(layout.contentWidth).toBeLessThanOrEqual(400);
    expect(layout.contentWidth).toBeGreaterThan(399);
  });

  it('scrolls with content-sized tabs once shrinking to the floor cannot fit', () => {
    const layout = layoutTabStrip([150, 220, 120, 150], 400, 10, 0.75);

    expect(layout.scrolls).toBe(true);
    expect(layout.labelScale).toBe(1);
    expect(layout.widths).toStrictEqual([150, 220, 120, 150]);
  });

  it('rounds each need up to a whole device pixel', () => {
    const layout = layoutTabStrip([250.1, 90.1], 400, 0, 1, 2.75);

    const extra = (400 - (688 + 248) / 2.75) / 2;

    expect(layout.widths[0]).toBeCloseTo(688 / 2.75 + extra);
    expect(layout.widths[0]).toBeGreaterThanOrEqual(250.1);
    expect(layout.widths[0] + layout.widths[1]).toBeCloseTo(400);
  });

  it('keeps equal tabs before anything is measured', () => {
    const layout = layoutTabStrip([], 400);

    expect(layout.scrolls).toBe(false);
    expect(layout.widths).toStrictEqual([]);
  });

  it('keeps equal tabs while a tab is still unmeasured', () => {
    expect(layoutTabStrip([80, 0, 70], 300).scrolls).toBe(false);
  });

  it('keeps equal tabs while a wide tab is measured and the rest are not', () => {
    expect(layoutTabStrip(neededTabWidths([300], 3, 8), 300).scrolls).toBe(false);
  });
});

describe('scrollOffsetToShow', () => {
  const widths = [100, 100, 100, 100, 100, 100];
  const offsets = [0, 100, 200, 300, 400, 500];

  it('centres the active tab in the viewport', () => {
    expect(scrollOffsetToShow(offsets[3], widths[3], 300, 600)).toBe(200);
  });

  it('stays at the start for the first tab', () => {
    expect(scrollOffsetToShow(offsets[0], widths[0], 300, 600)).toBe(0);
  });

  it('stops at the end for the last tab', () => {
    expect(scrollOffsetToShow(offsets[5], widths[5], 300, 600)).toBe(300);
  });
});
