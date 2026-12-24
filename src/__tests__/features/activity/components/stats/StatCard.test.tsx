import React from 'react';
import { CHART_CONFIGS } from '@/features/activity/lib/chartConfig';
import { streamsFromArrays } from '@/features/activity/lib/streams';
import { laneReadout } from '@/features/activity/lib/streamLanes';
import { initialiseI18n } from '@/i18n';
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
            uploaded: false,
            replacementOwed: false,
            replacementParked: undefined,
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

const mockMuscleGroups: { data: { slug: string; intensity: number }[]; error: unknown } = {
  data: [{ slug: 'chest', intensity: 2 }],
  error: null,
};

let mockMuscleDetail: unknown = null;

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
  });
});
