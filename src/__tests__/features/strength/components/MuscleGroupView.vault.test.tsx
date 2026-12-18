import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { MuscleGroupView } from '@/features/strength/components/MuscleGroupView';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import { ScrollView, StyleSheet } from 'react-native';
import { colourTokens } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

const mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
  __esModule: true,
  default: () => mockWindow,
}));

jest.mock('@/shared/app', () => ({
  useMetricSystem: () => true,
  useTheme: () => ({ isDark: false }),
}));

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  Stack: Object.assign(() => null, { Screen: () => null }),
}));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
          params ? `${key}:${JSON.stringify(params)}` : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ])
);

jest.mock('@/features/strength/components/BodyPairWithLoupe', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/components/BodyPairWithLoupe',
    [
      () => {
        const { View } = require('react-native');
        return {
          BodyPairWithLoupe: ({ centerContent }: { centerContent: React.ReactNode }) => (
            <View>{centerContent}</View>
          ),
        };
      },
      () => {
        const { View } = require('react-native');
        return {
          BodyPairWithLoupe: ({
            colors,
            centerContent,
          }: {
            colors: readonly string[];
            centerContent: React.ReactNode;
          }) => (
            <View testID="bodies" accessibilityHint={colors.join(',')}>
              {centerContent}
            </View>
          ),
        };
      },
      () => {
        const { View } = require('react-native');
        return { BodyPairWithLoupe: () => <View testID="bodies" /> };
      },
    ]
  )
);

jest.mock('@/features/strength/hooks/useExerciseSets', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/hooks/useExerciseSets',
    [
      () => ({
        useExerciseSets: () => ({ session: { activeSetCount: 8, totalVolumeKg: 1400 } }),
        useMuscleGroups: () => ({ data: [{ slug: 'chest', intensity: 2 }] }),
      }),
      () => ({
        useExerciseSets: () => ({ session: { activeSetCount: 0, totalVolumeKg: 0 } }),
        useMuscleGroups: () => ({ data: [] }),
      }),
    ]
  )
);

jest.mock('@/features/strength/hooks/useMuscleDetail', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/hooks/useMuscleDetail',
    [
      () => ({
        useMuscleDetail: () => ({
          name: 'Chest',
          slug: 'chest',
          exercises: [
            { name: 'Bench Press', role: 'primary', sets: 3, reps: 15, volumeKg: 900 },
            { name: 'Flye', role: 'primary', sets: 5, reps: 25, volumeKg: 500 },
          ],
          totalSets: 8,
          totalReps: 40,
          volumeKg: 1400,
          primaryExercises: 2,
          secondaryExercises: 0,
        }),
      }),
      () => ({
        useMuscleDetail: () => null,
      }),
    ]
  )
);

const counts = (sets: number, reps: number) =>
  `activity.muscle.setCount:{"count":${sets}} · activity.muscle.repsCount:{"count":${reps}}`;

function reportInfoHeight(height: number) {
  fireEvent(screen.getByTestId('muscle-hero-info'), 'layout', {
    nativeEvent: { layout: { height } },
  });
}

function figurePaddingBottom(): number {
  return StyleSheet.flatten(screen.getByTestId('muscle-hero-body').props.style).paddingBottom;
}

afterAll(settleVariants);

describe('muscleHeroTitleRow', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 2);
    useVariant('@/features/strength/hooks/useExerciseSets', 0);
    useVariant('@/features/strength/hooks/useMuscleDetail', 1);
  });

  /**
   * Scenario: a strength activity's hero names the session on one title row.
   * Expected behaviour: the duration, set count and tonnage read together on that row.
   */
  it('shows the duration, sets and tonnage together', async () => {
    await render(
      <MuscleGroupView
        activityId="demo-test-6"
        activity={activityRecord({ id: 'demo-test-6', movingTime: 3600 })}
        hasExercises
        isDark={false}
      />
    );

    const row = screen.getByTestId('muscle-hero-info');
    const text = row
      .findAll((node) => typeof node.type === 'string')
      .map((node) => node.props.children)
      .flat()
      .filter((c) => typeof c === 'string')
      .join('|');
    expect(text).toContain('1:00:00');
    expect(text).toContain('activity.muscle.setCount');
    expect(text).toContain('1,400');
  });
});

describe('muscleDetailRows', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 0);
    useVariant('@/features/strength/hooks/useExerciseSets', 0);
    useVariant('@/features/strength/hooks/useMuscleDetail', 0);
  });

  /**
   * Scenario: the muscle detail on a strength activity. The engine reports each
   * exercise's set count and its total repetitions across those sets, and the row
   * printed them as `sets×reps`, which a lifter reads as sets of that many reps:
   * three sets of five read as 3×15.
   *
   * Expected behaviour: each row says what the figures are, a set count and a
   * repetition total, through the same keys as the totals above them.
   */

  // Bench press as 3 sets of 5 and a fly as 5 sets of 5, the engine's totals.

  describe('the muscle detail rows', () => {
    it('give each exercise its set count and its repetition total', async () => {
      await render(
        <MuscleGroupView
          activityId="demo-test-6"
          activity={activityRecord({ id: 'demo-test-6' })}
          hasExercises
          isDark={false}
        />
      );

      expect(screen.getByText(counts(3, 15))).toBeTruthy();
      expect(screen.getByText(counts(5, 25))).toBeTruthy();
      expect(screen.queryByText('3×15')).toBeNull();
      expect(screen.queryByText('5×25')).toBeNull();
    });
  });
});

