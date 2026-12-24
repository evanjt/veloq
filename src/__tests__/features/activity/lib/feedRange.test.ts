import {
  feedOldestDay,
  feedRangeForPreset,
  feedStartPage,
  firstRangePage,
  olderRangePage,
  type FeedRange,
} from '@/features/activity/lib/feedRange';

function pagesOf(range: FeedRange): FeedRange[] {
  const pages = [firstRangePage(range)];
  for (;;) {
    const next = olderRangePage(range, pages[pages.length - 1]);
    if (!next) return pages;
    pages.push(next);
  }
}

describe('feed range paging', () => {
  it('covers March 2024 exactly, from the newest day back, and never leaves it', () => {
    const range = { oldest: '2024-03-01', newest: '2024-03-31' };
    const pages = pagesOf(range);
    expect(pages).toEqual([
      { oldest: '2024-03-02', newest: '2024-03-31' },
      { oldest: '2024-03-01', newest: '2024-03-01' },
    ]);
  });

  it('reads a range shorter than a page in one page', () => {
    const range = { oldest: '2024-03-10', newest: '2024-03-12' };
    expect(pagesOf(range)).toEqual([range]);
  });

  it('leaves no gap and no overlap across a long range', () => {
    const range = { oldest: '2023-01-01', newest: '2023-12-31' };
    const pages = pagesOf(range);
    expect(pages[0].newest).toBe(range.newest);
    expect(pages[pages.length - 1].oldest).toBe(range.oldest);
    for (let i = 1; i < pages.length; i++) {
      const day = new Date(`${pages[i].newest}T00:00:00Z`).getTime() + 86400000;
      expect(new Date(day).toISOString().slice(0, 10)).toBe(pages[i - 1].oldest);
    }
  });
});

describe('feed range presets', () => {
  it('names the last 90 days including today', () => {
    expect(feedRangeForPreset('last90Days', '2026-10-06')).toEqual({
      oldest: '2026-07-09',
      newest: '2026-10-06',
    });
  });

  it('names this year up to today and last year whole', () => {
    expect(feedRangeForPreset('thisYear', '2026-10-06')).toEqual({
      oldest: '2026-01-01',
      newest: '2026-10-06',
    });
    expect(feedRangeForPreset('lastYear', '2026-10-06')).toEqual({
      oldest: '2025-01-01',
      newest: '2025-12-31',
    });
  });
});

describe('feed start page', () => {
  it('starts at the newest stored day when the library holds nothing recent', () => {
    expect(feedStartPage('2025-11-12', '2026-12-18')).toEqual({
      oldest: '2025-10-14',
      newest: '2025-11-12',
    });
  });

  it('starts at today when the newest ride falls inside the first 30 days', () => {
    const today = { oldest: '2026-11-19', newest: '2026-12-18' };
    expect(feedStartPage('2026-12-01', '2026-12-18')).toEqual(today);
    expect(feedStartPage('2026-11-19', '2026-12-18')).toEqual(today);
  });

  it('starts at today for an empty library', () => {
    expect(feedStartPage(null, '2026-12-18')).toEqual({
      oldest: '2026-11-19',
      newest: '2026-12-18',
    });
  });
});

describe('feed oldest day', () => {
  it('reaches a file or Garmin activity older than the intervals.icu census', () => {
    // The athlete's intervals.icu account starts in 2023, and a file imported
    // from 2015 is stored beside it. The feed must scroll back to 2015.
    expect(feedOldestDay('2023-01-10', '2015-03-01')).toBe('2015-03-01');
  });

  it('keeps the census day when the stored span starts after it', () => {
    expect(feedOldestDay('2015-03-01', '2015-03-05')).toBe('2015-03-01');
  });

  it('keeps the census day when the stored span agrees with it', () => {
    expect(feedOldestDay('2015-03-01', '2015-03-01')).toBe('2015-03-01');
  });

  it('takes the census day alone when nothing is stored', () => {
    expect(feedOldestDay('2023-01-10', null)).toBe('2023-01-10');
  });

  it('takes the stored span alone for a library with no census, such as files or Garmin', () => {
    expect(feedOldestDay(null, '2015-03-01')).toBe('2015-03-01');
  });

  it('is null for an empty library', () => {
    expect(feedOldestDay(null, null)).toBeNull();
  });
});
