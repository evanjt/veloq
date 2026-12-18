import {
  sectionRowHeight,
  sectionRowShowsRange,
} from '@/features/activity/lib/sectionInlineRowLayout';

describe('sectionRowHeight', () => {
  it('holds a one-way row to 72 and a two-way row to 104 at the default text size', () => {
    expect(sectionRowHeight({ directions: 1, fontScale: 1 })).toBeLessThanOrEqual(72);
    expect(sectionRowHeight({ directions: 2, fontScale: 1 })).toBeLessThanOrEqual(104);
  });

  it('grows with text size by no more than the text size', () => {
    const one = sectionRowHeight({ directions: 1, fontScale: 1 });
    const two = sectionRowHeight({ directions: 2, fontScale: 1 });

    expect(sectionRowHeight({ directions: 1, fontScale: 1.3 })).toBeLessThanOrEqual(one * 1.3);
    expect(sectionRowHeight({ directions: 2, fontScale: 1.3 })).toBeLessThanOrEqual(two * 1.3);
  });

  it('stops growing past the dense cap and never shrinks below the default size', () => {
    expect(sectionRowHeight({ directions: 1, fontScale: 2 })).toBe(
      sectionRowHeight({ directions: 1, fontScale: 1.3 })
    );
    expect(sectionRowHeight({ directions: 1, fontScale: 0.8 })).toBe(
      sectionRowHeight({ directions: 1, fontScale: 1 })
    );
  });

  it('adds one direction line per direction', () => {
    expect(sectionRowHeight({ directions: 2, fontScale: 1 })).toBeGreaterThan(
      sectionRowHeight({ directions: 1, fontScale: 1 })
    );
  });
});

describe('sectionRowShowsRange', () => {
  it('keeps the range beside the plot on a wide row at the default text size', () => {
    expect(sectionRowShowsRange(375, 1)).toBe(true);
  });

  it('drops the range on a narrow row so the pace keeps its room', () => {
    expect(sectionRowShowsRange(300, 1)).toBe(false);
  });

  it('drops the range sooner at a larger text size', () => {
    const width = 360;

    expect(sectionRowShowsRange(width, 1)).toBe(true);
    expect(sectionRowShowsRange(width, 1.3)).toBe(false);
  });

  it('stops growing the pace past the dense cap', () => {
    expect(sectionRowShowsRange(400, 2)).toBe(sectionRowShowsRange(400, 1.3));
  });

  it('shows the range before the row has been measured', () => {
    expect(sectionRowShowsRange(undefined, 1.3)).toBe(true);
  });

  it('drops the range on a row with no width at all', () => {
    expect(sectionRowShowsRange(0, 1)).toBe(false);
  });
});
