/**
 * Scenario: the detail bundle read threw. The pinned text shows the failure with
 * its one retry. The Routes and Sections pages show the same reason as a plain
 * line, so the failure is named once more without a second Retry.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ActivityDetailReadFailed } from '@/features/activity/components/ActivityDetailReadFailed';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => {
  const { colors } = jest.requireActual('@/theme');
  return { useTheme: () => ({ isDark: false, colors }) };
});
jest.mock('@/shared/ui', () => ({
  ErrorState: jest.requireActual('@/shared/ui/ErrorState').ErrorState,
  StatusLine: jest.requireActual('@/shared/ui/StatusLine').StatusLine,
}));

it('names the engine failure and retries on press', async () => {
  const onRetry = jest.fn();
  const { getByText, getByTestId, queryByText } = await render(
    <ActivityDetailReadFailed variant="inline" error={{ tag: 'Database' }} onRetry={onRetry} />
  );

  expect(getByText('engine.failure.database')).toBeTruthy();
  expect(queryByText('activityDetail.noMatchedSections')).toBeNull();
  await fireEvent.press(getByTestId('error-state-retry'));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

it('names the engine failure on a tab page with no second Retry', async () => {
  const onRetry = jest.fn();
  const { getByText, queryByText, queryByTestId } = await render(
    <ActivityDetailReadFailed variant="line" error={{ tag: 'Database' }} onRetry={onRetry} />
  );

  expect(getByText('engine.failure.database')).toBeTruthy();
  expect(queryByText('common.retry')).toBeNull();
  expect(queryByTestId('error-state-retry')).toBeNull();
  expect(onRetry).not.toHaveBeenCalled();
});

vaultIt('falls back to the load failure line for a non-engine error', async () => {
  const { getByText } = await render(
    <ActivityDetailReadFailed variant="line" error={new Error('x')} onRetry={jest.fn()} />
  );
  expect(getByText('activityDetail.failedToLoad')).toBeTruthy();
});
