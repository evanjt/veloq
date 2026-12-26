/**
 * Scenario: a lifter glances at the phone between sets.
 *
 * Expected behaviour: the view draws the engine's focus state. It names the exercise and set in
 * hand, the previous and next exercise from the neighbours the engine gives, and a rest shows the
 * remaining time. Finishing the set sends one call to the owner of the session.
 */
import { fireEvent, render } from '@testing-library/react-native';
import {
  FfiBarKind,
  FfiFocusLoadingKind,
  FfiFocusPhase,
  FfiWeightUnit,
  type FfiFocusLoading,
  type FfiFocusSet,
  type FfiFocusState,
} from 'veloqrs';

import { StrengthFocusView } from '@/features/recording/components/StrengthFocusView';
import type { FocusListRow } from '@/features/recording/lib/strengthFocus';

jest.mock('react-i18next', () => require('../../../__shared__/i18nMock').keysWithValues());

const loading = (overrides: Partial<FfiFocusLoading>): FfiFocusLoading => ({
  kind: FfiFocusLoadingKind.Plates,
  platesPerSide: [],
  pieces: 1,
  fromPlates: true,
  ...overrides,
});

const current: FfiFocusSet = {
  exerciseCategory: 28,
  exerciseName: 1,
  setNumber: 2,
  setCount: 3,
  reps: 8,
  weightKg: 40,
  displayWeight: 40,
  weightUnit: FfiWeightUnit.Kilogram,
  weightStep: 2.5,
  weightDownKg: 37.5,
  weightUpKg: 42.5,
  warmUp: false,
  muscles: [
    { slug: 'quadriceps', intensity: 2 },
    { slug: 'hamstring', intensity: 1 },
  ],
};

const names = { current: 'Squat', previous: 'Deadlift', next: 'Row' };

const exerciseRows: FocusListRow[] = [
  { exercise: 0, name: 'Bench press', setsDone: 3, setCount: 3, set: 0, current: false },
  { exercise: 1, name: 'Deadlift', setsDone: 3, setCount: 3, set: 0, current: false },
  { exercise: 2, name: 'Squat', setsDone: 1, setCount: 3, set: 1, current: true },
  { exercise: 3, name: 'Row', setsDone: 0, setCount: 4, set: 0, current: false },
];

const props = {
  focus: undefined as unknown as FfiFocusState,
  names,
  exercises: [] as FocusListRow[],
  onFocusSet: jest.fn(),
  lift: { weighted: true, timed: false },
  gender: 'male' as const,
  nowMs: 0,
  onAdvance: jest.fn(),
  onStep: jest.fn(),
  onAdjustRest: jest.fn(),
  onNextSet: jest.fn(),
  onPreviousSet: jest.fn(),
  onNextExercise: jest.fn(),
  onFinish: jest.fn(),
  onAddExercise: jest.fn(),
  onClose: jest.fn(),
};

/** The state with an optional field absent, as the engine answers it. */
function without(state: FfiFocusState, key: 'previous' | 'current'): FfiFocusState {
  const { [key]: _omitted, ...rest } = state;
  return rest as FfiFocusState;
}

function focus(overrides: Partial<FfiFocusState> = {}): FfiFocusState {
  return {
    phase: FfiFocusPhase.Set,
    current,
    previous: { exerciseCategory: 5, setsDone: 3, setCount: 3 },
    next: { exerciseCategory: 23, setsDone: 0, setCount: 4 },
    canPreviousSet: true,
    canNextSet: true,
    canNextExercise: true,
    sessionVolumes: [],
    ...overrides,
  };
}

