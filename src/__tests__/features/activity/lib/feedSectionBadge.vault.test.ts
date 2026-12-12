import { feedSectionBadge } from '@/features/activity/lib/feedSectionBadge';

describe('feedSectionBadge', () => {
  it('shows the record count when a section set a record', () => {
    expect(feedSectionBadge({ sections: 10, prs: 2, faster: 7, slower: 1 })).toEqual({
      kind: 'pr',
      count: 2,
    });
  });

  it('shows the record count over a larger faster count', () => {
    expect(feedSectionBadge({ sections: 10, prs: 1, faster: 9, slower: 0 })).toEqual({
      kind: 'pr',
      count: 1,
    });
  });

  it('shows the faster count when no section set a record', () => {
    expect(feedSectionBadge({ sections: 8, prs: 0, faster: 7, slower: 1 })).toEqual({
      kind: 'faster',
      count: 7,
    });
  });

  it('shows no badge when every counted section is slower', () => {
    expect(feedSectionBadge({ sections: 3, prs: 0, faster: 0, slower: 3 })).toBeNull();
  });

  it('shows no badge when no section is counted', () => {
    expect(feedSectionBadge({ sections: 0, prs: 0, faster: 0, slower: 0 })).toBeNull();
  });

  it('shows no badge when the activity has no counts', () => {
    expect(feedSectionBadge(undefined)).toBeNull();
  });
});
