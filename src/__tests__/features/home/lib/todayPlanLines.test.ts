import { FfiWeekPlanKind, fitness, type FfiWeekPlanLine } from 'veloqrs';

import { readTodayPlanLines } from '@/features/home/lib/todayPlanLines';

function line(over: Record<string, unknown>): FfiWeekPlanLine {
  return {
    id: 'l1',
    activityIds: [] as string[],
    week: '2026-12-21',
    day: '2026-12-22',
    sport: 'Run',
    text: 'Easy run',
    kind: FfiWeekPlanKind.Session,
    position: 0,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  } as FfiWeekPlanLine;
}

describe('readTodayPlanLines', () => {
  beforeEach(() => jest.mocked(fitness.getWeekPlan).mockReset());

  it('reads the week holding today and keeps the lines on today', () => {
    jest
      .mocked(fitness.getWeekPlan)
      .mockReturnValue([
        line({}),
        line({ id: 'l2', day: '2026-12-23' }),
        line({ id: 'l3', day: undefined }),
      ]);

    expect(readTodayPlanLines('2026-12-22').map((l) => l.id)).toEqual(['l1']);
    expect(fitness.getWeekPlan).toHaveBeenCalledWith('2026-12-21');
  });

  it('keeps the sessions and races on today, never a note, time away or a target', () => {
    jest
      .mocked(fitness.getWeekPlan)
      .mockReturnValue([
        line({ id: 'session' }),
        line({ id: 'race', kind: FfiWeekPlanKind.Race }),
        line({ id: 'note', kind: FfiWeekPlanKind.Note, sport: '' }),
        line({ id: 'away', kind: FfiWeekPlanKind.Away, sport: '' }),
      ]);

    expect(readTodayPlanLines('2026-12-22').map((l) => l.id)).toEqual(['session', 'race']);
  });

  it('reads Monday as its own week and Sunday as the week before it', () => {
    jest.mocked(fitness.getWeekPlan).mockReturnValue([]);
    readTodayPlanLines('2026-12-21');
    expect(fitness.getWeekPlan).toHaveBeenLastCalledWith('2026-12-21');
    readTodayPlanLines('2026-12-27');
    expect(fitness.getWeekPlan).toHaveBeenLastCalledWith('2026-12-21');
  });
});
