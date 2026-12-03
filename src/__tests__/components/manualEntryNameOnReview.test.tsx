/**
 * Scenario: an athlete logs a session by hand. The form takes the figures, Continue opens the
 * review, and the review is where the session is named, annotated and saved.
 *
 * Expected behaviour: the form asks for no name and no notes, so they are asked for once; a name
 * and notes the form was opened with still reach the review; and the review saves the name typed
 * there.
 */
import { fireEvent, render } from '@testing-library/react-native';

import { ManualEntryForm } from '@/features/recording/components/ManualEntryForm';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { navigateTo } from '@/shared/app/navigation';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));

beforeEach(() => {
  jest.clearAllMocks();
  useRecordingStore.getState().reset();
});

function reviewParams(): Record<string, string | undefined> {
  expect(navigateTo).toHaveBeenCalledTimes(1);
  return (jest.mocked(navigateTo).mock.calls[0]![0] as { params: Record<string, string> }).params;
}

it('asks for the figures only, leaving the name and notes to the review', async () => {
  const view = await render(<ManualEntryForm activityType="Rowing" bottomPadding={0} />);

  expect(view.queryByTestId('manual-entry-name')).toBeNull();
  expect(view.queryByTestId('manual-entry-notes')).toBeNull();
  expect(view.queryByLabelText('recording.activityName')).toBeNull();
  expect(view.queryByLabelText('recording.notes')).toBeNull();
  expect(view.getByTestId('manual-entry-duration')).toBeTruthy();
  expect(view.getByTestId('manual-entry-continue')).toBeTruthy();
});

it('opens the review with no name or notes of its own', async () => {
  const view = await render(<ManualEntryForm activityType="Rowing" bottomPadding={0} />);
  await fireEvent.changeText(view.getByTestId('manual-entry-duration'), '40');
  await fireEvent.press(view.getByTestId('manual-entry-continue'));

  const params = reviewParams();
  expect(params.durationSeconds).toBe('2400');
  expect(params.name).toBeUndefined();
  expect(params.notes).toBeUndefined();
});

it('carries a name and notes it was opened with on to the review', async () => {
  const view = await render(
    <ManualEntryForm
      activityType="WeightTraining"
      bottomPadding={0}
      prefill={{ name: 'Kettlebell circuit', durationMinutes: '25', notes: 'Swing × 3' }}
    />
  );
  await fireEvent.press(view.getByTestId('manual-entry-continue'));

  const params = reviewParams();
  expect(params.name).toBe('Kettlebell circuit');
  expect(params.notes).toBe('Swing × 3');
  expect(params.durationSeconds).toBe('1500');
});
