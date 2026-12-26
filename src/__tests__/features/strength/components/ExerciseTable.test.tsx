import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PaperProvider } from 'react-native-paper';
import { ExerciseTable } from '@/features/strength/components/ExerciseTable';
import { initialiseI18n } from '@/i18n';
import { getEngine } from '@/shared/native/engine';
import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import type { FeedCard } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useMetricSystem', [
    () => ({ useMetricSystem: () => true }),
    () => ({ useMetricSystem: () => false }),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({ navigateTo: jest.fn() }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/shared/app/sheetRequest', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/sheetRequest', [
    () => ({
      useSheetOpener: () => mockOpenSheet,
    }),
    () => jest.requireActual('@/shared/app/sheetRequest'),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/features/activity/components/ActivityCardContextMenu', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/ActivityCardContextMenu',
    [
      () => jest.requireActual('@/features/activity/components/ActivityCardContextMenu'),
      () => ({
        ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
      }),
    ]
  )
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
      () => ({
        useMapPreferences: () => ({
          getStyleForActivity: () => 'satellite',
          getTerrain3DMode: () => 'smart',
          getActivityCamera: () => undefined,
          setActivityOverride: jest.fn(),
          clearActivityOverride: jest.fn(),
          hasActivityOverride: () => false,
        }),
      }),
    ]
  )
);

jest.mock('@/shared/app/useAthlete', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useAthlete', [
    () => jest.requireActual('@/shared/app/useAthlete'),
    () => ({ useAthlete: () => ({ data: undefined }) }),
  ])
);

const mockOpenSheet = jest.fn();

const PICKED_ROW = { category: 28, name: 3, displayName: 'Lat Pulldown' };

const platformOS = Platform.OS;

function set(
  order: number,
  category: number,
  name: number,
  label: string,
  recorded?: string
): {
  activityId: string;
  setOrder: number;
  exerciseCategory: number;
  exerciseName: number;
  displayName: string;
  setType: number;
  repetitions: number;
  weightKg: number;
  recordedDisplayName?: string;
  side?: string;
} {
  return {
    activityId: 'lift1',
    setOrder: order,
    exerciseCategory: category,
    exerciseName: name,
    displayName: label,
    setType: 0,
    repetitions: 8,
    weightKg: 40,
    ...(recorded ? { recordedDisplayName: recorded } : {}),
  };
}

function sessionOf(
  sets: ReturnType<typeof set>[],
  phoneRecorded = false,
  intervals: {
    uploaded?: boolean;
    replacementOwed?: boolean;
    replacementParked?: string;
    watchOffers?: { setOrder: number; reps?: number; weightKg?: number }[];
  } = {}
) {
  const groups: {
    name: string;
    exerciseCategory: number;
    sets: typeof sets;
    restSeconds: number[];
    hasReps: boolean;
    hasWeight: boolean;
    hasTime: boolean;
    bestSetStandsOut: boolean;
  }[] = [];
  for (const s of sets) {
    const last = groups[groups.length - 1];
    if (last && last.name === s.displayName) last.sets.push(s);
    else
      groups.push({
        name: s.displayName,
        exerciseCategory: s.exerciseCategory,
        sets: [s],
        restSeconds: [],
        hasReps: true,
        hasWeight: true,
        hasTime: true,
        bestSetStandsOut: true,
      });
  }
  return {
    sets,
    groups,
    activeSetCount: sets.length,
    exerciseCount: groups.length,
    totalVolumeKg: 0,
    totalDurationSecs: 0,
    phoneRecorded,
    uploaded: false,
    replacementOwed: false,
    replacementParked: undefined,
    watchOffers: [],
    ...intervals,
  };
}

const watchSets = [
  set(0, 1, 1, 'Unknown'),
  set(1, 1, 1, 'Unknown'),
  set(2, 2, 2, 'Row'),
  set(3, 2, 2, 'Row'),
];

const engine = {
  getExerciseSets: jest.fn(),
  isFitProcessed: jest.fn(() => true),
  fetchAndParseExerciseSets: jest.fn(() => true),
  subscribe: jest.fn(() => () => {}),
  correctExerciseSets: jest.fn(),
  revertExerciseCorrections: jest.fn(),
  editRecordedStrengthSet: jest.fn(),
};

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <PaperProvider>
      <QueryClientProvider client={client}>
        <ExerciseTable activityId="lift1" activityType="WeightTraining" isDark={false} />
      </QueryClientProvider>
    </PaperProvider>
  );
}

const TOTAL_KG = 1234.6;

