import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { StrengthBodyDiagram } from '@/features/strength/components/StrengthBodyDiagram';
import { bodyDiagram } from '@/theme';
import { FIT_MIN_FONT_SCALE } from '@/shared/ui/FitText';
import type { MuscleVolume } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: { count?: number; muscle?: string }) =>
          options?.muscle != null
            ? `${key}(${options.muscle})`
            : options?.count == null
              ? key
              : `${options.count} ${key}`,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: { count?: number }) =>
          options?.count == null ? key : `${options.count} ${key}`,
      }),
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
          BodyPairWithLoupe: ({ colors }: { colors: readonly string[] }) => (
            <View testID="bodies" accessibilityHint={colors.join(',')} />
          ),
        };
      },
      () => ({
        BodyPairWithLoupe: () => null,
      }),
      () => jest.requireActual('@/features/strength/components/BodyPairWithLoupe'),
    ]
  )
);

jest.mock('expo-linear-gradient', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-linear-gradient', [
    () => {
      const { View } = require('react-native');
      return {
        ...jest.requireActual('expo-linear-gradient'),
        LinearGradient: () => <View testID="legend-gradient" />,
      };
    },
    () => ({
      ...jest.requireActual('expo-linear-gradient'),
      LinearGradient: () => null,
    }),
  ])
);

jest.mock('@/theme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/theme', [
    () => jest.requireActual('@/theme'),
    () => {
      const real = jest.requireActual('@/theme/colors');
      return {
        ...jest.requireActual('@/theme'),
        bodyDiagram: real.bodyDiagram,
        sequentialRamp: real.sequentialRamp,
      };
    },
    () => {
      const real = jest.requireActual('@/theme/colors');
      return {
        ...jest.requireActual('@/theme'),
        bodyDiagram: real.bodyDiagram,
        sequentialRamp: real.sequentialRamp,
        loupeChrome: real.loupeChrome,
      };
    },
  ])
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useMetricSystem', [
    () => jest.requireActual('@/shared/app/useMetricSystem'),
    () => ({ useMetricSystem: () => mockIsMetric }),
    () => ({ useMetricSystem: () => true }),
  ])
);

jest.mock('react-native-body-highlighter', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-body-highlighter',
    [
      () => jest.requireActual('react-native-body-highlighter'),
      () => ({
        ...jest.requireActual('react-native-body-highlighter'),
        __esModule: true,
        default: () => null,
      }),
    ],
    1
  )
);

let mockIsDark = true;

async function draw(shadeCeilings: readonly number[] = [2.4, 4.8, 7.2, 9.6, 12]) {
  await render(
    <StrengthBodyDiagram
      bodyData={[]}
      gender="male"
      shadeCeilings={shadeCeilings}
      selectedVolume={null}
      tappableSlugs={new Set()}
      onMuscleTap={() => {}}
      onMuscleScrub={() => {}}
      onClearSelection={() => {}}
    />
  );
  return screen
    .getAllByTestId(/^strength-legend-step-/)
    .map((node) => StyleSheet.flatten(node.props.style).backgroundColor as string);
}

let mockIsMetric = true;

const volume: MuscleVolume = {
  slug: 'abs',
  primarySets: 10,
  secondarySets: 5,
  weightedSets: 12.5,
  totalReps: 100,
  volumeKg: 3420,
  exerciseNames: [],
  shade: 5,
};

async function drawStrengthSelectedSummary(selectedVolume: MuscleVolume | null) {
  await render(
    <StrengthBodyDiagram
      bodyData={[]}
      gender="male"
      shadeCeilings={[2.4, 4.8, 7.2, 9.6, 12]}
      selectedVolume={selectedVolume}
      tappableSlugs={new Set()}
      onMuscleTap={() => {}}
      onMuscleScrub={() => {}}
      onClearSelection={() => {}}
    />
  );
}

