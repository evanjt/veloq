/**
 * Scenario: a strength session lifting 1234.6 kg in total, read on the feed card
 * and on the session's own table, with the athlete on pounds.
 *
 * Expected behaviour: both show the same total, rounded to whole pounds, so the
 * one figure reads the same wherever the athlete finds it.
 */

import React from 'react';
import { Platform } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ExerciseTable } from '@/features/strength/components/ExerciseTable';
import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import { initialiseI18n } from '@/i18n';
import { getEngine } from '@/shared/native/engine';
import type { FeedCard } from '@/types';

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

const lift = {
  id: 'lift1',
  name: 'Pull day',
  sportType: 'WeightTraining',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 0,
  movingTime: 3600,
  hasGps: false,
} as FeedCard;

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

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <ExerciseTable activityId="lift1" activityType="WeightTraining" isDark={false} />
      </QueryClientProvider>
    );
    expect(await screen.findByText(WHOLE_POUNDS)).toBeTruthy();
  });
});
