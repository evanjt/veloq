import { mergeHasMore } from '@/features/routes/lib/routesPageQuery';

describe('mergeHasMore', () => {
  // An empty page at offset zero of a list with any rows reads as having more.
  const zeroLimitAnswer = { hasMoreGroups: true, hasMoreSections: true };

  it('keeps a finished section list finished across a groups read', () => {
    expect(
      mergeHasMore(
        'groups',
        { ...zeroLimitAnswer, hasMoreGroups: false },
        { hasMoreGroups: true, hasMoreSections: false }
      )
    ).toEqual({ hasMoreGroups: false, hasMoreSections: false });
  });

  it('keeps a finished group list finished across a sections read', () => {
    expect(
      mergeHasMore(
        'sections',
        { ...zeroLimitAnswer, hasMoreSections: false },
        { hasMoreGroups: false, hasMoreSections: true }
      )
    ).toEqual({ hasMoreGroups: false, hasMoreSections: false });
  });

  it('keeps an unfinished list unfinished while the other is paged', () => {
    expect(
      mergeHasMore(
        'groups',
        { hasMoreGroups: true, hasMoreSections: false },
        { hasMoreGroups: true, hasMoreSections: true }
      )
    ).toEqual({ hasMoreGroups: true, hasMoreSections: true });
  });

  it('takes both answers from a read of both lists', () => {
    expect(
      mergeHasMore(
        'both',
        { hasMoreGroups: true, hasMoreSections: false },
        { hasMoreGroups: false, hasMoreSections: true }
      )
    ).toEqual({ hasMoreGroups: true, hasMoreSections: false });
  });
});