const abs: MuscleVolume = {
  slug: 'abs',
  primarySets: 10,
  secondarySets: 5,
  weightedSets: 12.5,
  totalReps: 100,
  volumeKg: 3420,
  exerciseNames: [],
  shade: 5,
};

function drawStrengthBodyDiagramAdjustable(
  selectedVolume: MuscleVolume | null,
  onMuscleTap = jest.fn()
) {
  render(
    <StrengthBodyDiagram
      bodyData={[]}
      gender="male"
      shadeCeilings={[2.4, 4.8, 7.2, 9.6, 12]}
      selectedVolume={selectedVolume}
      tappableSlugs={new Set(['chest', 'abs', 'quadriceps'])}
      onMuscleTap={onMuscleTap}
      onMuscleScrub={jest.fn()}
      onClearSelection={jest.fn()}
    />
  );
  const body = screen.getByRole('adjustable');
  const step = (name: 'increment' | 'decrement') =>
    fireEvent(body, 'accessibilityAction', { nativeEvent: { actionName: name } });
  return { body, step, onMuscleTap };
}

afterAll(settleVariants);

describe('StrengthBodyDiagram', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 0);
    useVariant('expo-linear-gradient', 0);
    useVariant('@/theme', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('react-native-body-highlighter', 0);
  });

  describe('strengthLegendFill', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('react-i18next', 0);
      useVariant('@/features/strength/components/BodyPairWithLoupe', 0);
      useVariant('expo-linear-gradient', 0);
      useVariant('@/theme', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
    });

    /**
     * Scenario: the Strength body diagram keys its five volume steps with a legend
     * under the bodies. It was one continuous gradient from the untrained fill
     * through the ramp with only the two ends labelled, so it showed neither the
     * steps a muscle is drawn in nor where one gave way to the next.
     *
     * Expected behaviour: the legend is one untrained swatch in the colour an
     * untrained muscle is drawn in, then one swatch per volume step in that step's
     * colour, each step labelled with the most sets it covers, in either theme.
     */

    describe.each([
      ['dark', true],
      ['light', false],
    ] as const)('the strength volume legend in the %s theme', (theme, isDark) => {
      beforeEach(() => {
        mockIsDark = isDark;
      });

      vaultIt('draws one untrained swatch and then one swatch per volume step', async () => {
        const swatches = await draw();

        expect(swatches).toEqual([bodyDiagram[theme].untrained, ...bodyDiagram[theme].steps]);
        expect(screen.getByTestId('bodies').props.accessibilityHint).toBe(
          bodyDiagram[theme].steps.join(',')
        );
      });

      vaultIt('draws no gradient', async () => {
        await draw();

        expect(screen.queryByTestId('legend-gradient')).toBeNull();
      });

      it('labels untrained with nought and each step with the most sets it covers', async () => {
        await draw([2.4, 4.8, 7.2, 9.6, 12]);

        const labels = screen
          .getAllByTestId(/^strength-legend-label-/)
          .map((node) => node.props.children);
        expect(labels).toEqual(['0', '2.4', '4.8', '7.2', '9.6', '12']);
      });

      vaultIt('fits each scale figure on one line, shrinking it before it is broken', async () => {
        await draw([2.4, 4.8, 7.2, 9.6, 12]);

        for (const label of screen.getAllByTestId(/^strength-legend-label-/)) {
          expect(label.props.numberOfLines).toBe(1);
          expect(label.props.adjustsFontSizeToFit).toBe(true);
          expect(label.props.minimumFontScale).toBe(FIT_MIN_FONT_SCALE);
        }
      });

      it('draws each scale figure no smaller than the card title above it', async () => {
        await draw([2.4, 4.8, 7.2, 9.6, 12]);

        const titleSize = StyleSheet.flatten(
          screen.getByText('strength.muscleGroupVolume').props.style
        ).fontSize;
        for (const label of screen.getAllByTestId(/^strength-legend-label-/)) {
          expect(StyleSheet.flatten(label.props.style).fontSize).toBeGreaterThanOrEqual(titleSize);
        }
      });
    });
  });

  describe('strengthSelectedSummary', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('react-i18next', 1);
      useVariant('@/features/strength/components/BodyPairWithLoupe', 1);
      useVariant('expo-linear-gradient', 1);
      useVariant('@/theme', 1);
      useVariant('@/shared/app/useMetricSystem', 1);
    });

    /**
     * Scenario: a muscle is selected on the Strength body diagram.
     * Expected behaviour: the name row carries the muscle's weighted sets and
     * total volume in the athlete's unit, and a screen reader hears that pressing
     * it clears the muscle; with no selection the row is absent.
     */

    describe('selected muscle summary', () => {
      beforeEach(() => {
        mockIsMetric = true;
      });

      it('shows weighted sets and volume beside the name', async () => {
        await drawStrengthSelectedSummary(volume);
        expect(screen.getByTestId('strength-selected-summary').props.children).toBe(
          '· 12.5 strength.setsCount · 3,420 kg'
        );
      });

      it('uses the athlete weight unit', async () => {
        mockIsMetric = false;
        await drawStrengthSelectedSummary(volume);
        expect(screen.getByTestId('strength-selected-summary').props.children).toBe(
          '· 12.5 strength.setsCount · 7,540 lbs'
        );
      });

      vaultIt('names the row as clearing the selected muscle, with its numbers', async () => {
        await drawStrengthSelectedSummary(volume);
        expect(
          screen.getByRole('button', {
            name: 'strength.clearMuscle(strength.muscles.abs), 12.5 strength.setsCount · 3,420 kg',
          })
        ).toBeTruthy();
      });

      vaultIt('shows nothing without a selection', async () => {
        await drawStrengthSelectedSummary(null);
        expect(screen.queryByTestId('strength-selected-summary')).toBeNull();
      });
    });
  });
});

