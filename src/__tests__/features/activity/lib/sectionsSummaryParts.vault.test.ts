import { sectionsSummaryParts } from '@/features/activity/lib/sectionsSummaryParts';

describe('sectionsSummaryParts', () => {
  it('leaves out the PR part when there are none', () => {
    expect(sectionsSummaryParts({ total: 13, prs: 0, faster: 7, slower: 1 })).toEqual([
      { kind: 'total', n: 13 },
      { kind: 'faster', n: 7 },
      { kind: 'slower', n: 1 },
    ]);
  });

  it('keeps the total alone when no section has a standing', () => {
    expect(sectionsSummaryParts({ total: 4, prs: 0, faster: 0, slower: 0 })).toEqual([
      { kind: 'total', n: 4 },
    ]);
  });

  it('lists the total, PRs, faster and slower in that order', () => {
    expect(sectionsSummaryParts({ total: 13, prs: 2, faster: 7, slower: 1 })).toEqual([
      { kind: 'total', n: 13 },
      { kind: 'prs', n: 2 },
      { kind: 'faster', n: 7 },
      { kind: 'slower', n: 1 },
    ]);
  });

  it('returns no parts for an activity with no sections', () => {
    expect(sectionsSummaryParts({ total: 0, prs: 0, faster: 0, slower: 0 })).toEqual([]);
  });
});
