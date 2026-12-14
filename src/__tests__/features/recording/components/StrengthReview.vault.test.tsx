/**
 * Scenario: the strength review is open on a real stack and the athlete goes back from it. The
 * header back, Android's back and the iOS swipe all reach the stack as a go-back or a pop.
 * Expected behaviour: the back keeps the review on screen and is handed to `onBack`, which is the
 * way back to the workout. A return to the root that the app makes itself is not a back and goes
 * through, as a save does.
 */

import React from 'react';
import { Text } from 'react-native';
import { act, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { router, Stack } from 'expo-router';
import type { FfiLiveStrengthSession } from 'veloqrs';

import { StrengthReview } from '@/features/recording/components/StrengthReview';
import { testRoute } from '../../../__shared__/testRoute';

jest.unmock('expo-router');
jest.unmock('expo-router/react-navigation');

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

jest.mock('@/features/recording/components/RpeSlider', () => ({ RpeSlider: () => null }));

const SESSION = {
  id: 'live-1',
  weightUnit: 0,
  begun: true,
  exercises: [],
  groups: [],
  currentExercise: 0,
  currentSet: 0,
} as unknown as FfiLiveStrengthSession;

const onBack = jest.fn();

function Review() {
  return (
    <StrengthReview
      session={SESSION}
      finishedAt={1_700_000_000}
      activityType="WeightTraining"
      pairedEventId={undefined}
      onBack={onBack}
    />
  );
}

let app: Awaited<ReturnType<typeof renderRouter>>;

async function renderReviewOverHome() {
  app = await renderRouter(
    {
      _layout: () => <Stack />,
      index: () => <Text>home</Text>,
      review: Review,
    },
    { initialUrl: '/' }
  );
  await act(() => router.push(testRoute('/review')));
  expect(app.getPathname()).toBe('/review');
}

beforeEach(() => {
  onBack.mockClear();
});

it('hands a back from the review to onBack and keeps the review on screen', async () => {
  await renderReviewOverHome();

  await act(() => router.back());

  expect(app.getPathname()).toBe('/review');
  expect(screen.getByTestId('strength-review-save')).toBeTruthy();
  expect(onBack).toHaveBeenCalledTimes(1);
});

it('lets the return to the root that a save makes through', async () => {
  await renderReviewOverHome();

  await act(() => router.dismissTo('/'));

  expect(app.getPathname()).toBe('/');
  expect(onBack).not.toHaveBeenCalled();
});