describe('muscleGroupFills', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 1);
    useVariant('@/features/strength/hooks/useExerciseSets', 0);
    useVariant('@/features/strength/hooks/useMuscleDetail', 1);
  });

  /**
   * Scenario: a strength activity's muscle view draws primary and assisting
   * muscles on the body pair and keys them with two dots. They were drawn in a
   * fixed pair of hues the rest of the app no longer uses, the same in both
   * themes.
   *
   * Expected behaviour: a primary muscle takes the top sequential step and an
   * assisting one the middle step, on the body and in the key, in the theme drawn.
   */

  describe.each([
    ['light', false],
    ['dark', true],
  ] as const)('the muscle view in the %s theme', (theme, isDark) => {
    const token = colourTokens[theme];

    it('draws assisting then primary muscles on the middle and top sequential steps', async () => {
      await render(
        <MuscleGroupView
          activityId="demo-test-6"
          activity={activityRecord({ id: 'demo-test-6' })}
          hasExercises
          isDark={isDark}
        />
      );

      expect(screen.getByTestId('bodies').props.accessibilityHint).toBe(
        `${token['data-seq-3']},${token['data-seq-5']}`
      );
      const keyed = screen
        .getByTestId('muscle-hero-key')
        .findAll((node) => typeof node.type === 'string')
        .map((node) => StyleSheet.flatten(node.props.style)?.backgroundColor)
        .filter(Boolean);
      expect(keyed).toEqual(expect.arrayContaining([token['data-seq-5'], token['data-seq-3']]));
    });
  });
});

describe('muscleHeroTitleAtLargeText', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 2);
    useVariant('@/features/strength/hooks/useExerciseSets', 1);
    useVariant('@/features/strength/hooks/useMuscleDetail', 1);
  });

  afterEach(() => {
    mockWindow.fontScale = 1;
  });

  function renderNamed(name: string) {
    render(
      <MuscleGroupView
        activityId="demo-test-6"
        activity={activityRecord({ id: 'demo-test-6', name, movingTime: 3600 })}
        hasExercises={false}
        isDark={false}
      />
    );
  }

  function titleRowStyle() {
    return StyleSheet.flatten(screen.getByTestId('muscle-hero-info').props.style);
  }

  /**
   * Scenario: a strength activity named Push Session at a large text size. The
   * duration, set count and tonnage sat on the same row as the name, so the name
   * took what the stats left and read as "Pu...".
   *
   * Expected behaviour: at large text the stats stack under the name, and the
   * name is laid out in the full width and may wrap rather than cut to one line.
   * At the default size the name and stats stay on one row.
   */

  it('stacks the stats under the name at large text', () => {
    mockWindow.fontScale = 2;
    renderNamed('Push Session');

    expect(titleRowStyle().flexDirection).toBe('column');
  });

  it('lets the name wrap instead of cutting it to one line at large text', () => {
    mockWindow.fontScale = 2;
    renderNamed('Push Session');

    expect(screen.getByText('Push Session').props.numberOfLines).toBeGreaterThan(1);
  });

  it('keeps the name and stats on one row at the default size', () => {
    renderNamed('Push Session');

    expect(titleRowStyle().flexDirection).toBe('row');
    expect(screen.getByText('Push Session').props.numberOfLines).toBe(1);
  });
});

describe('muscleHeroClearsInfo', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 2);
    useVariant('@/features/strength/hooks/useExerciseSets', 1);
    useVariant('@/features/strength/hooks/useMuscleDetail', 1);
  });

  /**
   * Scenario: at a large text size a strength activity's name, date and duration
   * grow taller than the room the figures leave beneath them, and the text lies
   * over the figures' feet.
   *
   * Expected behaviour: the figures' bottom padding follows the height of the info
   * block, so the block sits clear of them at any text size, and comes back down
   * when the text does.
   */

  describe('the figures beside a strength activity name', () => {
    beforeEach(() => {
      render(
        <MuscleGroupView
          activityId="demo-test-6"
          activity={activityRecord({ id: 'demo-test-6' })}
          hasExercises={false}
          isDark={false}
        />
      );
    });

    it('pads the figures past the info block when the block grows', () => {
      reportInfoHeight(180);

      expect(figurePaddingBottom()).toBeGreaterThanOrEqual(180);
    });

    it('gives the room back when the info block shrinks again', () => {
      const resting = figurePaddingBottom();

      reportInfoHeight(180);
      reportInfoHeight(20);

      expect(figurePaddingBottom()).toBe(resting);
    });
  });
});

describe('muscleHeroSelectionStrip', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 2);
    useVariant('@/features/strength/hooks/useExerciseSets', 0);
    useVariant('@/features/strength/hooks/useMuscleDetail', 0);
  });

  /**
   * Scenario: a muscle is selected on a strength activity. Its name, totals and
   * exercises sat in a narrow column between the figures, with an inner scroll.
   *
   * Expected behaviour: the role key sits outside the figures' row, and the selected
   * muscle shows in a full-width strip with every exercise listed and no inner scroll.
   */
  it('keys the roles outside the figures and lists every exercise without an inner scroll', async () => {
    const view = await render(
      <MuscleGroupView
        activityId="demo-test-6"
        activity={activityRecord({ id: 'demo-test-6' })}
        hasExercises
        isDark={false}
      />
    );

    expect(screen.getByTestId('muscle-hero-key')).toBeTruthy();
    expect(screen.getByTestId('muscle-hero-selection')).toBeTruthy();
    expect(screen.getByText(counts(3, 15))).toBeTruthy();
    expect(screen.getByText(counts(5, 25))).toBeTruthy();
    expect(view.UNSAFE_queryAllByType(ScrollView)).toHaveLength(0);
  });
});
