import { renderHook } from '@testing-library/react-native';
import { useRouteGroups } from '@/features/routes/hooks/useRouteGroups';
import { useGroupSummaries } from '@/features/routes/hooks/useEngine';

jest.mock('@/features/routes/hooks/useEngine', () => ({
  useGroupSummaries: jest.fn(),
}));
jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/engineMock').engineModule({ ready: true })
);

const mixedLoop = {
  groupId: 'g1',
  representativeId: 'a1',
  sportType: 'Ride',
  sportTypes: ['Ride', 'Walk'],
  activityCount: 5,
  bounds: null,
  customName: 'The river loop',
};

function summary(customName?: string) {
  return {
    groupId: 'r_9',
    representativeId: 'a1',
    sportType: '',
    sportTypes: ['Ride'],
    activityCount: 2,
    bounds: null,
    customName,
  };
}

async function namesFor(customName?: string) {
  (useGroupSummaries as jest.Mock).mockReturnValue({
    summaries: [summary(customName)],
    totalCount: 1,
    refresh: jest.fn(),
  });
  const { result } = await renderHook(() => useRouteGroups({}));
  return result.current.groups.map((group) => group.name);
}

/**
 * Scenario: one loop, ridden four times and walked once. The engine groups it
 * as one route, sport-blind, and reports every sport that has traversed it.
 *
 * Expected behaviour: asking for walking routes finds it. Filtering on the
 * representative's sport alone drops the loop from every sport but one, which
 * is what the recording overlay picker did.
 */
describe('useRouteGroupsSportFilter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useGroupSummaries as jest.Mock).mockReturnValue({
      summaries: [mixedLoop],
      totalCount: 1,
      refresh: jest.fn(),
    });
  });

  it('offers a loop that has been walked to a walk, not only to a ride', async () => {
    const { result } = await renderHook(() => useRouteGroups({ type: 'Walk' }));

    expect(result.current.groups.map((g) => g.id)).toEqual(['g1']);
  });

  it('still offers it to the sport most of its members carry', async () => {
    const { result } = await renderHook(() => useRouteGroups({ type: 'Ride' }));

    expect(result.current.groups.map((g) => g.id)).toEqual(['g1']);
  });

  it('does not offer it to a sport nothing traversed it in', async () => {
    const { result } = await renderHook(() => useRouteGroups({ type: 'Swim' }));

    expect(result.current.groups).toEqual([]);
  });

  describe('the hook is a read, not a second owner of renaming', () => {
    vaultIt(
      'returns no rename of its own, so a route is renamed only through the names command',
      async () => {
        const { result } = await renderHook(() => useRouteGroups({}));

        expect(result.current).not.toHaveProperty('renameRoute');
      }
    );
  });

  describe('a group the engine gave no label', () => {
    it('keeps a single sport in the membership set without giving the group a sport label', async () => {
      (useGroupSummaries as jest.Mock).mockReturnValue({
        summaries: [{ ...mixedLoop, sportType: '', sportTypes: ['Run'] }],
        totalCount: 1,
        refresh: jest.fn(),
      });

      const { result } = await renderHook(() => useRouteGroups({}));

      expect(result.current.groups[0].sportTypes).toEqual(['Run']);
    });

    vaultIt('keeps an empty membership set empty rather than inventing a sport', async () => {
      (useGroupSummaries as jest.Mock).mockReturnValue({
        summaries: [{ ...mixedLoop, sportType: '', sportTypes: [] }],
        totalCount: 1,
        refresh: jest.fn(),
      });

      const { result } = await renderHook(() => useRouteGroups({}));

      expect(result.current.groups[0].sportTypes).toEqual([]);
    });
  });
});

/**
 * Scenario: a route group reaches the recording overlay picker before the
 * engine has minted its name, so its summary carries no `customName`.
 *
 * Expected behaviour: the hook hands the picker an empty name, which the
 * picker renders as the localised default. The group id is never the name.
 */
describe('useRouteGroupsUnnamed', () => {
  it('leaves an unnamed group unnamed rather than naming it by its id', async () => {
    expect(await namesFor(undefined)).toEqual(['']);
  });

  vaultIt('keeps the name the engine minted or the athlete set', async () => {
    expect(await namesFor('Route 3')).toEqual(['Route 3']);
  });
});
