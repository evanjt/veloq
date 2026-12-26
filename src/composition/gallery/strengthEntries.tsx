import React from 'react';
import { View } from 'react-native';
import {
  FfiFocusPhase,
  FfiWatchAction,
  FfiWatchStage,
  FfiWeightUnit,
  type FfiFocusSet,
  type FfiFocusState,
  type FfiLiveStrengthExercise,
  type FfiLiveStrengthSession,
  type FfiLiveStrengthSet,
  type FfiStrengthStartData,
  type FfiWatchStatus,
} from 'veloqrs';
import { StrengthStart } from '@/features/recording/components/StrengthStart';
import { StrengthFocusView } from '@/features/recording/components/StrengthFocusView';
import { StrengthExerciseCard } from '@/features/recording/components/StrengthExerciseCard';
import { StrengthNowBar } from '@/features/recording/components/StrengthNowBar';
import { StrengthHeaderTitle } from '@/features/recording/components/StrengthLiveHeader';
import { StrengthWatchPaused } from '@/features/recording/components/StrengthWatchPaused';
import {
  StrengthWatchSheetBody,
  type StrengthWatchSheetBodyProps,
} from '@/features/recording/components/StrengthWatchSheet';
import { spacing } from '@/theme';
import type { GalleryEntry, GalleryVariant } from '@/shared/gallery/types';

function entry<P>(e: GalleryEntry<P>): GalleryEntry {
  return e as unknown as GalleryEntry;
}

/** A variant whose props are read when the gallery draws it, so a rest runs from that moment. */
function lazy<P>(name: string, props: () => P): GalleryVariant<P> {
  return {
    name,
    get props() {
      return props();
    },
  };
}

const noop = () => undefined;

type StartFixture = React.ComponentProps<typeof StrengthStart>;
type FocusFixture = React.ComponentProps<typeof StrengthFocusView>;

interface LiveFixture {
  session: FfiLiveStrengthSession;
  focus: FfiFocusState;
}

const START_DATA: FfiStrengthStartData = {
  live: false,
  groups: [
    {
      signature: 'gallery-lower',
      times: 12,
      lastDoneDays: 3,
      latestActivityId: 'gallery-strength-1',
      muscles: [
        { slug: 'quadriceps', intensity: 2 },
        { slug: 'gluteal', intensity: 2 },
        { slug: 'hamstring', intensity: 1 },
      ],
      equipment: ['barbell', 'machine'],
      exerciseNames: ['Back squat', 'Leg press', 'Calf raise'],
    },
    {
      signature: 'gallery-upper',
      times: 9,
      lastDoneDays: 6,
      latestActivityId: 'gallery-strength-2',
      muscles: [
        { slug: 'chest', intensity: 2 },
        { slug: 'triceps', intensity: 1 },
        { slug: 'deltoids', intensity: 1 },
      ],
      equipment: ['barbell', 'dumbbell'],
      exerciseNames: ['Bench press', 'Overhead press', 'Triceps pushdown'],
    },
  ],
  workouts: [
    { id: 'gallery-workout-1', name: 'Heavy lower day', exerciseCount: 4, setCount: 14 },
    { id: 'gallery-workout-2', name: 'Pull day', exerciseCount: 5, setCount: 16 },
  ],
  removed: [],
  unticked: [],
};

const liveSet = (over: Partial<FfiLiveStrengthSet>): FfiLiveStrengthSet => ({
  warmUp: false,
  done: false,
  needsValue: false,
  fromWatchFile: false,
  ...over,
});

function liveExercise(
  name: string,
  sets: FfiLiveStrengthSet[],
  over: Partial<FfiLiveStrengthExercise> = {}
): FfiLiveStrengthExercise {
  return {
    category: 28,
    labelKey: name,
    displayName: name,
    equipment: 'barbell',
    oneSided: false,
    sets,
    lastDaysAgo: 4,
    weighted: true,
    timed: false,
    volume: 0,
    ...over,
  };
}

const NOW_S = () => Date.now() / 1000;

