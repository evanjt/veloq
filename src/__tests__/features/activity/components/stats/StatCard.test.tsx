import React from 'react';
import { View, StyleSheet } from 'react-native';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import { StatCard } from '@/features/activity/components/stats/StatCard';
import { ActivityStreams } from '@/features/activity/components/ActivityStreams';
import { ChartTypeSelector } from '@/features/activity/components/ChartTypeSelector';
import { CHART_CONFIGS } from '@/features/activity/lib/chartConfig';
import { streamsFromArrays } from '@/features/activity/lib/streams';
import { laneReadout } from '@/features/stats/lib/combinedPlotData';
import { initialiseI18n } from '@/i18n';
import { StatDetailSheet } from '@/features/activity/components/stats/StatDetailSheet';
import { useActivityStats } from '@/features/activity/components/stats/useActivityStats';
import type { StatDetail } from '@/features/activity/components/stats/types';
import { chartStreamColour, colors, darkColors } from '@/theme';
import type { WellnessData } from '@/types';
import type { ActivityFitnessImpact, ActivityLedgerChange } from 'veloqrs';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import { ActivityLedgerChanges } from '@/features/activity/components/ActivityLedgerChanges';
import { SelectedAttemptCard } from '@/features/routes/components/section/SelectedAttemptCard';
import { MuscleGroupView } from '@/features/strength/components/MuscleGroupView';
import { textCount, themed, underBar } from '@/__tests__/__shared__/drawnContrast';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({
      useMetricSystem: () => true,
      useTheme: () => ({ isDark: true }),
    }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useTheme', [
    () => jest.requireActual('@/shared/app/useTheme'),
    () => ({ useTheme: () => ({ isDark: true }) }),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => jest.requireActual('@/shared/app/navigation'),
    () => ({ navigateTo: jest.fn() }),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => jest.requireActual('expo-router'),
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: Object.assign(() => null, { Screen: () => null }),
    }),
  ])
);

jest.mock('@/features/strength/components/BodyPairWithLoupe', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/components/BodyPairWithLoupe',
    [
      () => jest.requireActual('@/features/strength/components/BodyPairWithLoupe'),
      () => {
        const { View } = require('react-native');
        return {
          BodyPairWithLoupe: ({ centerContent }: { centerContent: React.ReactNode }) => (
            <View>{centerContent}</View>
          ),
        };
      },
    ]
  )
);

jest.mock('@/features/strength/hooks/useExerciseSets', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/hooks/useExerciseSets',
    [
      () => jest.requireActual('@/features/strength/hooks/useExerciseSets'),
      () => ({
        useMuscleGroups: () => mockMuscleGroups,
        useExerciseSets: () => ({
          session: {
            sets: [],
            groups: [],
            activeSetCount: 3,
            exerciseCount: 1,
            totalVolumeKg: 900,
            totalDurationSecs: 600,
            phoneRecorded: false,
          },
        }),
      }),
    ]
  )
);

jest.mock('@/features/strength/hooks/useMuscleDetail', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/hooks/useMuscleDetail',
    [
      () => jest.requireActual('@/features/strength/hooks/useMuscleDetail'),
      () => ({
        useMuscleDetail: () => mockMuscleDetail,
      }),
    ]
  )
);

const ride = activityRecord({
  id: 'ride-marks',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  movingTime: 5400,
  avgHr: 152,
  maxHr: 181,
  avgPower: 245,
  trainingLoad: 96,
  intensity: 88,
  calories: 820,
});

const wellness = { id: '2026-09-05', ctl: 60, atl: 70 } as WellnessData;

const fitnessImpact = { fitness: 2.1, fatigue: 9.4, form: -7.3 } as ActivityFitnessImpact;

const handPainted = (['achievementText', 'successText', 'warningText', 'chartPinkText'] as const)
  .flatMap((key) => [colors[key], darkColors[key]])
  .map((c) => c.toLowerCase());

function stats(): StatDetail[] {
  const { result } = renderHook(() =>
    useActivityStats({ activity: ride, wellness, isMetric: true, maxHR: 190, fitnessImpact })
  );
  return result.current.stats;
}

