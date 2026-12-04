/**
 * Scenario: at a large text size a strength activity's name, date and duration
 * grow taller than the room the figures leave beneath them, and the text lies
 * over the figures' feet.
 *
 * Expected behaviour: the figures' bottom padding follows the height of the info
 * block, so the block sits clear of them at any text size, and comes back down
 * when the text does.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { MuscleGroupView } from '@/features/strength/components/MuscleGroupView';

import { activityRecord } from '../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('@/shared/app', () => ({
  useMetricSystem: () => true,
  useTheme: () => ({ isDark: false }),
}));

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  Stack: Object.assign(() => null, { Screen: () => null }),
}));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/features/strength/components/BodyPairWithLoupe', () => {
  const { View } = require('react-native');
  return { BodyPairWithLoupe: () => <View testID="bodies" /> };
});

jest.mock('@/features/strength/hooks/useExerciseSets', () => ({
  useMuscleGroups: () => ({ data: [] }),
}));

jest.mock('@/features/strength/hooks/useMuscleDetail', () => ({
  useMuscleDetail: () => null,
}));

function reportInfoHeight(height: number) {
  fireEvent(screen.getByTestId('muscle-hero-info'), 'layout', {
    nativeEvent: { layout: { height } },
  });
}

function figurePaddingBottom(): number {
  return StyleSheet.flatten(screen.getByTestId('muscle-hero-body').props.style).paddingBottom;
}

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