function liveFixture(resting: boolean): LiveFixture {
  const now = NOW_S();
  const squat = liveExercise(
    'Back squat',
    [
      liveSet({ reps: 8, weightKg: 60, displayWeight: 60, warmUp: true, done: true }),
      liveSet({ reps: 5, weightKg: 100, displayWeight: 100, done: true, workingNo: 1 }),
      liveSet({ reps: 5, weightKg: 100, displayWeight: 100, done: false, workingNo: 2 }),
      liveSet({ reps: 5, weightKg: 100, displayWeight: 100, done: false, workingNo: 3 }),
    ],
    { volume: 500, restSecs: 120 }
  );
  const row = liveExercise(
    'Barbell row',
    [
      liveSet({ reps: 8, weightKg: 70, displayWeight: 70, workingNo: 1 }),
      liveSet({ reps: 8, weightKg: 70, displayWeight: 70, workingNo: 2 }),
    ],
    { category: 23, lastDaysAgo: 9 }
  );
  const session: FfiLiveStrengthSession = {
    id: 'gallery-live',
    weightUnit: FfiWeightUnit.Kilogram,
    begun: true,
    startedAt: now - 900,
    exercises: [squat, row],
    groups: [],
    currentExercise: 0,
    currentSet: 2,
    ...(resting ? { restStartedAt: now - 40 } : {}),
    notes: [],
    setsDone: 2,
    setCount: 6,
    workingSetsDone: 1,
    volume: 500,
    heartRateTrace: [],
    lastDoneExercise: 0,
    watchFinishOffered: false,
  };
  return { session, focus: focusState(resting ? FfiFocusPhase.Rest : FfiFocusPhase.Set) };
}

function focusState(phase: FfiFocusPhase): FfiFocusState {
  const now = NOW_S();
  const current: FfiFocusSet = {
    exerciseCategory: 28,
    exerciseName: 1,
    setNumber: 3,
    setCount: 4,
    reps: 5,
    weightKg: 100,
    displayWeight: 100,
    weightUnit: FfiWeightUnit.Kilogram,
    weightStep: 2.5,
    weightDownKg: 97.5,
    weightUpKg: 102.5,
    warmUp: false,
    muscles: [
      { slug: 'quadriceps', intensity: 2 },
      { slug: 'gluteal', intensity: 2 },
      { slug: 'hamstring', intensity: 1 },
    ],
  };
  const resting = phase === FfiFocusPhase.Rest;
  return {
    phase,
    startedAt: now - 900,
    current,
    next: { exerciseCategory: 23, setsDone: 0, setCount: 2 },
    canPreviousSet: true,
    canNextSet: true,
    canNextExercise: true,
    sessionVolumes: [
      {
        slug: 'chest',
        primarySets: 3,
        secondarySets: 0,
        weightedSets: 3,
        totalReps: 15,
        volumeKg: 900,
        exerciseNames: ['Bench press'],
        shade: 5,
      },
    ],
    ...(resting ? { restStartedAt: now - 40, restSecs: 120, restEndsAt: now + 80 } : {}),
  };
}

function focusProps(phase: FfiFocusPhase): FocusFixture {
  return {
    focus: focusState(phase),
    names: { current: 'Back squat', previous: null, next: 'Barbell row' },
    exercises: [
      { exercise: 0, name: 'Back squat', setsDone: 1, setCount: 3, set: 1, current: true },
      { exercise: 1, name: 'Barbell row', setsDone: 0, setCount: 3, set: 0, current: false },
    ],
    onFocusSet: noop,
    lift: { weighted: true, timed: false },
    gender: 'male',
    nowMs: Date.now(),
    onAdvance: noop,
    onStep: noop,
    onAdjustRest: noop,
    onNextSet: noop,
    onPreviousSet: noop,
    onNextExercise: noop,
    onFinish: noop,
    onAddExercise: noop,
    onClose: noop,
  };
}

function LiveWorkout({ session, focus }: LiveFixture) {
  return (
    <View>
      {session.exercises.map((exercise, index) => (
        <StrengthExerciseCard
          key={exercise.displayName}
          index={index}
          exercise={exercise}
          weightUnit={session.weightUnit}
          currentSet={session.currentExercise === index ? session.currentSet : undefined}
          hasPrevious={index > 0}
          hasNext={index < session.exercises.length - 1}
          edit={noop}
          toggleDone={noop}
          editValue={noop}
          onReorder={noop}
        />
      ))}
      <StrengthNowBar
        session={session}
        focus={focus}
        onEndSet={noop}
        onEdit={noop}
        onOpenFocus={noop}
        onStartSet={noop}
        onAdjustRest={noop}
        onFinish={noop}
        onAddExercise={noop}
        covered={false}
      />
    </View>
  );
}

type HeaderFixture = React.ComponentProps<typeof StrengthHeaderTitle>;
type PausedFixture = React.ComponentProps<typeof StrengthWatchPaused>;

/** Two minutes of readings, rising through a set and easing into the rest. */
const HEART_RATE_TRACE = [92, 96, 104, 115, 126, 137, 146, 151, 149, 141, 133, 126, 120, 118];

