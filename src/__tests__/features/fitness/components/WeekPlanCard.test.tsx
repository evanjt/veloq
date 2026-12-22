import { act, fireEvent, render } from '@testing-library/react-native';
import { fitness, type FfiPlannedEvent, type FfiWeekPlanLine } from 'veloqrs';
import { WeekPlanCard } from '@/features/fitness/components/sections/WeekPlanCard';
import * as Notice from '@/shared/ui/Notice';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const TUESDAY = '2026-12-22';
const MONDAY = '2026-12-21';

function line(over: Record<string, unknown>): FfiWeekPlanLine {
  return {
    id: 'l1',
    week: MONDAY,
    day: TUESDAY,
    sport: 'WeightTraining',
    text: 'Upper B',
    position: 0,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  } as FfiWeekPlanLine;
}

function sourceEvent(over: Partial<FfiPlannedEvent>): FfiPlannedEvent {
  return {
    owner: 0,
    key: '77',
    name: 'Threshold 4 x 8',
    day: TUESDAY,
    sport: 'Ride',
    category: 0,
    lines: [],
    bar: [],
    ...over,
  } as FfiPlannedEvent;
}

const activity = {
  id: 'a1',
  name: 'Easy spin',
  type: 'Ride',
  load: 20,
  startDateLocal: `${MONDAY}T07:00:00`,
  movingTime: 1800,
  distance: 12000,
} as never;

describe('WeekPlanCard', () => {
  beforeEach(() => {
    jest.mocked(fitness.getWeekPlan).mockReset().mockReturnValue([]);
    jest.mocked(fitness.getPlannedEvents).mockReset().mockReturnValue([]);
    jest.mocked(fitness.changeWeekPlan).mockReset();
  });

  it('moves a line one day on from its arrow and puts it back from Undo', () => {
    const before = [line({ day: TUESDAY })];
    jest.mocked(fitness.getWeekPlan).mockReturnValue(before);
    jest.mocked(fitness.changeWeekPlan).mockReturnValue({
      before,
      after: [line({ day: '2026-12-23' })],
    });
    const raised = jest.spyOn(Notice, 'showNotice').mockReturnValue(1);

    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} activities={[]} />);
    fireEvent.press(getByTestId('week-plan-move-l1'));

    expect(fitness.changeWeekPlan).toHaveBeenLastCalledWith({
      tag: 'Move',
      inner: { id: 'l1', days: 1, withLater: false },
    });
    const undo = raised.mock.calls[0]![0].action!;
    act(() => undo.onPress());
    expect(fitness.changeWeekPlan).toHaveBeenLastCalledWith({
      tag: 'Restore',
      inner: { lines: before },
    });
  });

  it('prints a past day with a line and an unrelated activity, with no state', () => {
    jest.mocked(fitness.getWeekPlan).mockReturnValue([line({ day: MONDAY })]);

    const { getByText, queryByTestId } = render(
      <WeekPlanCard today={TUESDAY} activities={[activity]} />
    );

    expect(getByText('Upper B')).toBeTruthy();
    expect(getByText('Easy spin')).toBeTruthy();
    expect(queryByTestId('week-plan-state-l1')).toBeNull();
  });

  it('sits an activity recorded from a line under that line', () => {
    jest
      .mocked(fitness.getWeekPlan)
      .mockReturnValue([line({ day: MONDAY, recordedActivityId: 'a1' })]);

    const { getByTestId, queryByTestId } = render(
      <WeekPlanCard today={TUESDAY} activities={[activity]} />
    );

    expect(getByTestId('week-plan-line-l1')).toBeTruthy();
    expect(getByTestId('week-plan-recorded-a1')).toBeTruthy();
    expect(queryByTestId('week-plan-activity-a1')).toBeNull();
  });

  it('prints the source event and the own line of one day, and presses the source for nothing', () => {
    jest.mocked(fitness.getWeekPlan).mockReturnValue([line({ day: TUESDAY })]);
    jest.mocked(fitness.getPlannedEvents).mockReturnValue([sourceEvent({})]);

    const { getByText, getByTestId, queryByTestId } = render(
      <WeekPlanCard today={TUESDAY} activities={[]} />
    );

    expect(getByText('Threshold 4 x 8')).toBeTruthy();
    expect(getByText('Upper B')).toBeTruthy();
    expect(getByTestId('week-plan-source-77')).toBeTruthy();
    expect(queryByTestId('week-plan-move-77')).toBeNull();
    fireEvent.press(getByTestId('week-plan-source-77'));
    expect(fitness.changeWeekPlan).not.toHaveBeenCalled();
  });

  it('draws the undated lines before the days', () => {
    jest.mocked(fitness.getWeekPlan).mockReturnValue([line({ id: 'u1', day: undefined, text: 'Long walk' })]);

    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} activities={[]} />);

    expect(getByTestId('week-plan-undated')).toBeTruthy();
    expect(getByTestId('week-plan-line-u1')).toBeTruthy();
  });
});