async function openOverflow(group: number, action: string) {
  await fireEvent.press(await screen.findByTestId(`exercise-overflow-${group}`));
  await fireEvent.press(await screen.findByText(action));
}

const WHOLE_POUNDS = '2,722 lb';

const engineStrengthTotalsFormat = {
  getExerciseSets: jest.fn(),
  isFitProcessed: jest.fn(() => true),
  fetchAndParseExerciseSets: jest.fn(() => true),
  subscribe: jest.fn(() => () => {}),
};

const aSet = {
  activityId: 'lift1',
  setOrder: 0,
  exerciseCategory: 0,
  exerciseName: 1,
  displayName: 'Back Squat',
  setType: 0,
  repetitions: 5,
  weightKg: TOTAL_KG,
};

const lift = {
  id: 'lift1',
  name: 'Pull day',
  sportType: 'WeightTraining',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 0,
  movingTime: 3600,
  hasGps: false,
} as FeedCard;

afterAll(settleVariants);

describe('ExerciseTable', () => {
  beforeAll(() => {
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/app/sheetRequest', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/activity/components/ActivityCardContextMenu', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app/useAthlete', 0);
  });

  describe('ExerciseTable', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/app/sheetRequest', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/features/activity/components/ActivityCardContextMenu', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app/useAthlete', 0);
    });

    /**
     * Scenario: the athlete corrects the exercise on the sets of a watch session from the activity card.
     *
     * Expected behaviour: a group's action and a long-press selection both send the picked pair and
     * the chosen set orders to the engine, a corrected set shows the watch's label and its group can be
     * reverted. A lift recorded on the phone takes the same exercise change through its own session,
     * and a tap on a set edits its values, adds a copy below it or removes it.
     */

    beforeAll(async () => {
      Platform.OS = 'android';
      await initialiseI18n('en-GB');
    });

    afterAll(() => {
      Platform.OS = platformOS;
    });

    beforeEach(() => {
      jest.clearAllMocks();
      mockOpenSheet.mockResolvedValue({ kind: 'selected', value: PICKED_ROW });
      (getEngine as jest.Mock).mockReturnValue(engine);
      engine.getExerciseSets.mockReturnValue(sessionOf(watchSets));
      engine.correctExerciseSets.mockReturnValue(sessionOf(watchSets));
      engine.revertExerciseCorrections.mockReturnValue(sessionOf(watchSets));
    });

    describe('a set row for a screen reader', () => {
      it('speaks the reps and weight, and selects through an accessibility action', async () => {
        await mount();
        const row = await screen.findByTestId('exercise-set-0');

        expect(row.props.accessibilityLabel).toContain('8');
        expect(row.props.accessibilityLabel).toContain('40');
        expect(row.props.accessibilityLabel).not.toBe('Select sets');
        const actions = row.props.accessibilityActions as { name: string; label: string }[];
        expect(actions).toEqual([{ name: 'select', label: 'Select sets' }]);

        await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'select' } });
        await waitFor(() =>
          expect(screen.getByTestId('exercise-selection-change')).toHaveTextContent('Change 1 set')
        );
      });
    });

    describe('changing the exercise of watch sets', () => {
      it('corrects every set of a group with one pick', async () => {
        await mount();
        await openOverflow(0, 'Change exercise');
        await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());

        await waitFor(() =>
          expect(engine.correctExerciseSets).toHaveBeenCalledWith('lift1', [0, 1], 28, 3)
        );
      });

      it('ranks the picker after the exercise before the group', async () => {
        await mount();
        await openOverflow(1, 'Change exercise');

        await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());
        expect(mockOpenSheet).toHaveBeenLastCalledWith(
          'sheets/exercise-picker',
          expect.objectContaining({ after: { category: 1, name: 1 } })
        );
      });

      it('corrects only the sets chosen by long-press and tap, across groups', async () => {
        await mount();
        await fireEvent(await screen.findByTestId('exercise-set-0'), 'longPress');
        await fireEvent.press(screen.getByTestId('exercise-set-3'));
        expect(screen.getByTestId('exercise-selection-change')).toHaveTextContent('Change 2 sets');

        await fireEvent.press(screen.getByTestId('exercise-selection-change'));
        await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());

        await waitFor(() =>
          expect(engine.correctExerciseSets).toHaveBeenCalledWith('lift1', [0, 3], 28, 3)
        );
      });

      it('sends nothing when the picker sheet is cancelled', async () => {
        mockOpenSheet.mockResolvedValue({ kind: 'cancelled' });
        await mount();
        await openOverflow(0, 'Change exercise');
        await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());

        expect(engine.correctExerciseSets).not.toHaveBeenCalled();
      });

      it('leaves selection on cancel, with nothing sent', async () => {
        await mount();
        await fireEvent(await screen.findByTestId('exercise-set-0'), 'longPress');
        await fireEvent.press(screen.getByTestId('exercise-selection-cancel'));

        expect(screen.queryByTestId('exercise-selection-cancel')).toBeNull();
        expect(screen.queryByTestId('exercise-selection-change')).toBeNull();
        expect(engine.correctExerciseSets).not.toHaveBeenCalled();
      });

      it('shows what the watch wrote under a corrected set and reverts the group', async () => {
        const corrected = [
          set(0, 28, 3, 'Lat Pulldown', 'Unknown'),
          set(1, 28, 3, 'Lat Pulldown'),
          set(2, 2, 2, 'Row'),
        ];
        engine.getExerciseSets.mockReturnValue(sessionOf(corrected));
        await mount();

        expect(await screen.findByText('Watch: Unknown')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('exercise-overflow-1'));
        expect(screen.queryByText('Revert')).toBeNull();
        await fireEvent.press(screen.getByTestId('exercise-overflow-0'));
        await fireEvent.press(await screen.findByText('Revert'));

        expect(engine.revertExerciseCorrections).toHaveBeenCalledWith('lift1', [0]);
      });
    });

    describe('where a correction goes', () => {
      const lift = [set(0, 1, 1, 'Press')];
      const caption = async () => {
        await mount();
        await screen.findByTestId('exercise-session-line');
      };

      it('says an uploaded phone lift updates the activity at intervals.icu', async () => {
        engine.getExerciseSets.mockReturnValue(sessionOf(lift, true, { uploaded: true }));
        await caption();
        expect(screen.getByTestId('exercise-edit-destination')).toHaveTextContent(
          'Changes also update this activity at intervals.icu'
        );
        expect(screen.queryByTestId('exercise-edit-pending')).toBeNull();
      });

      it('says a lift not yet uploaded stays in Veloq', async () => {
        engine.getExerciseSets.mockReturnValue(sessionOf(lift, true));
        await caption();
        expect(screen.getByTestId('exercise-edit-destination')).toHaveTextContent(
          'Changes stay in Veloq'
        );
        expect(screen.queryByTestId('exercise-edit-pending')).toBeNull();
      });

      it('says a watch lift stays in Veloq', async () => {
        engine.getExerciseSets.mockReturnValue(sessionOf(lift));
        await caption();
        expect(screen.getByTestId('exercise-edit-destination')).toHaveTextContent(
          'Changes stay in Veloq'
        );
      });

      it('shows a pending line while a replacement is owed', async () => {
        engine.getExerciseSets.mockReturnValue(
          sessionOf(lift, true, { uploaded: true, replacementOwed: true })
        );
        await caption();
        expect(screen.getByTestId('exercise-edit-pending')).toBeTruthy();
        expect(screen.queryByTestId('exercise-edit-parked')).toBeNull();
      });

      it('shows why a parked replacement stopped, and no pending line', async () => {
        engine.getExerciseSets.mockReturnValue(
          sessionOf(lift, true, { uploaded: true, replacementParked: 'not allowed' })
        );
        await caption();
        expect(screen.getByTestId('exercise-edit-parked')).toHaveTextContent(/not allowed/);
        expect(screen.queryByTestId('exercise-edit-pending')).toBeNull();
      });
    });

    describe('correcting a lift recorded on the phone', () => {
      const phoneSets = [set(0, 1, 1, 'Press'), set(1, 1, 1, 'Press'), set(2, 2, 2, 'Row')];

      beforeEach(() => {
        engine.getExerciseSets.mockReturnValue(sessionOf(phoneSets, true));
        engine.editRecordedStrengthSet.mockReturnValue(sessionOf(phoneSets, true));
      });

      const sent = () => {
        const [activityId, edit] = engine.editRecordedStrengthSet.mock.calls[0] as [
          string,
          unknown,
        ];
        return { activityId, edit };
      };

      it('changes the exercise of a group through the session, not the watch correction', async () => {
        await mount();
        await openOverflow(0, 'Change exercise');

        await waitFor(() => expect(engine.editRecordedStrengthSet).toHaveBeenCalled());
        expect(sent()).toEqual({
          activityId: 'lift1',
          edit: { kind: 'Exercise', setOrders: [0, 1], category: 28, name: 3 },
        });
        expect(engine.correctExerciseSets).not.toHaveBeenCalled();
      });

      it("writes the reps, weight and side the set's sheet resolves", async () => {
        mockOpenSheet.mockImplementation(async (route: string) =>
          route === 'sheets/recorded-set'
            ? { kind: 'selected', value: { reps: 6, weightKg: 18.5, side: 'left' } }
            : { kind: 'cancelled' }
        );
        await mount();
        await fireEvent.press(await screen.findByTestId('exercise-set-2'));
        await fireEvent.press(await screen.findByText('Edit set'));

        await waitFor(() => expect(engine.editRecordedStrengthSet).toHaveBeenCalled());
        expect(mockOpenSheet).toHaveBeenCalledWith(
          'sheets/recorded-set',
          expect.objectContaining({ reps: 8, weightKg: 40 })
        );
        expect(sent()).toEqual({
          activityId: 'lift1',
          edit: { kind: 'Values', setOrder: 2, reps: 6, weightKg: 18.5, side: 'left' },
        });
      });

      describe('the watch file offer', () => {
        const offered = (offers: { setOrder: number; reps?: number; weightKg?: number }[]) => {
          const session = sessionOf(phoneSets, true, { watchOffers: offers });
          engine.getExerciseSets.mockReturnValue(session);
          engine.editRecordedStrengthSet.mockReturnValue(session);
        };

        it("draws the watch's reps beside the stored ones and applies only that field on a tap", async () => {
          offered([{ setOrder: 1, reps: 5 }]);
          await mount();
          const offer = await screen.findByTestId('exercise-set-offer-1');
          expect(offer).toHaveTextContent(/5 reps/);
          expect(screen.getByTestId('exercise-set-1')).toHaveTextContent(/^28/);
          expect(engine.editRecordedStrengthSet).not.toHaveBeenCalled();

          await fireEvent.press(offer);

          await waitFor(() => expect(engine.editRecordedStrengthSet).toHaveBeenCalled());
          expect(sent()).toEqual({
            activityId: 'lift1',
            edit: { kind: 'Values', setOrder: 1, reps: 5 },
          });
        });

        it('draws nothing extra for a set without an offer', async () => {
          offered([{ setOrder: 1, reps: 5 }]);
          await mount();
          await screen.findByTestId('exercise-set-offer-1');
          expect(screen.queryByTestId('exercise-set-offer-0')).toBeNull();
          expect(screen.queryByTestId('exercise-set-offer-2')).toBeNull();
        });
      });

      it('sends nothing when the set sheet is cancelled', async () => {
        mockOpenSheet.mockResolvedValue({ kind: 'cancelled' });
        await mount();
        await fireEvent.press(await screen.findByTestId('exercise-set-1'));
        await fireEvent.press(await screen.findByText('Edit set'));

        await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());
        expect(engine.editRecordedStrengthSet).not.toHaveBeenCalled();
      });

      it('adds a copy of a set below it', async () => {
        await mount();
        await fireEvent.press(await screen.findByTestId('exercise-set-1'));
        await fireEvent.press(await screen.findByText('Add a set after it'));

        await waitFor(() => expect(engine.editRecordedStrengthSet).toHaveBeenCalled());
        expect(sent()).toEqual({ activityId: 'lift1', edit: { kind: 'Add', after: 1 } });
      });

      it('removes a set', async () => {
        await mount();
        await fireEvent.press(await screen.findByTestId('exercise-set-1'));
        await fireEvent.press(await screen.findByText('Remove set'));

        await waitFor(() => expect(engine.editRecordedStrengthSet).toHaveBeenCalled());
        expect(sent()).toEqual({ activityId: 'lift1', edit: { kind: 'Remove', setOrder: 1 } });
      });

      it('offers no removal of the only set', async () => {
        engine.getExerciseSets.mockReturnValue(sessionOf([set(0, 1, 1, 'Press')], true));
        await mount();
        await fireEvent.press(await screen.findByTestId('exercise-set-0'));

        expect(await screen.findByText('Edit set')).toBeTruthy();
        expect(screen.queryByText('Remove set')).toBeNull();
      });

      it('shows the side a set was done on', async () => {
        engine.getExerciseSets.mockReturnValue(
          sessionOf([{ ...set(0, 1, 1, 'Press'), side: 'right' }, set(1, 1, 1, 'Press')], true)
        );
        await mount();

        expect(await screen.findByTestId('exercise-set-side-0')).toHaveTextContent('Right');
        expect(screen.queryByTestId('exercise-set-side-1')).toBeNull();
      });
    });
  });

  describe('strengthTotalsFormat', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useMetricSystem', 1);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/app/sheetRequest', 1);
      useVariant('react-native-iap', 0);
      useVariant('@/features/activity/components/ActivityCardContextMenu', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/shared/app/useAthlete', 1);
    });

    /**
     * Scenario: a strength session lifting 1234.6 kg in total, read on the feed card
     * and on the session's own table, with the athlete on pounds.
     *
     * Expected behaviour: both show the same total, rounded to whole pounds, so the
     * one figure reads the same wherever the athlete finds it.
     */

    beforeAll(async () => {
      Platform.OS = 'android';
      await initialiseI18n('en-GB');
    });

    afterAll(() => {
      Platform.OS = platformOS;
    });

    beforeEach(() => {
      jest.clearAllMocks();
      (getEngine as jest.Mock).mockReturnValue(engineStrengthTotalsFormat);
      engineStrengthTotalsFormat.getExerciseSets.mockReturnValue({
        sets: [aSet],
        groups: [
          {
            name: 'Back Squat',
            exerciseCategory: 0,
            sets: [aSet],
            restSeconds: [],
            bestSet: aSet,
            hasReps: true,
            hasWeight: true,
            hasTime: true,
            bestSetStandsOut: false,
          },
        ],
        activeSetCount: 1,
        exerciseCount: 1,
        totalVolumeKg: TOTAL_KG,
        totalDurationSecs: 0,
      });
    });

    describe('the total lifted weight', () => {
      it('reads the same whole-pound figure on the feed card and the session table', async () => {
        const { unmount } = render(
          <StrengthActivityCard
            activity={lift}
            strengthData={{ muscles: [], exerciseCount: 1, setCount: 1, totalWeight: TOTAL_KG }}
          />
        );
        expect(screen.getByText(WHOLE_POUNDS, { includeHiddenElements: true })).toBeTruthy();
        unmount();

        const client = new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        });
        render(
          <QueryClientProvider client={client}>
            <ExerciseTable activityId="lift1" activityType="WeightTraining" isDark={false} />
          </QueryClientProvider>
        );
        expect(await screen.findByText(new RegExp(WHOLE_POUNDS))).toBeTruthy();
      });
    });
  });
});

