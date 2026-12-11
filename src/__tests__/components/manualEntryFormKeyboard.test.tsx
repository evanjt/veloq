/**
 * Scenario: an athlete logs a session by hand and types into the heart rate, the last field, with
 * the Continue button under it.
 *
 * Expected behaviour: every field and the button sit on the screen scroll view that clears the
 * keyboard, and a tap on Continue with the keyboard up reaches the button. The form pads its own
 * bottom edge, so the system adds no content inset to it.
 */

import { render, within, fireEvent } from '@testing-library/react-native';
import { ScrollView } from 'react-native';

import { ManualEntryForm } from '@/features/recording/components/ManualEntryForm';
import { ScreenScrollView } from '@/shared/ui/ScreenScrollView';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { navigateTo } from '@/shared/app/navigation';
import { inStack } from '../__shared__/testStack';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

vaultDescribe('manualEntryFormKeyboard', () => {
  it('keeps every field and Continue on the scroll view that clears the keyboard', async () => {
    const view = await render(<ManualEntryForm activityType="Yoga" bottomPadding={0} />);
    const scroll = within(view.UNSAFE_getByType(ScreenScrollView));

    for (const id of [
      'manual-entry-duration',
      'manual-entry-distance',
      'manual-entry-hr',
      'manual-entry-continue',
    ]) {
      expect(scroll.getByTestId(id)).toBeTruthy();
    }
    const props = view.UNSAFE_getByType(ScrollView).props;
    expect(props.keyboardShouldPersistTaps).toBe('handled');
    expect(props.contentInsetAdjustmentBehavior).toBe('never');
  });
});

describe('manualEntryKeepsStoppedRide', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useRecordingStore.getState().reset();
  });

  it('keeps a stopped ride and sends the athlete back to review', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().addLap();
    useRecordingStore.getState().stopRecording();
    const before = useRecordingStore.getState();
    const view = await render(inStack(<ManualEntryForm activityType="Yoga" bottomPadding={0} />));
    await fireEvent.changeText(view.getByTestId('manual-entry-duration'), '30');
    await fireEvent.press(view.getByTestId('manual-entry-continue'));

    expect(useRecordingStore.getState().activityType).toBe('Ride');
    expect(useRecordingStore.getState().status).toBe('stopped');
    expect(useRecordingStore.getState().streams).toBe(before.streams);
    expect(useRecordingStore.getState().laps).toBe(before.laps);
    expect(navigateTo).toHaveBeenCalledWith('/recording/review');
  });
});