describe('StrengthFocusView', () => {
  it('skips to the next set or exercise from its buttons, and hides one with nowhere to go', () => {
    const onNextSet = jest.fn();
    const onNextExercise = jest.fn();
    const both = render(
      <StrengthFocusView
        {...props}
        focus={focus()}
        onNextSet={onNextSet}
        onNextExercise={onNextExercise}
      />
    );
    fireEvent.press(both.getByTestId('strength-focus-next-set'));
    fireEvent.press(both.getByTestId('strength-focus-next-exercise'));
    expect(onNextSet).toHaveBeenCalledTimes(1);
    expect(onNextExercise).toHaveBeenCalledTimes(1);

    const none = render(
      <StrengthFocusView {...props} focus={focus({ canNextSet: false, canNextExercise: false })} />
    );
    expect(none.queryByTestId('strength-focus-next-set')).toBeNull();
    expect(none.queryByTestId('strength-focus-next-exercise')).toBeNull();
  });

  it('goes back a set from its button, hides it at the first set, and says Reopen on a done set', () => {
    const onPreviousSet = jest.fn();
    const view = render(
      <StrengthFocusView {...props} focus={focus()} onPreviousSet={onPreviousSet} />
    );
    fireEvent.press(view.getByTestId('strength-focus-previous-set'));
    expect(onPreviousSet).toHaveBeenCalledTimes(1);
    expect(view.getByTestId('strength-focus-advance')).toHaveTextContent('strength.nowBar.endSet');

    const first = render(<StrengthFocusView {...props} focus={focus({ canPreviousSet: false })} />);
    expect(first.queryByTestId('strength-focus-previous-set')).toBeNull();

    const done = render(<StrengthFocusView {...props} focus={focus()} setDone />);
    expect(done.getByTestId('strength-focus-advance')).toHaveTextContent(
      'strength.nowBar.reopenSet'
    );
  });

  it('shows the set in hand with the previous and next exercise', () => {
    const { getByTestId } = render(<StrengthFocusView {...props} focus={focus()} />);
    expect(getByTestId('strength-focus-exercise').props.children).toBe('Squat');
    expect(getByTestId('strength-focus-previous').props.children).toContain('Deadlift');
    expect(getByTestId('strength-focus-next').props.children).toContain('Row');
  });

  it('names a warm-up as a warm-up and a working set by its working number', () => {
    const warm = render(
      <StrengthFocusView {...props} focus={focus({ current: { ...current, warmUp: true } })} />
    );
    expect(warm.getByTestId('strength-focus-set').props.children).toBe('strength.recorder.warmUp');
    const working = render(<StrengthFocusView {...props} focus={focus()} />);
    expect(working.getByTestId('strength-focus-set').props.children).toBe(
      'strength.focus.setOf:{"n":2,"total":3}'
    );
  });

  it('draws the body pair for a set that works muscles, and none for one that works none', () => {
    const worked = render(<StrengthFocusView {...props} focus={focus()} />);
    expect(worked.getByTestId('strength-focus-muscles')).toBeTruthy();

    const none = render(
      <StrengthFocusView {...props} focus={focus({ current: { ...current, muscles: [] } })} />
    );
    expect(none.queryByTestId('strength-focus-muscles')).toBeNull();
  });

  it('draws a second body for the effort done so far, and none before the first set', () => {
    const volume = {
      slug: 'chest',
      primarySets: 3,
      secondarySets: 0,
      weightedSets: 3,
      totalReps: 24,
      volumeKg: 960,
      exerciseNames: ['Bench Press'],
      shade: 5,
    };
    const done = render(
      <StrengthFocusView {...props} focus={focus({ sessionVolumes: [volume] })} />
    );
    expect(done.getByTestId('strength-focus-session-muscles')).toBeTruthy();
    expect(done.getByTestId('strength-focus-muscles')).toBeTruthy();

    const fresh = render(<StrengthFocusView {...props} focus={focus()} />);
    expect(fresh.queryByTestId('strength-focus-session-muscles')).toBeNull();
  });

  it('draws the equipment for a loading, once per dumbbell, and nothing for none', () => {
    const pair = loading({
      bar: FfiBarKind.DumbbellHandle,
      platesPerSide: [{ weightKg: 5, displayWeight: 5, count: 1 }],
      pieces: 2,
    });
    const drawn = render(
      <StrengthFocusView {...props} focus={focus({ current: { ...current, loading: pair } })} />
    );
    expect(drawn.getByTestId('strength-focus-equipment')).toBeTruthy();
    expect(drawn.getByTestId('strength-focus-piece-1')).toBeTruthy();

    const none = render(<StrengthFocusView {...props} focus={focus()} />);
    expect(none.queryByTestId('strength-focus-equipment')).toBeNull();
    expect(none.queryByTestId('strength-focus-unreachable')).toBeNull();
  });

  it('names the bar the plates go on and its weight', () => {
    const ez = loading({
      bar: FfiBarKind.EzBar,
      barWeight: 10,
      platesPerSide: [{ weightKg: 20, displayWeight: 20, count: 1 }],
    });
    const { getByTestId } = render(
      <StrengthFocusView {...props} focus={focus({ current: { ...current, loading: ez } })} />
    );
    const stated = getByTestId('strength-focus-bar').props.children;
    expect(stated).toContain('strength.equipment.ezBar');
    expect(stated).toContain('10');
    expect(getByTestId('strength-focus-piece-0').props.accessibilityLabel).toContain(stated);
  });

  it('says a weight the plates cannot make and names the weights either side', () => {
    const short = loading({ kind: FfiFocusLoadingKind.Unreachable, below: 37.5, above: 41 });
    const { getByTestId, getByText, queryByTestId } = render(
      <StrengthFocusView {...props} focus={focus({ current: { ...current, loading: short } })} />
    );
    expect(getByTestId('strength-focus-unreachable')).toBeTruthy();
    expect(getByText(/strength\.focus\.platesCannotMake/)).toBeTruthy();
    const nearest = getByText(/strength\.focus\.nearestTwo/).props.children;
    expect(nearest).toContain('37.5');
    expect(nearest).toContain('41');
    expect(queryByTestId('strength-focus-equipment')).toBeNull();
  });

  it('shows the time left in a timed rest', () => {
    const { getByTestId } = render(
      <StrengthFocusView
        {...props}
        focus={focus({
          phase: FfiFocusPhase.Rest,
          restStartedAt: 1_000,
          restSecs: 90,
          restEndsAt: 1_090,
        })}
        nowMs={1_030_000}
      />
    );
    expect(getByTestId('strength-focus-rest').props.children).toBe('1:00');
  });

  it('lists every exercise under the focus view and moves the focus to the one tapped', () => {
    const onFocusSet = jest.fn();
    const { getAllByTestId, getByTestId } = render(
      <StrengthFocusView
        {...props}
        focus={focus()}
        exercises={exerciseRows}
        onFocusSet={onFocusSet}
      />
    );
    expect(getAllByTestId(/^strength-focus-list-row-/)).toHaveLength(exerciseRows.length);
    fireEvent.press(getByTestId('strength-focus-list-row-2'));
    expect(onFocusSet).toHaveBeenCalledTimes(1);
    expect(onFocusSet).toHaveBeenCalledWith(2, 1);
  });

  it('shows no previous exercise on the first one', () => {
    const { queryByTestId } = render(
      <StrengthFocusView
        {...props}
        focus={without(focus(), 'previous')}
        names={{ ...names, previous: null }}
      />
    );
    expect(queryByTestId('strength-focus-previous')).toBeNull();
  });

  it('sends one advance when the set is done', () => {
    const onAdvance = jest.fn();
    const { getByTestId, getByText } = render(
      <StrengthFocusView {...props} focus={focus()} onAdvance={onAdvance} />
    );
    expect(getByText('strength.nowBar.endSet')).toBeTruthy();
    fireEvent.press(getByTestId('strength-focus-advance'));
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it('with no set left the focus view shows All sets done and Finish', () => {
    const onFinish = jest.fn();
    const { getByTestId, getByText } = render(
      <StrengthFocusView
        {...props}
        focus={without(focus({ phase: FfiFocusPhase.Finished }), 'current')}
        onFinish={onFinish}
      />
    );
    expect(getByText('strength.nowBar.allDone')).toBeTruthy();
    fireEvent.press(getByTestId('strength-focus-finish'));
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('collapses back to the full lift from its button, and leaves the set in hand alone', () => {
    const onClose = jest.fn();
    const onAdvance = jest.fn();
    const onStep = jest.fn();
    const view = render(
      <StrengthFocusView
        {...props}
        focus={focus()}
        onClose={onClose}
        onAdvance={onAdvance}
        onStep={onStep}
      />
    );
    const collapse = view.getByTestId('strength-focus-collapse');
    expect(collapse.props.accessibilityLabel).toBe('strength.focus.close');
    fireEvent.press(collapse);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAdvance).not.toHaveBeenCalled();
    expect(onStep).not.toHaveBeenCalled();
  });

  it('still collapses when no set is left to show', () => {
    const onClose = jest.fn();
    const { getByTestId } = render(
      <StrengthFocusView
        {...props}
        focus={without(focus({ phase: FfiFocusPhase.Finished }), 'current')}
        onClose={onClose}
      />
    );
    fireEvent.press(getByTestId('strength-focus-collapse'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