describe('ExerciseTable columns and best set line', () => {
  /**
   * Expected behaviour: the table draws the columns the engine says some set
   * fills, and the Best set line only when the engine says it stands out.
   */
  const engineColumns = {
    getExerciseSets: jest.fn(),
    isFitProcessed: jest.fn(() => true),
    fetchAndParseExerciseSets: jest.fn(() => true),
    subscribe: jest.fn(() => () => {}),
  };

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  function readGroup(group: Record<string, unknown>) {
    (getEngine as jest.Mock).mockReturnValue(engineColumns);
    engineColumns.getExerciseSets.mockReturnValue({
      sets: group.sets,
      groups: [group],
      activeSetCount: 3,
      exerciseCount: 1,
      totalVolumeKg: 0,
      totalDurationSecs: 135,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <ExerciseTable activityId="lift1" activityType="WeightTraining" isDark={false} />
      </QueryClientProvider>
    );
  }

  it('draws only the time column for a timed hold', async () => {
    const plank = (setOrder: number) => ({
      ...aSet,
      setOrder,
      displayName: 'Plank',
      repetitions: undefined,
      weightKg: undefined,
      durationSecs: 45,
    });
    const sets = [plank(0), plank(1), plank(2)];
    readGroup({
      name: 'Plank',
      exerciseCategory: 0,
      sets,
      restSeconds: [],
      bestSet: undefined,
      hasReps: false,
      hasWeight: false,
      hasTime: true,
      bestSetStandsOut: false,
    });
    expect(await screen.findByText('Time')).toBeTruthy();
    expect(screen.queryByText('Reps')).toBeNull();
    expect(screen.queryByText('Weight')).toBeNull();
    expect(screen.queryAllByLabelText('common.noData')).toHaveLength(0);
    expect(screen.queryByText(/Best set/)).toBeNull();
  });

  it('keeps the absent mark in a drawn column and shows a best set that stands out', async () => {
    const heavy = { ...aSet, setOrder: 1, weightKg: 62.5 };
    const bare = { ...aSet, setOrder: 0, weightKg: undefined };
    readGroup({
      name: 'Back Squat',
      exerciseCategory: 0,
      sets: [bare, heavy],
      restSeconds: [],
      bestSet: heavy,
      hasReps: true,
      hasWeight: true,
      hasTime: false,
      bestSetStandsOut: true,
    });
    expect(await screen.findByText('Weight')).toBeTruthy();
    expect(screen.getByText('Reps')).toBeTruthy();
    expect(screen.queryByText('Time')).toBeNull();
    expect(screen.getAllByText('--').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Best set/)).toBeTruthy();
  });
});
