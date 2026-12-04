/**
 * Scenario: a strength session with a training load of 55, 148 bpm average heart
 * rate, 240 W average power and 320 kcal of energy mounts its feed card.
 * Expected behaviour: each stat wears the glyph its metric carries in the shared
 * metric table, so the card matches the feed's ride cards and the detail tiles.
 */

import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { render, screen } from '@testing-library/react-native';

import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import { METRIC_PRESENTATION } from '@/shared/format/metricPresentation';
import type { FeedCard } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Medium: 'medium' },
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
  useAthlete: () => ({ data: null }),
}));
jest.mock('@/features/activity', () => ({
  ...jest.requireActual('@/features/activity/lib/activityCardA11yLabel'),
  ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SkylineBar: () => null,
}));

const session = {
  id: 'g1',
  name: 'Upper body',
  sportType: 'WeightTraining',
  movingTime: 3600,
  startDateLocal: '2026-01-01T08:00:00',
  trainingLoad: 55,
  avgHr: 148,
  avgPower: 240,
  calories: 320,
} as FeedCard;

/** The glyph drawn in the same stat as a value, read from the icon's own name prop. */
function glyphBeside(value: ReturnType<typeof screen.getByText>): unknown {
  let node = value.parent;
  while (node) {
    const icons = node.findAllByType(MaterialCommunityIcons);
    if (icons.length > 0) return icons[0].props.name;
    node = node.parent;
  }
  return undefined;
}

describe('a strength card stat glyph', () => {
  beforeEach(() => {
    render(
      <StrengthActivityCard
        activity={session}
        strengthData={{ muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 0 }}
      />
    );
  });

  it('draws the training load with the load glyph from the metric table', () => {
    const value = screen.getByText('55', { includeHiddenElements: true });
    expect(glyphBeside(value)).toBe(METRIC_PRESENTATION.load.icon);
  });

  it('draws the heart rate with the heart rate glyph from the metric table', () => {
    const value = screen.getByText(/^148 /, { includeHiddenElements: true });
    expect(glyphBeside(value)).toBe(METRIC_PRESENTATION.heartRate.icon);
  });

  it('draws the power with the power glyph from the metric table', () => {
    const value = screen.getByText(/^240 /, { includeHiddenElements: true });
    expect(glyphBeside(value)).toBe(METRIC_PRESENTATION.power.icon);
  });

  it('draws the energy with the energy glyph from the metric table', () => {
    const value = screen.getByText(/^320 /, { includeHiddenElements: true });
    expect(glyphBeside(value)).toBe(METRIC_PRESENTATION.energy.icon);
  });
});