function headerProps(): HeaderFixture {
  const now = NOW_S();
  return {
    startedAt: now - 1260,
    setsDone: 4,
    setCount: 12,
    heartRate: { bpm: 118, freshUntil: now + 3600 },
    heartRateTrace: HEART_RATE_TRACE,
    watch: { group: 'linked', stage: FfiWatchStage.PlanOnWatch },
  };
}

function pausedProps(offered: boolean): PausedFixture {
  const now = NOW_S();
  const { session } = liveFixture(false);
  return {
    session: { ...session, startedAt: now - 1500, watchPausedAt: now - 120 },
    offered,
    onFinish: noop,
    onResume: noop,
    onReread: noop,
  };
}

function sheetProps(
  status: Partial<FfiWatchStatus> & Pick<FfiWatchStatus, 'stage' | 'action'>,
  lift = true
): StrengthWatchSheetBodyProps {
  const now = NOW_S();
  return {
    status: {
      fieldOpen: true,
      planOnWatch: false,
      watchName: 'Forerunner 965',
      lastHeardAt: Math.floor(now - 14),
      ...status,
    },
    lift,
    busy: false,
    nowMs: now * 1000,
    onClose: noop,
    onAction: noop,
    onOpenPage: noop,
  };
}

export const STRENGTH_GALLERY_ENTRIES: readonly GalleryEntry[] = [
  entry<StartFixture>({
    id: 'strength-start',
    title: 'StrengthStart',
    source: 'src/features/recording/components/StrengthStart.tsx',
    note: 'The sessions and saved workouts stand in for the engine, which reads them from the library.',
    render: (props) => <StrengthStart {...props} />,
    variants: [
      {
        name: 'history',
        props: { start: noop, refused: false, data: START_DATA },
      },
    ],
  }),
  entry<LiveFixture>({
    id: 'strength-live-workout',
    title: 'StrengthLiveWorkout',
    source: 'src/features/recording/components/StrengthExerciseCard.tsx',
    note: 'The session stands in for the engine, which answers it after every change.',
    render: (props) => <LiveWorkout {...props} />,
    variants: [lazy('mid-set', () => liveFixture(false)), lazy('resting', () => liveFixture(true))],
  }),
  entry<FocusFixture>({
    id: 'strength-focus',
    title: 'StrengthFocusView',
    source: 'src/features/recording/components/StrengthFocusView.tsx',
    note: 'The focus state stands in for the engine, which reads it from the live session.',
    render: (props) => <StrengthFocusView {...props} />,
    variants: [
      lazy('set', () => focusProps(FfiFocusPhase.Set)),
      lazy('rest', () => focusProps(FfiFocusPhase.Rest)),
    ],
  }),
  entry<HeaderFixture>({
    id: 'strength-live-header',
    title: 'StrengthHeaderTitle',
    source: 'src/features/recording/components/StrengthLiveHeader.tsx',
    note: 'The reading and its trace stand in for the engine, which answers them from the strap or the watch.',
    render: (props) => (
      <View style={{ padding: spacing.md }}>
        <StrengthHeaderTitle {...props} />
      </View>
    ),
    variants: [lazy('heart-rate', headerProps)],
  }),
  entry<StrengthWatchSheetBodyProps>({
    id: 'strength-watch-sheet',
    title: 'StrengthWatchSheet',
    source: 'src/features/recording/components/StrengthWatchSheet.tsx',
    note: 'The status stands in for the engine, which judges it from what the watch has said.',
    render: (props) => <StrengthWatchSheetBody {...props} />,
    variants: [
      lazy('plan-on-watch', () =>
        sheetProps({
          stage: FfiWatchStage.PlanOnWatch,
          action: FfiWatchAction.Nothing,
          planOnWatch: true,
        })
      ),
      lazy('plan-on-its-way', () =>
        sheetProps({
          stage: FfiWatchStage.PlanOnItsWay,
          action: FfiWatchAction.SendPlanAgain,
        })
      ),
    ],
  }),
  entry<PausedFixture>({
    id: 'strength-watch-paused',
    title: 'StrengthWatchPaused',
    source: 'src/features/recording/components/StrengthWatchPaused.tsx',
    note: 'The session stands in for the engine, which says the watch holds the lift paused.',
    render: (props) => (
      <View style={{ height: 560 }}>
        <StrengthWatchPaused {...props} />
      </View>
    ),
    variants: [lazy('paused', () => pausedProps(false)), lazy('offer', () => pausedProps(true))],
  }),
];
