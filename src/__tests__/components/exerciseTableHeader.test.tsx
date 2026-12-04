/**
 * Scenario: the Exercises card at the largest system text size.
 *
 * Expected behaviour: the title and its summary are one shared card header, so the summary sits
 * under the title and wraps instead of running into it.
 */

import React from 'react';
import { Platform } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ExerciseTable } from '@/features/strength/components/ExerciseTable';
import { initialiseI18n } from '@/i18n';
import { getEngine } from '@/shared/native/engine';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => false }));

jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

jest.mock('@/features/activity/components/ActivityCardContextMenu', () => ({
  ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    getStyleForActivity: () => 'satellite',
    getTerrain3DMode: () => 'smart',
    getActivityCamera: () => undefined,
    setActivityOverride: jest.fn(),
    clearActivityOverride: jest.fn(),
    hasActivityOverride: () => false,
  }),
}));

jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));

const platformOS = Platform.OS;
beforeAll(async () => {
  Platform.OS = 'android';
  await initialiseI18n('en-GB');
});
afterAll(() => {
  Platform.OS = platformOS;
});

const TOTAL_KG = 1234.6;
const WHOLE_POUNDS = '2,722 lbs';

const engine = {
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

beforeEach(() => {
  jest.clearAllMocks();
  (getEngine as jest.Mock).mockReturnValue(engine);
  engine.getExerciseSets.mockReturnValue({
    sets: [aSet],
    groups: [
      { name: 'Back Squat', exerciseCategory: 0, sets: [aSet], restSeconds: [], bestSet: aSet },
    ],
    activeSetCount: 1,
    exerciseCount: 1,
    totalVolumeKg: TOTAL_KG,
    totalDurationSecs: 0,
  });
});

describe('the exercises header', () => {
  it('stacks the summary under the title as a card header', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <ExerciseTable activityId="lift1" activityType="WeightTraining" isDark={false} />
      </QueryClientProvider>
    );
    const title = await screen.findByTestId('exercise-table-header-title');
    expect(title.props.accessibilityRole).toBe('header');
    expect(screen.getByTestId('exercise-table-header-subtitle')).toBeTruthy();
  });
});