function colourValues(stat: StatDetail): string[] {
  return Object.values(stat).filter((v): v is string => typeof v === 'string' && /^#/.test(v));
}

const heartRate: StatDetail = {
  title: 'Heart rate',
  value: '152',
  unit: 'bpm',
  icon: 'heart-pulse',
  stream: 'heartrate',
  context: '80% of max',
};

const load: StatDetail = { title: 'Training load', value: '96', icon: 'lightning-bolt' };

const mockMuscleGroups: { data: { slug: string; intensity: number }[]; error: unknown } = {
  data: [{ slug: 'chest', intensity: 2 }],
  error: null,
};

let mockMuscleDetail: unknown = null;

const STAT = {
  title: 'Average heart rate',
  value: '142 bpm',
  icon: 'heart-pulse' as const,
  stream: 'heartrate' as const,
  context: 'Above your usual',
  details: [{ label: 'Peak', value: '171 bpm' }],
  explanation: 'The mean of the heart rate stream over moving time.',
};

const LEDGER_CHANGE: ActivityLedgerChange = {
  eventId: 1,
  sectionId: 's1',
  sectionName: 'Harbour climb',
  sectionType: 'auto',
  at: '2026-08-20 10:00:00',
  kind: 'recut',
  relation: 'fork_around',
};

const TOOLTIP_POINT = {
  id: 'p1',
  activityId: 'a1',
  speed: 4,
  date: new Date('2026-01-01T00:00:00Z'),
  activityName: 'Harbour loop',
  direction: 'same' as const,
  sectionTime: 200,
  isBest: true,
  lapCount: 3,
  avgPower: 240,
  x: 0,
};

const MUSCLE_ACTIVITY = activityRecord({
  id: 'demo-test-6',
  name: 'Upper body',
  startDateLocal: '2026-09-05T08:00:00',
  movingTime: 3000,
});

async function renderMuscles() {
  await render(
    themed(
      <MuscleGroupView
        activityId="demo-test-6"
        activity={MUSCLE_ACTIVITY}
        hasExercises
        isDark
        exerciseSets={[{} as never]}
      />,
      true
    )
  );
}

afterAll(settleVariants);

describe('statAndChipLabels', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('expo-router', 0);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 0);
    useVariant('@/features/strength/hooks/useExerciseSets', 0);
    useVariant('@/features/strength/hooks/useMuscleDetail', 0);
  });

  /**
   * Scenario: a stats grid card and a chart chip are each one pressable, so a
   * screen reader speaks their label in place of what they draw, and a stream
   * lane's title carries the value the chip used to.
   *
   * Expected behaviour: the label carries what the element draws, not the bare
   * title, and a chip draws no value so it speaks its stream alone. A lane at
   * rest draws the activity's average, and says so where it is drawn and where
   * it is spoken, so it never reads as a live reading.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('the stats grid card label', () => {
    vaultIt('speaks the title, the value and the context', () => {
      const tree = render(
        <StatCard
          stat={{
            title: 'Power',
            value: '245',
            context: 'Above your average',
            icon: 'lightning-bolt',
          }}
          isDark={false}
          onPress={() => {}}
        />
      );
      expect(tree.getByRole('button').props.accessibilityLabel).toBe(
        'Power, 245, Above your average'
      );
    });

    vaultIt('speaks the unit the value is printed with', () => {
      const tree = render(
        <StatCard
          stat={{
            title: 'Heart Rate',
            value: '152',
            unit: 'bpm',
            context: '83% of max',
            icon: 'heart-pulse',
          }}
          isDark={false}
          onPress={() => {}}
        />
      );
      expect(tree.getByRole('button').props.accessibilityLabel).toBe(
        'Heart Rate, 152 bpm, 83% of max'
      );
    });

    vaultIt('speaks no empty context', () => {
      const tree = render(
        <StatCard
          stat={{ title: 'Power', value: '245', icon: 'lightning-bolt' }}
          isDark={false}
          onPress={() => {}}
        />
      );
      expect(tree.getByRole('button', { name: 'Power, 245' })).toBeTruthy();
    });
  });

  describe('the chart chip label', () => {
    const power = CHART_CONFIGS.power;

    vaultIt('speaks the stream name alone, since the chip carries no value', () => {
      const tree = render(
        <ChartTypeSelector available={[power]} selected={['power']} onToggle={() => {}} />
      );
      expect(tree.getByTestId('chart-type-power').props.accessibilityLabel).toBe('Power');
    });
  });

  describe('the lane readout at rest', () => {
    const streams = streamsFromArrays({
      time: [0, 60],
      distance: [0, 500],
      watts: [200, 224],
      altitude: [100, 130],
    });

    it('is marked as an average, and elevation carries no idle mark', () => {
      expect(laneReadout(CHART_CONFIGS.power, streams.watts!, null, true).mark).toBe('average');
      expect(laneReadout(CHART_CONFIGS.elevation, streams.altitude!, null, true).mark).toBeNull();
    });

    it('drops the mark while scrubbing', () => {
      expect(laneReadout(CHART_CONFIGS.power, streams.watts!, 1, true).mark).toBeNull();
    });

    vaultIt('draws and speaks the average mark beside the value', async () => {
      const tree = await render(
        <ActivityStreams
          streams={streams}
          selectedCharts={['power']}
          chartConfigs={CHART_CONFIGS}
        />
      );
      for (const box of tree.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout)) {
        await act(async () => {
          await fireEvent(box, 'layout', { nativeEvent: { layout: { width: 320, height: 56 } } });
        });
      }
      expect(tree.getByTestId('activity-lane-power-average')).toBeTruthy();
      expect(tree.getByTestId('activity-lane-power-value').props.accessibilityLabel).toBe(
        'Average 212 W'
      );
    });
  });
});

vaultDescribe('StatCard', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('expo-router', 0);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 0);
    useVariant('@/features/strength/hooks/useExerciseSets', 0);
    useVariant('@/features/strength/hooks/useMuscleDetail', 0);
  });

  describe('statTileNeutralMarks', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/useTheme', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('expo-router', 0);
      useVariant('@/features/strength/components/BodyPairWithLoupe', 0);
      useVariant('@/features/strength/hooks/useExerciseSets', 0);
      useVariant('@/features/strength/hooks/useMuscleDetail', 0);
    });

    /**
     * Scenario: a ride with training load, heart rate, energy, power and a fitness
     * impact. Each tile painted its icon by hand: load in gold, fitness impact in
     * success green, energy in warning amber, heart rate in a pink no chart uses.
     *
     * Expected behaviour: every stat icon takes the theme's secondary ink on a
     * neutral disc, so no tile reads as an achievement or a verdict. A tile that
     * names a recorded stream keys it with a dot in that stream's chart colour,
     * and only those tiles. The tile opens its sheet on a tap and nothing else.
     */

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    describe('the activity stat tiles', () => {
      it('carry no hand-painted gold, success, warning or pink', () => {
        const all = stats();
        expect(all.map((s) => s.title)).toEqual(
          expect.arrayContaining(['Training load', 'Heart rate', 'Energy', 'Power'])
        );
        const painted = all.flatMap(colourValues).map((c) => c.toLowerCase());
        expect(painted.filter((c) => handPainted.includes(c))).toEqual([]);
      });

      it('key only the stream measures, each to its stream', () => {
        const keyed = Object.fromEntries(stats().map((s) => [s.title, s.stream]));
        expect(keyed['Heart rate']).toBe('heartrate');
        expect(keyed['Power']).toBe('power');
        expect(keyed['Training load']).toBeUndefined();
        expect(keyed['Energy']).toBeUndefined();
        expect(keyed['Fitness impact']).toBeUndefined();
        expect(keyed['Your form']).toBeUndefined();
      });
    });

    describe.each([
      ['light', false],
      ['dark', true],
    ] as const)('a stat tile in the %s theme', (_scheme, isDark) => {
      it('draws a row with no icon tile', () => {
        const tree = render(<StatCard stat={load} isDark={isDark} onPress={() => {}} />);
        expect(tree.queryByTestId('stat-icon-disc')).toBeNull();
        expect(tree.getByText('Training load')).toBeTruthy();
      });

      it('keys a stream measure with a dot in the stream colour, and nothing else', () => {
        const keyed = render(<StatCard stat={heartRate} isDark={isDark} onPress={() => {}} />);
        expect(StyleSheet.flatten(keyed.getByTestId('stat-key-dot').props.style)).toMatchObject({
          backgroundColor: chartStreamColour('heartrate', isDark),
        });
        const plain = render(<StatCard stat={load} isDark={isDark} onPress={() => {}} />);
        expect(plain.queryByTestId('stat-key-dot')).toBeNull();
      });

      it('opens on a tap and has no long press', () => {
        const onPress = jest.fn();
        const tree = render(<StatCard stat={load} isDark={isDark} onPress={onPress} />);
        fireEvent(tree.getByRole('button'), 'longPress');
        expect(onPress).not.toHaveBeenCalled();
        fireEvent.press(tree.getByRole('button'));
        expect(onPress).toHaveBeenCalledWith(load);
      });

      it('draws the sheet hero with no icon tile and its context on the sheet ground', () => {
        const tree = render(
          <StatDetailSheet stat={heartRate} isDark={isDark} onClose={() => {}} />
        );
        expect(tree.queryByTestId('stat-icon-disc')).toBeNull();
        const context = tree.getByTestId('stat-context');
        expect(context).toHaveTextContent('80% of max');
        for (const node of [context, context.parent]) {
          expect(StyleSheet.flatten(node?.props.style)?.backgroundColor).toBeUndefined();
        }
      });
    });
  });

  describe('darkGroundInk', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 2);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/useTheme', 1);
      useVariant('@/shared/app/navigation', 1);
      useVariant('expo-router', 1);
      useVariant('@/features/strength/components/BodyPairWithLoupe', 1);
      useVariant('@/features/strength/hooks/useExerciseSets', 1);
      useVariant('@/features/strength/hooks/useMuscleDetail', 1);
    });

    /**
     * Scenario: these surfaces switch their ground to the dark palette in the dark
     * theme, and several of their words, chevrons and badges kept the light
     * palette's value, so grey text landed on near-black at about 2:1.
     *
     * Expected behaviour: with the dark theme active, every text colour each
     * surface resolves clears 4.5:1 on the ground it is drawn on, and every icon
     * 3:1.
     */

    beforeEach(() => {
      mockMuscleGroups.data = [{ slug: 'chest', intensity: 2 }];
      mockMuscleGroups.error = null;
      mockMuscleDetail = null;
    });

    describe('in the dark theme every word and mark clears its bar on its ground', () => {
      it('the stat card, on the elevated surface', async () => {
        await render(themed(<StatCard stat={STAT} isDark onPress={() => {}} />, true));

        expect(textCount()).toBeGreaterThan(2);
        expect(underBar(darkColors.surfaceRaised)).toEqual([]);
      });

      it('the stat detail sheet, on the sheet surface', async () => {
        await render(themed(<StatDetailSheet stat={STAT} isDark onClose={() => {}} />, true));

        expect(textCount()).toBeGreaterThan(4);
        expect(underBar(darkColors.surface)).toEqual([]);
      });

      it('the section changes around an activity, on the card surface', async () => {
        await render(themed(<ActivityLedgerChanges changes={[LEDGER_CHANGE]} isDark />, true));

        expect(textCount()).toBeGreaterThan(3);
        expect(underBar(darkColors.surface)).toEqual([]);
      });

      // Compare is the labelled action the card draws on its own line; the laps, reference and
      // exclude entries sit behind its menu glyph.
      it('the selected attempt card and its action line, on the elevated surface', async () => {
        await render(
          themed(
            <SelectedAttemptCard
              attempt={TOOLTIP_POINT}
              isDark
              activityType="Run"
              basis="pace"
              progression={[]}
              recordsSettled
              onCompare={() => {}}
              onSetAsReference={() => {}}
              onExcludeActivity={() => {}}
            />,
            true
          )
        );

        expect(textCount()).toBeGreaterThan(3);
        expect(underBar(darkColors.surfaceRaised)).toEqual([]);
      });

      it('the muscle legend, on the dark loupe ground', async () => {
        await renderMuscles();

        expect(textCount()).toBeGreaterThan(2);
        expect(underBar(darkColors.surfaceRaised)).toEqual([]);
      });

      it('the muscle detail, on the dark loupe ground', async () => {
        mockMuscleDetail = {
          name: 'Chest',
          slug: 'chest',
          exercises: [{ name: 'Bench Press', role: 'primary', sets: 3, reps: 15, volumeKg: 900 }],
          totalSets: 3,
          totalReps: 15,
          volumeKg: 900,
          primaryExercises: 1,
          secondaryExercises: 0,
        };
        await renderMuscles();

        expect(textCount()).toBeGreaterThan(4);
        expect(underBar(darkColors.surfaceRaised)).toEqual([]);
      });

      it('the muscle read failure, on the dark loupe ground', async () => {
        mockMuscleGroups.data = [];
        mockMuscleGroups.error = new Error('database is locked');
        await renderMuscles();

        expect(textCount()).toBeGreaterThan(2);
        expect(underBar(darkColors.surfaceRaised)).toEqual([]);
      });
    });
  });
});