vaultDescribe('strengthBodyDiagramAdjustable', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 2);
    useVariant('@/features/strength/components/BodyPairWithLoupe', 2);
    useVariant('expo-linear-gradient', 1);
    useVariant('@/theme', 2);
    useVariant('@/shared/app/useMetricSystem', 2);
    useVariant('react-native-body-highlighter', 1);
  });

  /**
   * Scenario: a screen reader user wants a muscle's sets and volume. They were
   * reachable only by a tap or a drag on the drawing, at coordinates.
   * Expected behaviour: the body pair is one adjustable element that steps
   * through the trained muscles in the order the read gave them, names the one
   * selected with its sets and volume, and never steps off the end.
   */

  describe('the muscle diagram for a screen reader', () => {
    it('selects the first trained muscle on an increment', () => {
      const { step, onMuscleTap } = drawStrengthBodyDiagramAdjustable(null);

      step('increment');
      expect(onMuscleTap).toHaveBeenCalledWith('chest');
    });

    it('steps either way from the selected muscle and names it with its sets and volume', () => {
      const { body, step, onMuscleTap } = drawStrengthBodyDiagramAdjustable(abs);

      expect(body.props.accessibilityLabel).toBe('strength.muscleGroupVolume');
      expect(body.props.accessibilityValue.text).toContain('12.5 strength.setsCount');
      expect(body.props.accessibilityValue.text).toContain('3,420 kg');
      step('increment');
      expect(onMuscleTap).toHaveBeenLastCalledWith('quadriceps');
      step('decrement');
      expect(onMuscleTap).toHaveBeenLastCalledWith('chest');
    });

    it('holds at either end rather than clearing the selection', () => {
      const last = { ...abs, slug: 'quadriceps' };
      const { step, onMuscleTap } = drawStrengthBodyDiagramAdjustable(last);

      step('increment');
      expect(onMuscleTap).not.toHaveBeenCalled();
    });
  });
});
